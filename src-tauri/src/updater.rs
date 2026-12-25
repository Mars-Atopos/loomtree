use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

pub const DEFAULT_UPDATE_ENDPOINT: &str =
    "https://github.com/Mars-Atopos/loomtree/releases/latest/download/latest.json";
pub const DEFAULT_REPO_URL: &str = "https://github.com/Mars-Atopos/loomtree";
pub const UPDATE_PROGRESS_EVENT: &str = "loomtree://update-progress";

/// 应用更新基础元信息
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateMeta {
    pub current_version: String,
    pub default_endpoint: String,
    pub repo_url: String,
}

/// 检查更新返回结果
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub pub_date: Option<String>,
    pub body: Option<String>,
    pub endpoint_used: String,
    pub no_release_yet: bool,
}

/// 下载与安装进度事件载荷
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
    pub message: Option<String>,
}

/// 在线更新运行时状态
#[derive(Default)]
pub struct UpdaterState {
    pending: Mutex<Option<Update>>,
    busy: AtomicBool,
}

struct BusyGuard<'a>(&'a AtomicBool);

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// 校验自定义更新清单地址：仅允许 HTTPS 且必须包含 host
pub fn parse_custom_endpoint(raw: &str) -> Result<url::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("更新清单地址不能为空".to_string());
    }
    if trimmed.to_ascii_lowercase().starts_with("https:///") {
        return Err("更新清单地址缺少有效域名".to_string());
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|e| format!("更新清单地址格式无效：{e}"))?;
    if parsed.scheme() != "https" {
        return Err("为确保签名下载安全，自定义更新清单地址必须使用 https://".to_string());
    }
    if parsed.host_str().map(|h| h.trim().is_empty()).unwrap_or(true) {
        return Err("更新清单地址缺少有效域名".to_string());
    }
    Ok(parsed)
}

/// 计算下载百分比（安全 clamp 至 0.0..=100.0）
pub fn calc_progress_percent(downloaded: u64, total: Option<u64>) -> Option<f64> {
    let total = total?;
    if total == 0 {
        return None;
    }
    let raw = (downloaded as f64 / total as f64) * 100.0;
    Some(raw.clamp(0.0, 100.0))
}

/// 识别 GitHub 仓库尚无任何 Release 时的典型错误
pub fn is_no_release_yet_error(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    lower.contains("404")
        || lower.contains("not found")
        || lower.contains("could not fetch a valid release json")
        || lower.contains("release json")
}

/// 将 updater 底层英文错误转换为可读简体中文提示
pub fn format_updater_error(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("timed out") || lower.contains("timeout") {
        return "连接更新源超时，请检查网络或在设置中配置加速镜像地址后重试".to_string();
    }
    if lower.contains("signature") || lower.contains("verify") {
        return "更新包签名校验失败，已中止安装以保护程序安全".to_string();
    }
    if lower.contains("dns")
        || lower.contains("failed to connect")
        || lower.contains("error sending request")
        || lower.contains("connection refused")
        || lower.contains("network")
    {
        return "无法连接到更新服务器，请检查网络连接或稍后重试".to_string();
    }
    if is_no_release_yet_error(raw) {
        return "当前更新源尚未发布可用的 latest.json 更新清单".to_string();
    }
    format!("在线更新失败：{raw}")
}

fn emit_progress(app: &AppHandle, event: UpdateProgressEvent) {
    let _ = app.emit(UPDATE_PROGRESS_EVENT, event);
}

#[tauri::command]
pub fn get_app_update_info(app: AppHandle) -> AppUpdateMeta {
    AppUpdateMeta {
        current_version: app.package_info().version.to_string(),
        default_endpoint: DEFAULT_UPDATE_ENDPOINT.to_string(),
        repo_url: DEFAULT_REPO_URL.to_string(),
    }
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
    custom_endpoint: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let trimmed_custom = custom_endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let endpoint_used = trimmed_custom
        .unwrap_or(DEFAULT_UPDATE_ENDPOINT)
        .to_string();

    let mut builder = app.updater_builder().timeout(Duration::from_secs(20));
    if let Some(raw) = trimmed_custom {
        let parsed = parse_custom_endpoint(raw)?;
        builder = builder
            .endpoints(vec![parsed])
            .map_err(|e| format!("配置自定义更新源失败：{e}"))?;
    }

    let updater = builder
        .build()
        .map_err(|e| format_updater_error(&e.to_string()))?;

    match updater.check().await {
        Ok(Some(update)) => {
            let result = UpdateCheckResult {
                available: true,
                current_version: update.current_version.clone(),
                latest_version: Some(update.version.clone()),
                pub_date: update.date.map(|d| d.to_string()),
                body: update.body.clone(),
                endpoint_used,
                no_release_yet: false,
            };
            *state.pending.lock().await = Some(update);
            Ok(result)
        }
        Ok(None) => {
            *state.pending.lock().await = None;
            Ok(UpdateCheckResult {
                available: false,
                current_version,
                latest_version: None,
                pub_date: None,
                body: None,
                endpoint_used,
                no_release_yet: false,
            })
        }
        Err(err) => {
            let raw = err.to_string();
            *state.pending.lock().await = None;
            if is_no_release_yet_error(&raw) {
                return Ok(UpdateCheckResult {
                    available: false,
                    current_version,
                    latest_version: None,
                    pub_date: None,
                    body: None,
                    endpoint_used,
                    no_release_yet: true,
                });
            }
            Err(format_updater_error(&raw))
        }
    }
}

#[tauri::command]
pub async fn install_pending_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<(), String> {
    if state
        .busy
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("已有更新任务正在进行中，请勿重复操作".to_string());
    }
    let _guard = BusyGuard(&state.busy);

    let update = {
        let mut slot = state.pending.lock().await;
        slot.take()
            .ok_or_else(|| "当前没有待安装的新版本，请先重新检查更新".to_string())?
    };

    emit_progress(
        &app,
        UpdateProgressEvent {
            stage: "started".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(0.0),
            message: Some(format!("正在准备下载 v{}", update.version)),
        },
    );

    let mut downloaded_total = 0u64;
    let mut last_emitted_bytes = 0u64;
    let mut last_emit_at = Instant::now();
    let app_for_chunk = app.clone();
    let app_for_done = app.clone();

    let install_result = update
        .download_and_install(
            move |chunk_len, content_len| {
                let is_first = downloaded_total == 0;
                downloaded_total = downloaded_total.saturating_add(chunk_len as u64);
                let delta = downloaded_total.saturating_sub(last_emitted_bytes);
                let reached_end = content_len
                    .map(|total| downloaded_total >= total)
                    .unwrap_or(false);
                if is_first
                    || delta >= 64 * 1024
                    || last_emit_at.elapsed() >= Duration::from_millis(120)
                    || reached_end
                {
                    last_emitted_bytes = downloaded_total;
                    last_emit_at = Instant::now();
                    emit_progress(
                        &app_for_chunk,
                        UpdateProgressEvent {
                            stage: "downloading".to_string(),
                            downloaded_bytes: downloaded_total,
                            total_bytes: content_len,
                            percent: calc_progress_percent(downloaded_total, content_len),
                            message: None,
                        },
                    );
                }
            },
            move || {
                emit_progress(
                    &app_for_done,
                    UpdateProgressEvent {
                        stage: "installing".to_string(),
                        downloaded_bytes: downloaded_total,
                        total_bytes: Some(downloaded_total),
                        percent: Some(100.0),
                        message: Some("下载完成，正在校验签名并安装...".to_string()),
                    },
                );
            },
        )
        .await;

    if let Err(err) = install_result {
        let msg = format_updater_error(&err.to_string());
        // 放回待安装句柄，允许用户在界面直接重试
        *state.pending.lock().await = Some(update);
        emit_progress(
            &app,
            UpdateProgressEvent {
                stage: "error".to_string(),
                downloaded_bytes: downloaded_total,
                total_bytes: None,
                percent: None,
                message: Some(msg.clone()),
            },
        );
        return Err(msg);
    }

    emit_progress(
        &app,
        UpdateProgressEvent {
            stage: "restarting".to_string(),
            downloaded_bytes: downloaded_total,
            total_bytes: Some(downloaded_total),
            percent: Some(100.0),
            message: Some("安装完成，即将重启应用...".to_string()),
        },
    );

    let _ = tauri::async_runtime::spawn_blocking(|| {
        std::thread::sleep(Duration::from_millis(300));
    })
    .await;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_custom_endpoint_accepts_https() {
        let url = parse_custom_endpoint("  https://mirror.example.com/loomtree/latest.json  ")
            .expect("应接受合法 HTTPS 地址");
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("mirror.example.com"));
    }

    #[test]
    fn parse_custom_endpoint_rejects_http_and_invalid() {
        assert!(parse_custom_endpoint("http://example.com/latest.json").is_err());
        assert!(parse_custom_endpoint("not-a-url").is_err());
        assert!(parse_custom_endpoint("   ").is_err());
        assert!(parse_custom_endpoint("https:///latest.json").is_err());
    }

    #[test]
    fn calc_progress_percent_clamps_correctly() {
        assert_eq!(calc_progress_percent(50, Some(100)), Some(50.0));
        assert_eq!(calc_progress_percent(150, Some(100)), Some(100.0));
        assert_eq!(calc_progress_percent(10, Some(0)), None);
        assert_eq!(calc_progress_percent(10, None), None);
    }

    #[test]
    fn is_no_release_yet_error_matches_404() {
        assert!(is_no_release_yet_error("Could not fetch a valid release JSON from the remote"));
        assert!(is_no_release_yet_error("HTTP status client error (404 Not Found)"));
        assert!(!is_no_release_yet_error("connection timed out"));
    }

    #[test]
    fn format_updater_error_translates_common_cases() {
        assert!(format_updater_error("request timed out").contains("超时"));
        assert!(format_updater_error("invalid signature verification").contains("签名校验失败"));
        assert!(format_updater_error("error sending request for url").contains("无法连接"));
        assert!(format_updater_error("404 Not Found").contains("latest.json"));
    }
}
