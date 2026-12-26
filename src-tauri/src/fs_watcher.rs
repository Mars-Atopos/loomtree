use chrono::Utc;
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// 防抖静默窗口（等待外部 Agent 完整落盘）
const DEBOUNCE_QUIET_MS: u64 = 200;
/// 连续高频写入时最长派发间隔，保证 1 秒内必达前端
const DEBOUNCE_MAX_WAIT_MS: u64 = 550;
/// 自身写回后的抑制窗口（略大于最大防抖窗口），避免自写回环抖动
const SELF_WRITE_SUPPRESS_MS: u64 = 650;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceChangeEvent {
    pub root_path: String,
    pub changed_paths: Vec<String>,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxFilesDetectedEvent {
    pub scope: String, // "project" | "global"
    pub inbox_dir: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_path: Option<String>,
    pub paths: Vec<String>,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxDraftsChangedEvent {
    pub workspace_path: String,
    pub timestamp: String,
}

struct ActiveWatcher {
    root_path: PathBuf,
    _watcher: RecommendedWatcher,
    stop_tx: Sender<()>,
}

/// 文件监听管理器（供 Tauri Managed State 持有）
pub struct WorkspaceWatcherManager {
    active: Mutex<Option<ActiveWatcher>>,
    /// 最近由本进程主动写入的规范化路径及时间戳，用于抑制回环事件
    recent_self_writes: Arc<Mutex<Vec<(String, Instant)>>>,
}

impl Default for WorkspaceWatcherManager {
    fn default() -> Self {
        Self {
            active: Mutex::new(None),
            recent_self_writes: Arc::new(Mutex::new(Vec::new())),
        }
    }
}

impl WorkspaceWatcherManager {
    /// 登记一次本进程主动写入的文件或目录路径
    pub fn mark_self_write(&self, path: PathBuf) {
        if let Ok(mut guard) = self.recent_self_writes.lock() {
            let now = Instant::now();
            guard.retain(|(_, ts)| now.duration_since(*ts).as_millis() < 2500);
            guard.push((normalize_path_key(&path), now));
        }
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(prev) = guard.take() {
                let _ = prev.stop_tx.send(());
            }
        }
    }

    pub fn watch(&self, app: AppHandle, root_path_str: &str) -> Result<(), String> {
        let root_path = PathBuf::from(root_path_str);
        if !root_path.is_dir() {
            return Err(format!("监听目录不存在: {root_path_str}"));
        }

        self.stop();

        let (raw_tx, raw_rx) = mpsc::channel::<Vec<PathBuf>>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();

        let root_for_cb = root_path.clone();
        let self_writes_for_cb = Arc::clone(&self.recent_self_writes);

        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<Event>| {
                let Ok(event) = res else {
                    return;
                };
                if !is_relevant_event_kind(&event.kind) {
                    return;
                }

                let mut filtered: Vec<PathBuf> = Vec::new();
                for path in event.paths {
                    if should_ignore_path(&root_for_cb, &path) {
                        continue;
                    }
                    if is_suppressed_self_write(&self_writes_for_cb, &path) {
                        continue;
                    }
                    filtered.push(path);
                }

                if !filtered.is_empty() {
                    let _ = raw_tx.send(filtered);
                }
            },
            Config::default(),
        )
        .map_err(|e| format!("初始化文件监听器失败: {e}"))?;

        watcher
            .watch(&root_path, RecursiveMode::Recursive)
            .map_err(|e| format!("启动目录递归监听失败: {e}"))?;

        let root_for_thread = root_path.clone();
        thread::spawn(move || {
            let mut pending: BTreeSet<String> = BTreeSet::new();
            let mut first_event_at: Option<Instant> = None;

            loop {
                if stop_rx.try_recv().is_ok() {
                    break;
                }

                let timeout = if pending.is_empty() {
                    Duration::from_millis(250)
                } else {
                    Duration::from_millis(DEBOUNCE_QUIET_MS)
                };

                match raw_rx.recv_timeout(timeout) {
                    Ok(paths) => {
                        if first_event_at.is_none() {
                            first_event_at = Some(Instant::now());
                        }
                        for p in paths {
                            let rel = p
                                .strip_prefix(&root_for_thread)
                                .unwrap_or(&p)
                                .to_string_lossy()
                                .replace('\\', "/");
                            pending.insert(rel);
                        }

                        if let Some(started) = first_event_at {
                            if started.elapsed() >= Duration::from_millis(DEBOUNCE_MAX_WAIT_MS) {
                                flush_events(&app, &root_for_thread, &mut pending);
                                first_event_at = None;
                            }
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        if !pending.is_empty() {
                            flush_events(&app, &root_for_thread, &mut pending);
                            first_event_at = None;
                        }
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        if let Ok(mut guard) = self.active.lock() {
            *guard = Some(ActiveWatcher {
                root_path,
                _watcher: watcher,
                stop_tx,
            });
        }

        Ok(())
    }

    pub fn current_root(&self) -> Option<String> {
        self.active
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|w| w.root_path.to_string_lossy().to_string()))
    }
}

fn flush_events(app: &AppHandle, root_path: &Path, pending: &mut BTreeSet<String>) {
    let all: Vec<String> = pending.iter().cloned().collect();
    pending.clear();

    let mut workspace_paths = Vec::new();
    let mut inbox_paths = Vec::new();
    let mut drafts_changed = false;

    for rel in all {
        if rel.eq_ignore_ascii_case(".loomtree/inbox_drafts.json") {
            drafts_changed = true;
            continue;
        }
        if rel.starts_with("inbox/") && !rel.starts_with("inbox/.processed/") && rel != "inbox/.processed" {
            let file_name = rel.rsplit('/').next().unwrap_or("");
            if !file_name.is_empty() && !file_name.starts_with('.') && !file_name.starts_with("~$") {
                inbox_paths.push(rel);
            }
            continue;
        }
        if rel == "inbox" {
            continue;
        }
        workspace_paths.push(rel);
    }

    let ts = Utc::now().to_rfc3339();
    if drafts_changed {
        let _ = app.emit(
            "inbox://drafts-changed",
            InboxDraftsChangedEvent {
                workspace_path: root_path.to_string_lossy().to_string(),
                timestamp: ts.clone(),
            },
        );
    }
    if !inbox_paths.is_empty() {
        let _ = app.emit(
            "inbox://files-detected",
            InboxFilesDetectedEvent {
                scope: "project".to_string(),
                inbox_dir: root_path.join("inbox").to_string_lossy().to_string(),
                workspace_path: Some(root_path.to_string_lossy().to_string()),
                paths: inbox_paths,
                timestamp: ts.clone(),
            },
        );
    }
    if !workspace_paths.is_empty() {
        let payload = WorkspaceChangeEvent {
            root_path: root_path.to_string_lossy().to_string(),
            changed_paths: workspace_paths,
            timestamp: ts,
        };
        let _ = app.emit("workspace://changed", payload);
    }
}

/// 全局收件箱独立监听器（仅监听根目录顶层，忽略 .processed）
#[derive(Default)]
pub struct GlobalInboxWatcherManager {
    active: Mutex<Option<ActiveWatcher>>,
}

impl GlobalInboxWatcherManager {
    pub fn stop(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(prev) = guard.take() {
                let _ = prev.stop_tx.send(());
            }
        }
    }

    pub fn watch(&self, app: AppHandle, dir_path_str: &str) -> Result<(), String> {
        let trimmed = dir_path_str.trim();
        if trimmed.is_empty() {
            self.stop();
            return Ok(());
        }
        let dir_path = PathBuf::from(trimmed);
        if !dir_path.is_dir() {
            self.stop();
            return Err(format!("全局收件箱目录不存在: {trimmed}"));
        }
        self.stop();

        let (raw_tx, raw_rx) = mpsc::channel::<Vec<PathBuf>>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let root_for_cb = dir_path.clone();

        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<Event>| {
                let Ok(event) = res else {
                    return;
                };
                if !matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_)) {
                    return;
                }
                let mut hit = Vec::new();
                for path in event.paths {
                    if !path.is_file() {
                        continue;
                    }
                    let rel = path.strip_prefix(&root_for_cb).unwrap_or(&path);
                    if rel.components().count() != 1 {
                        continue;
                    }
                    let name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("");
                    if name.is_empty()
                        || name.starts_with('.')
                        || name.starts_with("~$")
                        || name.to_ascii_lowercase().ends_with(".tmp")
                        || name.to_ascii_lowercase().ends_with(".part")
                        || name.to_ascii_lowercase().ends_with(".crdownload")
                    {
                        continue;
                    }
                    hit.push(path);
                }
                if !hit.is_empty() {
                    let _ = raw_tx.send(hit);
                }
            },
            Config::default(),
        )
        .map_err(|e| format!("初始化全局收件箱监听器失败: {e}"))?;

        watcher
            .watch(&dir_path, RecursiveMode::NonRecursive)
            .map_err(|e| format!("启动全局收件箱监听失败: {e}"))?;

        let dir_for_thread = dir_path.clone();
        thread::spawn(move || {
            let mut pending: BTreeSet<String> = BTreeSet::new();
            loop {
                if stop_rx.try_recv().is_ok() {
                    break;
                }
                let timeout = if pending.is_empty() {
                    Duration::from_millis(300)
                } else {
                    Duration::from_millis(350)
                };
                match raw_rx.recv_timeout(timeout) {
                    Ok(paths) => {
                        for p in paths {
                            if let Some(n) = p.file_name().and_then(|s| s.to_str()) {
                                pending.insert(n.to_string());
                            }
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        if !pending.is_empty() {
                            let list: Vec<String> = pending.iter().cloned().collect();
                            pending.clear();
                            let _ = app.emit(
                                "inbox://files-detected",
                                InboxFilesDetectedEvent {
                                    scope: "global".to_string(),
                                    inbox_dir: dir_for_thread.to_string_lossy().to_string(),
                                    workspace_path: None,
                                    paths: list,
                                    timestamp: Utc::now().to_rfc3339(),
                                },
                            );
                        }
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        if let Ok(mut guard) = self.active.lock() {
            *guard = Some(ActiveWatcher {
                root_path: dir_path,
                _watcher: watcher,
                stop_tx,
            });
        }
        Ok(())
    }
}

fn is_relevant_event_kind(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
    )
}

fn should_ignore_path(root: &Path, path: &Path) -> bool {
    let rel = path.strip_prefix(root).unwrap_or(path);
    let rel_norm = rel.to_string_lossy().replace('\\', "/");
    // 放行 .loomtree/inbox_drafts.json 以支持外部或 Orca 写回草稿实时刷新
    if rel_norm.eq_ignore_ascii_case(".loomtree/inbox_drafts.json") {
        return false;
    }
    if rel_norm.starts_with("inbox/.processed") {
        return true;
    }
    for comp in rel.components() {
        let name = comp.as_os_str().to_string_lossy();
        if name == ".loomtree" || name == ".git" || name == "node_modules" {
            return true;
        }
        // 忽略原子写入和 Office 锁文件
        if (name.starts_with('.') && name.ends_with(".tmp")) || name.starts_with("~$") {
            return true;
        }
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".part") || lower.ends_with(".crdownload") {
            return true;
        }
    }
    false
}

/// 统一规范化路径键：优先 canonicalize，兼容新建/已删除路径，移除 Windows `\\?\` 前缀并转小写
fn normalize_path_key(path: &Path) -> String {
    let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let mut s = resolved.to_string_lossy().replace('\\', "/");
    if let Some(stripped) = s.strip_prefix("//?/") {
        s = stripped.to_string();
    }
    while s.len() > 1 && s.ends_with('/') {
        s.pop();
    }
    if cfg!(windows) {
        s.to_ascii_lowercase()
    } else {
        s
    }
}

fn is_suppressed_self_write(
    recent: &Arc<Mutex<Vec<(String, Instant)>>>,
    candidate: &Path,
) -> bool {
    let normalized = normalize_path_key(candidate);
    if let Ok(guard) = recent.lock() {
        let now = Instant::now();
        return guard.iter().any(|(written, ts)| {
            if now.duration_since(*ts).as_millis() > SELF_WRITE_SUPPRESS_MS as u128 {
                return false;
            }
            if normalized == *written {
                return true;
            }
            // 支持目录级前缀匹配（如新建或软删除 nodes/<id>/ 目录）
            if normalized.starts_with(written.as_str()) {
                return normalized
                    .as_bytes()
                    .get(written.len())
                    .map(|b| *b == b'/')
                    .unwrap_or(false);
            }
            false
        });
    }
    false
}
