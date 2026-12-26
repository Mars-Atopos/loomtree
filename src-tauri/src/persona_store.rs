use crate::workspace_io::atomic_write_string;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const PERSONA_PROMPT_MARKER: &str = "【个人工作口径与表达约束（务必遵守）】";
const MAX_PERSONA_PROMPT_CHARS: usize = 1200;

fn default_true() -> bool {
    true
}

fn default_skill_name() -> String {
    "my-work-style".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LexiconRule {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub avoid: String,
    #[serde(default)]
    pub prefer: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PersonaRuleItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillExportConfig {
    #[serde(default = "default_skill_name")]
    pub skill_name: String,
    #[serde(default)]
    pub skills_root_dir: String,
    #[serde(default)]
    pub sync_script_path: String,
    #[serde(default)]
    pub sync_script_args: String,
    #[serde(default)]
    pub auto_update_registry: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_exported_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_exported_path: Option<String>,
}

impl Default for SkillExportConfig {
    fn default() -> Self {
        Self {
            skill_name: default_skill_name(),
            skills_root_dir: String::new(),
            sync_script_path: String::new(),
            sync_script_args: String::new(),
            auto_update_registry: false,
            last_exported_at: None,
            last_exported_path: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PersonaCandidateRule {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default = "default_method_kind")]
    pub suggested_kind: String,
    #[serde(default)]
    pub avoid_term: String,
    #[serde(default)]
    pub prefer_term: String,
    #[serde(default = "default_count_one")]
    pub count: u32,
    #[serde(default)]
    pub examples: Vec<String>,
    #[serde(default)]
    pub last_seen_at: String,
}

fn default_method_kind() -> String {
    "method".to_string()
}

fn default_count_one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PersonalPersonaProfile {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub role_summary: String,
    #[serde(default)]
    pub lexicon_rules: Vec<LexiconRule>,
    #[serde(default)]
    pub method_rules: Vec<PersonaRuleItem>,
    #[serde(default)]
    pub report_style_rules: Vec<PersonaRuleItem>,
    #[serde(default)]
    pub pending_rules: Vec<PersonaCandidateRule>,
    #[serde(default)]
    pub skill_export: SkillExportConfig,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonaSkillExportResult {
    pub skill_file_path: String,
    pub registry_updated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub registry_message: Option<String>,
    pub sync_script_executed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_script_output: Option<String>,
    pub exported_at: String,
}

pub fn default_persona_profile() -> PersonalPersonaProfile {
    PersonalPersonaProfile {
        enabled: true,
        display_name: "个人工作口径".to_string(),
        role_summary: String::new(),
        lexicon_rules: vec![
            LexiconRule {
                id: "lex-1".to_string(),
                avoid: "赋能/抓手/闭环/颗粒度".to_string(),
                prefer: "直接写清楚具体做什么动作、产什么结果".to_string(),
                note: "常见空泛黑话".to_string(),
            },
            LexiconRule {
                id: "lex-2".to_string(),
                avoid: "底层逻辑/降维打击".to_string(),
                prefer: "原因、规则或具体做法".to_string(),
                note: "避免装腔词".to_string(),
            },
            LexiconRule {
                id: "lex-3".to_string(),
                avoid: "对齐/拉通/透传".to_string(),
                prefer: "确认、同步、通知".to_string(),
                note: "使用日常中文动词".to_string(),
            },
        ],
        method_rules: vec![
            PersonaRuleItem {
                id: "mth-1".to_string(),
                text: "拿不准的事实和数字直接标注未确认，不靠推测补齐。".to_string(),
                enabled: true,
            },
            PersonaRuleItem {
                id: "mth-2".to_string(),
                text: "首次出现英文缩写时用中文解释清楚，能写中文名就直接写中文名。".to_string(),
                enabled: true,
            },
        ],
        report_style_rules: vec![PersonaRuleItem {
            id: "rep-1".to_string(),
            text: "结论放第一句，再列依据和下一步；不写寒暄和总结套话。".to_string(),
            enabled: true,
        }],
        pending_rules: Vec::new(),
        skill_export: SkillExportConfig::default(),
        updated_at: Utc::now().to_rfc3339(),
    }
}

fn normalize_profile(profile: &mut PersonalPersonaProfile) {
    profile.display_name = profile.display_name.trim().to_string();
    profile.role_summary = profile.role_summary.trim().to_string();
    profile.skill_export.skill_name = profile.skill_export.skill_name.trim().to_ascii_lowercase();
    profile.skill_export.skills_root_dir = profile.skill_export.skills_root_dir.trim().to_string();
    profile.skill_export.sync_script_path =
        profile.skill_export.sync_script_path.trim().to_string();
    profile.skill_export.sync_script_args =
        profile.skill_export.sync_script_args.trim().to_string();

    for (idx, item) in profile.lexicon_rules.iter_mut().enumerate() {
        item.avoid = item.avoid.trim().to_string();
        item.prefer = item.prefer.trim().to_string();
        item.note = item.note.trim().to_string();
        if item.id.trim().is_empty() {
            item.id = format!("lex-{}", idx + 1);
        }
    }
    profile
        .lexicon_rules
        .retain(|item| !item.avoid.is_empty() || !item.prefer.is_empty());

    for (idx, item) in profile.method_rules.iter_mut().enumerate() {
        item.text = item.text.trim().to_string();
        if item.id.trim().is_empty() {
            item.id = format!("mth-{}", idx + 1);
        }
    }
    profile.method_rules.retain(|item| !item.text.is_empty());

    for (idx, item) in profile.report_style_rules.iter_mut().enumerate() {
        item.text = item.text.trim().to_string();
        if item.id.trim().is_empty() {
            item.id = format!("rep-{}", idx + 1);
        }
    }
    profile
        .report_style_rules
        .retain(|item| !item.text.is_empty());

    for (idx, item) in profile.pending_rules.iter_mut().enumerate() {
        item.text = item.text.trim().to_string();
        item.avoid_term = item.avoid_term.trim().to_string();
        item.prefer_term = item.prefer_term.trim().to_string();
        if item.suggested_kind != "lexicon" && item.suggested_kind != "report" {
            item.suggested_kind = "method".to_string();
        }
        if item.count == 0 {
            item.count = 1;
        }
        if item.id.trim().is_empty() {
            item.id = format!("cand-{}", idx + 1);
        }
    }
    profile.pending_rules.retain(|item| !item.text.is_empty());
}

pub fn load_persona_profile(file_path: &Path) -> PersonalPersonaProfile {
    let Ok(raw) = fs::read_to_string(file_path) else {
        return default_persona_profile();
    };
    let cleaned = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    match serde_json::from_str::<PersonalPersonaProfile>(cleaned) {
        Ok(mut profile) => {
            normalize_profile(&mut profile);
            if profile.updated_at.trim().is_empty() {
                profile.updated_at = Utc::now().to_rfc3339();
            }
            profile
        }
        Err(_) => default_persona_profile(),
    }
}

pub fn save_persona_profile(
    file_path: &Path,
    profile: &mut PersonalPersonaProfile,
) -> Result<PersonalPersonaProfile, String> {
    normalize_profile(profile);
    profile.updated_at = Utc::now().to_rfc3339();
    let json = serde_json::to_string_pretty(profile)
        .map_err(|e| format!("序列化个人口径档案失败: {e}"))?;
    atomic_write_string(file_path, &json).map_err(|e| format!("保存个人口径档案失败: {e}"))?;
    Ok(profile.clone())
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    let prefix: String = text.chars().take(max_chars).collect();
    format!("{prefix}…")
}

/// 生成精炼、高信号的个人口径 Prompt 约束块（绝不写入项目工作区文件）
pub fn render_persona_prompt_block(profile: &PersonalPersonaProfile) -> Option<String> {
    if !profile.enabled {
        return None;
    }
    let mut sections: Vec<String> = Vec::new();
    let role = profile.role_summary.trim();
    if !role.is_empty() {
        sections.push(format!("- 角色与背景：{role}"));
    }

    let valid_lex: Vec<&LexiconRule> = profile
        .lexicon_rules
        .iter()
        .filter(|r| !r.avoid.trim().is_empty() || !r.prefer.trim().is_empty())
        .collect();
    if !valid_lex.is_empty() {
        let mut lines = vec!["- 禁用黑话与口径替换：".to_string()];
        for rule in valid_lex {
            let avoid = rule.avoid.trim();
            let prefer = rule.prefer.trim();
            let note = rule.note.trim();
            let base = match (!avoid.is_empty(), !prefer.is_empty()) {
                (true, true) => format!("  - 避免「{avoid}」→ 改用「{prefer}」"),
                (true, false) => format!("  - 避免使用「{avoid}」"),
                (false, true) => format!("  - 统一使用「{prefer}」"),
                (false, false) => continue,
            };
            if note.is_empty() {
                lines.push(base);
            } else {
                lines.push(format!("{base}（{note}）"));
            }
        }
        sections.push(lines.join("\n"));
    }

    let methods: Vec<&str> = profile
        .method_rules
        .iter()
        .filter(|r| r.enabled && !r.text.trim().is_empty())
        .map(|r| r.text.trim())
        .collect();
    if !methods.is_empty() {
        let mut lines = vec!["- 工作法与判断红线：".to_string()];
        for text in methods {
            lines.push(format!("  - {text}"));
        }
        sections.push(lines.join("\n"));
    }

    let reports: Vec<&str> = profile
        .report_style_rules
        .iter()
        .filter(|r| r.enabled && !r.text.trim().is_empty())
        .map(|r| r.text.trim())
        .collect();
    if !reports.is_empty() {
        let mut lines = vec!["- 汇报与表达风格：".to_string()];
        for text in reports {
            lines.push(format!("  - {text}"));
        }
        sections.push(lines.join("\n"));
    }

    if sections.is_empty() {
        return None;
    }

    let body = format!("{PERSONA_PROMPT_MARKER}\n{}", sections.join("\n"));
    Some(truncate_chars(&body, MAX_PERSONA_PROMPT_CHARS))
}

pub fn validate_skill_name(name: &str) -> Result<String, String> {
    let cleaned = name.trim().to_ascii_lowercase();
    if cleaned.len() < 2 || cleaned.len() > 48 {
        return Err("Skill 名称长度需在 2 到 48 个字符之间".to_string());
    }
    if cleaned.starts_with('.') || cleaned.starts_with('-') {
        return Err("Skill 名称不能以 '.' 或 '-' 开头".to_string());
    }
    if cleaned.contains("..") || cleaned.contains('/') || cleaned.contains('\\') {
        return Err("Skill 名称不能包含路径分隔符或 '..'".to_string());
    }
    if !cleaned
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
    {
        return Err("Skill 名称仅允许小写字母、数字、连字符 '-' 与下划线 '_'".to_string());
    }
    Ok(cleaned)
}

fn sanitize_md_cell(raw: &str) -> String {
    raw.replace('|', "｜")
        .replace('\r', " ")
        .replace('\n', " ")
        .trim()
        .to_string()
}

fn quote_yaml_scalar(raw: &str) -> String {
    let single_line = raw
        .replace('\r', " ")
        .replace('\n', " ")
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    format!("\"{}\"", single_line.trim())
}

pub fn render_persona_skill_markdown(profile: &PersonalPersonaProfile) -> Result<String, String> {
    let skill_name = validate_skill_name(&profile.skill_export.skill_name)?;
    let title = if profile.display_name.trim().is_empty() {
        "个人工作口径与风格".to_string()
    } else {
        profile.display_name.trim().to_string()
    };
    let updated_ymd = Utc::now().format("%Y-%m-%d").to_string();
    let description = format!(
        "遵守用户的{}：包含禁黑话与口径替换表、工作法红线和汇报风格。在对话分析、总结文档或撰写汇报时按本规范表达。",
        title
    );

    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!("name: {skill_name}\n"));
    out.push_str(&format!("description: {}\n", quote_yaml_scalar(&description)));
    out.push_str("metadata:\n");
    out.push_str("  source: \"LoomTree Persona Profile\"\n");
    out.push_str(&format!("  updated: \"{updated_ymd}\"\n"));
    out.push_str("---\n\n");
    out.push_str(&format!("# {title}\n\n"));

    if !profile.role_summary.trim().is_empty() {
        out.push_str("## 角色定位\n\n");
        out.push_str(&format!("{}\n\n", profile.role_summary.trim()));
    }

    let valid_lex: Vec<&LexiconRule> = profile
        .lexicon_rules
        .iter()
        .filter(|r| !r.avoid.trim().is_empty() || !r.prefer.trim().is_empty())
        .collect();
    if !valid_lex.is_empty() {
        out.push_str("## 禁词与口径替换表\n\n");
        out.push_str("| 避免使用 | 改用表达 | 说明 |\n");
        out.push_str("| --- | --- | --- |\n");
        for rule in valid_lex {
            let avoid = sanitize_md_cell(&rule.avoid);
            let prefer = sanitize_md_cell(&rule.prefer);
            let note = sanitize_md_cell(&rule.note);
            out.push_str(&format!(
                "| {} | {} | {} |\n",
                if avoid.is_empty() { "-" } else { &avoid },
                if prefer.is_empty() { "-" } else { &prefer },
                if note.is_empty() { "-" } else { &note },
            ));
        }
        out.push('\n');
    }

    let methods: Vec<&str> = profile
        .method_rules
        .iter()
        .filter(|r| r.enabled && !r.text.trim().is_empty())
        .map(|r| r.text.trim())
        .collect();
    if !methods.is_empty() {
        out.push_str("## 工作法与判断红线\n\n");
        for text in methods {
            out.push_str(&format!("- {text}\n"));
        }
        out.push('\n');
    }

    let reports: Vec<&str> = profile
        .report_style_rules
        .iter()
        .filter(|r| r.enabled && !r.text.trim().is_empty())
        .map(|r| r.text.trim())
        .collect();
    if !reports.is_empty() {
        out.push_str("## 汇报与沟通风格\n\n");
        for text in reports {
            out.push_str(&format!("- {text}\n"));
        }
        out.push('\n');
    }

    Ok(out)
}

fn upsert_skills_registry_entry(
    registry_path: &Path,
    skill_name: &str,
    summary: &str,
    date_ymd: &str,
) -> Result<(bool, String), String> {
    let raw = fs::read_to_string(registry_path)
        .map_err(|e| format!("读取 SKILLS-REGISTRY.md 失败: {e}"))?;
    let cleaned = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    let line_ending = if cleaned.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let had_trailing_nl = cleaned.ends_with('\n');
    let mut lines: Vec<String> = cleaned.lines().map(|l| l.to_string()).collect();

    let Some(section_idx) = lines.iter().position(|l| l.trim() == "## 已登记") else {
        return Ok((
            false,
            "未在 SKILLS-REGISTRY.md 中找到「## 已登记」标题，已跳过登记簿更新".to_string(),
        ));
    };

    let mut header_idx = None;
    for (idx, line) in lines.iter().enumerate().skip(section_idx + 1) {
        let t = line.trim();
        if t.starts_with("## ") {
            break;
        }
        if t.starts_with('|') && t.contains("名称") {
            header_idx = Some(idx);
            break;
        }
    }
    let Some(header_idx) = header_idx else {
        return Ok((
            false,
            "未找到标准登记表格表头，已跳过登记簿更新".to_string(),
        ));
    };
    let sep_idx = header_idx + 1;
    if sep_idx >= lines.len() || !lines[sep_idx].trim().starts_with('|') {
        return Ok((false, "登记表格缺少分隔行，已跳过登记簿更新".to_string()));
    }

    let mut last_data_idx = sep_idx;
    let mut max_no = 0usize;
    let mut existing_idx = None;
    let name_marker = format!("`{skill_name}`");

    for (idx, line) in lines.iter().enumerate().skip(sep_idx + 1) {
        let t = line.trim();
        if !t.starts_with('|') {
            break;
        }
        last_data_idx = idx;
        let parts: Vec<&str> = t.split('|').collect();
        if parts.len() >= 4 {
            if let Ok(n) = parts[1].trim().parse::<usize>() {
                max_no = max_no.max(n);
            }
            if parts[2].trim() == name_marker {
                existing_idx = Some(idx);
            }
        }
    }

    let clean_summary = sanitize_md_cell(summary);
    let msg = if let Some(idx) = existing_idx {
        let mut parts: Vec<String> = lines[idx].split('|').map(|p| p.to_string()).collect();
        if parts.len() >= 8 {
            parts[3] = format!(" {clean_summary} ");
            parts[6] = format!(" {date_ymd}（LoomTree 同步） ");
            lines[idx] = parts.join("|");
            format!("已更新 SKILLS-REGISTRY.md 中的 `{skill_name}` 条目")
        } else {
            return Ok((
                false,
                "已有记录列数与预期不符，已保留原行未改动".to_string(),
            ));
        }
    } else {
        let next_no = max_no + 1;
        let trigger = format!("对话分析、总结文档或撰写汇报时遵守个人口径；可显式点名 `{skill_name}`");
        let new_row = format!(
            "| {next_no} | `{skill_name}` | {clean_summary} | {trigger} | LoomTree 个人档案导出 | {date_ymd} |"
        );
        lines.insert(last_data_idx + 1, new_row);
        format!("已向 SKILLS-REGISTRY.md 追加 `{skill_name}` 条目（#{next_no}）")
    };

    let mut updated = lines.join(line_ending);
    if had_trailing_nl {
        updated.push_str(line_ending);
    }
    atomic_write_string(registry_path, &updated)
        .map_err(|e| format!("写入 SKILLS-REGISTRY.md 失败: {e}"))?;
    Ok((true, msg))
}

fn run_sync_script(script_path: &Path, args_raw: &str) -> Result<String, String> {
    if !script_path.is_file() {
        return Err(format!(
            "同步脚本不存在或不是文件: {}",
            script_path.display()
        ));
    }
    let ext = script_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let mut cmd = match ext.as_str() {
        "ps1" => {
            let mut c = Command::new("powershell");
            c.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]);
            c.arg(script_path);
            c
        }
        "cmd" | "bat" => {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(script_path);
            c
        }
        "sh" => {
            let mut c = Command::new("sh");
            c.arg(script_path);
            c
        }
        _ => {
            return Err("同步脚本仅支持 .ps1、.cmd、.bat 或 .sh 文件".to_string());
        }
    };

    for token in args_raw.split_whitespace() {
        cmd.arg(token);
    }

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .map_err(|e| format!("执行同步脚本失败: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = match (stdout.is_empty(), stderr.is_empty()) {
        (true, true) => "脚本已执行完成（无输出）".to_string(),
        (false, true) => stdout,
        (true, false) => stderr,
        (false, false) => format!("{stdout}\n{stderr}"),
    };
    if !output.status.success() {
        return Err(format!(
            "同步脚本退出码异常（{:?}）：{}",
            output.status.code(),
            truncate_chars(&combined, 400)
        ));
    }
    Ok(truncate_chars(&combined, 400))
}

pub fn export_persona_skill(
    profile_file: &Path,
    profile: &mut PersonalPersonaProfile,
) -> Result<PersonaSkillExportResult, String> {
    normalize_profile(profile);
    let skill_name = validate_skill_name(&profile.skill_export.skill_name)?;
    let root_raw = profile.skill_export.skills_root_dir.trim();
    if root_raw.is_empty() {
        return Err("请先选择本机 Skills 根目录（不会自动猜测或硬编码路径）".to_string());
    }
    let root_dir = PathBuf::from(root_raw);
    if !root_dir.is_dir() {
        return Err(format!("所选 Skills 根目录不存在: {}", root_dir.display()));
    }

    let markdown = render_persona_skill_markdown(profile)?;
    let target_dir = root_dir.join(&skill_name);
    let target_file = target_dir.join("SKILL.md");
    atomic_write_string(&target_file, &markdown)
        .map_err(|e| format!("写入 SKILL.md 失败: {e}"))?;

    let now = Utc::now();
    let exported_at = now.to_rfc3339();
    let date_ymd = now.format("%Y-%m-%d").to_string();

    let mut registry_updated = false;
    let mut registry_message = None;
    if profile.skill_export.auto_update_registry {
        let registry_path = root_dir.join("SKILLS-REGISTRY.md");
        if registry_path.is_file() {
            let summary = format!(
                "LoomTree 导出的{}（含禁黑话替换表、工作法与汇报风格）",
                if profile.display_name.is_empty() {
                    "个人口径档案"
                } else {
                    profile.display_name.as_str()
                }
            );
            let (ok, msg) =
                upsert_skills_registry_entry(&registry_path, &skill_name, &summary, &date_ymd)?;
            registry_updated = ok;
            registry_message = Some(msg);
        } else {
            registry_message = Some("根目录未找到 SKILLS-REGISTRY.md，已跳过登记簿更新".to_string());
        }
    }

    let mut sync_script_executed = false;
    let mut sync_script_output = None;
    let script_raw = profile.skill_export.sync_script_path.trim();
    if !script_raw.is_empty() {
        let output = run_sync_script(Path::new(script_raw), &profile.skill_export.sync_script_args)?;
        sync_script_executed = true;
        sync_script_output = Some(output);
    }

    let skill_file_str = target_file.to_string_lossy().to_string();
    profile.skill_export.last_exported_at = Some(exported_at.clone());
    profile.skill_export.last_exported_path = Some(skill_file_str.clone());
    save_persona_profile(profile_file, profile)?;

    Ok(PersonaSkillExportResult {
        skill_file_path: skill_file_str,
        registry_updated,
        registry_message,
        sync_script_executed,
        sync_script_output,
        exported_at,
    })
}

fn normalize_feedback_key(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '，' | '。' | '！' | '？' | '、' | ',' | '.' | '!' | '?' | ';' | '；' | ':' | '：' | '「' | '」' | '"' | '\'' | '(' | ')' | '（' | '）'))
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn classify_feedback_reason(reason: &str) -> (&'static str, String, String) {
    let trimmed = reason.trim();
    if let Some((left, right)) = trimmed.split_once("改成").or_else(|| trimmed.split_once("换成")) {
        let avoid = left
            .trim_start_matches("把")
            .trim_start_matches("不要用")
            .trim_start_matches("别用")
            .trim_matches(|c: char| c.is_whitespace() || matches!(c, '「' | '」' | '"' | '\'' | '“' | '”'))
            .to_string();
        let prefer = right
            .trim_matches(|c: char| c.is_whitespace() || matches!(c, '「' | '」' | '"' | '\'' | '“' | '”' | '。' | '，'))
            .to_string();
        if !avoid.is_empty() && !prefer.is_empty() && avoid.chars().count() <= 16 {
            return ("lexicon", avoid, prefer);
        }
    }
    for prefix in ["别用", "不要用", "禁用", "不用"] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let term = rest
                .split(['，', '。', ',', ';', '；', ' '])
                .next()
                .unwrap_or("")
                .trim_matches(|c: char| matches!(c, '「' | '」' | '"' | '\'' | '“' | '”'))
                .to_string();
            if !term.is_empty() && term.chars().count() <= 14 {
                return ("lexicon", term, String::new());
            }
        }
    }
    if ["禁", "别用", "不要用", "缩写", "黑话", "改成", "换成"]
        .iter()
        .any(|kw| trimmed.contains(kw))
    {
        return ("lexicon", String::new(), String::new());
    }
    if ["汇报", "先说", "结论", "格式", "太长", "套话", "语气", "简洁"]
        .iter()
        .any(|kw| trimmed.contains(kw))
    {
        return ("report", String::new(), String::new());
    }
    ("method", String::new(), String::new())
}

/// 记录用户在驳回或手改合稿草稿时留下的原因，自动聚合并累计频次（≥ 2 次提醒升级）
pub fn record_persona_feedback(
    file_path: &Path,
    reason: &str,
    context_hint: Option<&str>,
) -> Result<PersonalPersonaProfile, String> {
    let trimmed = reason.trim();
    if trimmed.is_empty() {
        return Ok(load_persona_profile(file_path));
    }
    let mut profile = load_persona_profile(file_path);
    let norm_new = normalize_feedback_key(trimmed);
    let now = Utc::now().to_rfc3339();
    let hint_clean = context_hint
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_chars(s, 80));

    let matched_idx = profile.pending_rules.iter().position(|cand| {
        let norm_old = normalize_feedback_key(&cand.text);
        if norm_old.is_empty() || norm_new.is_empty() {
            return false;
        }
        norm_old == norm_new
            || (norm_old.chars().count() >= 4 && norm_new.contains(&norm_old))
            || (norm_new.chars().count() >= 4 && norm_old.contains(&norm_new))
    });

    if let Some(idx) = matched_idx {
        let cand = &mut profile.pending_rules[idx];
        cand.count = cand.count.saturating_add(1);
        cand.last_seen_at = now;
        if let Some(h) = hint_clean {
            if !cand.examples.iter().any(|e| e == &h) {
                cand.examples.push(h);
                if cand.examples.len() > 3 {
                    let drop_count = cand.examples.len() - 3;
                    cand.examples.drain(0..drop_count);
                }
            }
        }
    } else {
        let (kind, avoid_term, prefer_term) = classify_feedback_reason(trimmed);
        let next_id = format!(
            "cand-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        );
        let mut examples = Vec::new();
        if let Some(h) = hint_clean {
            examples.push(h);
        }
        profile.pending_rules.push(PersonaCandidateRule {
            id: next_id,
            text: truncate_chars(trimmed, 160),
            suggested_kind: kind.to_string(),
            avoid_term,
            prefer_term,
            count: 1,
            examples,
            last_seen_at: now,
        });
    }

    profile.pending_rules.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| b.last_seen_at.cmp(&a.last_seen_at))
    });
    save_persona_profile(file_path, &mut profile)
}

/// 将习惯演化候选升级写入正式规则列表
pub fn promote_persona_candidate(
    file_path: &Path,
    candidate_id: &str,
    target_kind: &str,
    avoid_term: Option<&str>,
    prefer_term: Option<&str>,
    rule_text: Option<&str>,
) -> Result<PersonalPersonaProfile, String> {
    let mut profile = load_persona_profile(file_path);
    let Some(pos) = profile
        .pending_rules
        .iter()
        .position(|c| c.id == candidate_id.trim())
    else {
        return Err("未找到对应的待升级候选规则".to_string());
    };
    let cand = profile.pending_rules.remove(pos);
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    match target_kind.trim() {
        "lexicon" => {
            let avoid = avoid_term
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    if !cand.avoid_term.is_empty() {
                        cand.avoid_term.clone()
                    } else {
                        cand.text.clone()
                    }
                });
            let prefer = prefer_term
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    if !cand.prefer_term.is_empty() {
                        cand.prefer_term.clone()
                    } else {
                        "改用直白具体的中文表达".to_string()
                    }
                });
            let exists = profile
                .lexicon_rules
                .iter()
                .any(|r| r.avoid.trim() == avoid && r.prefer.trim() == prefer);
            if !exists {
                profile.lexicon_rules.push(LexiconRule {
                    id: format!("lex-{ts}"),
                    avoid,
                    prefer,
                    note: "由审稿反馈升级".to_string(),
                });
            }
        }
        "report" => {
            let text = rule_text
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(cand.text.as_str())
                .to_string();
            if !profile.report_style_rules.iter().any(|r| r.text.trim() == text) {
                profile.report_style_rules.push(PersonaRuleItem {
                    id: format!("rep-{ts}"),
                    text,
                    enabled: true,
                });
            }
        }
        _ => {
            let text = rule_text
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(cand.text.as_str())
                .to_string();
            if !profile.method_rules.iter().any(|r| r.text.trim() == text) {
                profile.method_rules.push(PersonaRuleItem {
                    id: format!("mth-{ts}"),
                    text,
                    enabled: true,
                });
            }
        }
    }

    save_persona_profile(file_path, &mut profile)
}

/// 忽略并移除一条习惯演化候选规则
pub fn dismiss_persona_candidate(
    file_path: &Path,
    candidate_id: &str,
) -> Result<PersonalPersonaProfile, String> {
    let mut profile = load_persona_profile(file_path);
    profile
        .pending_rules
        .retain(|c| c.id != candidate_id.trim());
    save_persona_profile(file_path, &mut profile)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("loomtree_persona_{tag}_{nanos}"))
    }

    #[test]
    fn persona_profile_save_and_load_roundtrip() {
        let dir = temp_test_dir("roundtrip");
        let file = dir.join("persona_profile.json");

        let mut profile = default_persona_profile();
        profile.display_name = "  测试口径  ".to_string();
        profile.role_summary = "  数据分析与工程协作  ".to_string();
        profile.skill_export.skill_name = "My-Work_Style".to_string();
        profile.lexicon_rules.push(LexiconRule {
            id: String::new(),
            avoid: "  ".to_string(),
            prefer: "  ".to_string(),
            note: "空行应被过滤".to_string(),
        });

        let saved = save_persona_profile(&file, &mut profile).unwrap();
        assert_eq!(saved.display_name, "测试口径");
        assert_eq!(saved.skill_export.skill_name, "my-work_style");
        assert_eq!(saved.lexicon_rules.len(), 3);

        let loaded = load_persona_profile(&file);
        assert_eq!(loaded.display_name, "测试口径");
        assert_eq!(loaded.role_summary, "数据分析与工程协作");
        assert_eq!(loaded.lexicon_rules.len(), 3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn render_persona_prompt_block_respects_enabled_and_empty_state() {
        let mut profile = default_persona_profile();
        let prompt = render_persona_prompt_block(&profile).unwrap();
        assert!(prompt.starts_with(PERSONA_PROMPT_MARKER));
        assert!(prompt.contains("赋能/抓手/闭环/颗粒度"));

        profile.enabled = false;
        assert!(render_persona_prompt_block(&profile).is_none());

        profile.enabled = true;
        profile.role_summary.clear();
        profile.lexicon_rules.clear();
        profile.method_rules.iter_mut().for_each(|r| r.enabled = false);
        profile
            .report_style_rules
            .iter_mut()
            .for_each(|r| r.enabled = false);
        assert!(render_persona_prompt_block(&profile).is_none());
    }

    #[test]
    fn validate_skill_name_rejects_traversal_and_invalid_chars() {
        assert_eq!(validate_skill_name("My-Style_01").unwrap(), "my-style_01");
        assert!(validate_skill_name("a").is_err());
        assert!(validate_skill_name("../escape").is_err());
        assert!(validate_skill_name("foo/bar").is_err());
        assert!(validate_skill_name("-leading").is_err());
        assert!(validate_skill_name("中文名称").is_err());
    }

    #[test]
    fn export_persona_skill_writes_skill_md_and_updates_registry_idempotently() {
        let dir = temp_test_dir("export");
        let skills_root = dir.join("skills");
        fs::create_dir_all(&skills_root).unwrap();
        let profile_file = dir.join("persona_profile.json");
        let registry_file = skills_root.join("SKILLS-REGISTRY.md");

        let registry_seed = "\
# 登记簿\n\n\
## 已登记\n\n\
| # | 名称 | 作用 | 触发方式 | 来源 / 版本 | 安装日期 |\n\
|---|------|------|----------|-------------|----------|\n\
| 1 | `sample-skill` | 示例技能 | 手动 | 本地 | 2026-01-01 |\n";
        fs::write(&registry_file, registry_seed).unwrap();

        let mut profile = default_persona_profile();
        profile.display_name = "我的口径".to_string();
        profile.skill_export.skill_name = "my-custom-style".to_string();
        profile.skill_export.skills_root_dir = skills_root.to_string_lossy().to_string();
        profile.skill_export.auto_update_registry = true;

        let first = export_persona_skill(&profile_file, &mut profile).unwrap();
        assert!(first.registry_updated);
        assert!(!first.sync_script_executed);
        let skill_bytes = fs::read(&first.skill_file_path).unwrap();
        assert!(!skill_bytes.starts_with(&[0xEF, 0xBB, 0xBF]));
        let skill_text = String::from_utf8(skill_bytes).unwrap();
        assert!(skill_text.contains("name: my-custom-style"));
        assert!(skill_text.contains("## 禁词与口径替换表"));

        let reg_after_first = fs::read_to_string(&registry_file).unwrap();
        assert!(reg_after_first.contains("| 2 | `my-custom-style` |"));

        // 二次导出应幂等更新第 2 行，不重复追加第 3 行
        profile.display_name = "我的口径 v2".to_string();
        let second = export_persona_skill(&profile_file, &mut profile).unwrap();
        assert!(second.registry_updated);
        let reg_bytes = fs::read(&registry_file).unwrap();
        assert!(!reg_bytes.starts_with(&[0xEF, 0xBB, 0xBF]));
        let reg_after_second = String::from_utf8(reg_bytes).unwrap();
        let matching_rows: Vec<&str> = reg_after_second
            .lines()
            .filter(|l| l.contains("| `my-custom-style` |"))
            .collect();
        assert_eq!(matching_rows.len(), 1);
        assert!(matching_rows[0].starts_with("| 2 |"));
        assert!(matching_rows[0].contains("我的口径 v2"));
        assert!(!reg_after_second.contains("| 3 |"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn persona_feedback_accumulates_count_and_promotes_to_rules() {
        let dir = temp_test_dir("feedback");
        let file = dir.join("persona_profile.json");

        let p1 = record_persona_feedback(&file, "把口径对齐改成确认规则", Some("周会纪要.md")).unwrap();
        assert_eq!(p1.pending_rules.len(), 1);
        assert_eq!(p1.pending_rules[0].suggested_kind, "lexicon");
        assert_eq!(p1.pending_rules[0].avoid_term, "口径对齐");
        assert_eq!(p1.pending_rules[0].prefer_term, "确认规则");
        assert_eq!(p1.pending_rules[0].count, 1);

        let p2 = record_persona_feedback(&file, "把口径对齐改成确认规则！", Some("复盘纪要.md")).unwrap();
        assert_eq!(p2.pending_rules.len(), 1);
        assert_eq!(p2.pending_rules[0].count, 2);
        assert_eq!(p2.pending_rules[0].examples.len(), 2);

        let cand_id = p2.pending_rules[0].id.clone();
        let promoted =
            promote_persona_candidate(&file, &cand_id, "lexicon", None, None, None).unwrap();
        assert!(promoted.pending_rules.is_empty());
        assert!(promoted
            .lexicon_rules
            .iter()
            .any(|r| r.avoid == "口径对齐" && r.prefer == "确认规则"));

        let p3 = record_persona_feedback(&file, "结论太长先说重点", None).unwrap();
        assert_eq!(p3.pending_rules.len(), 1);
        assert_eq!(p3.pending_rules[0].suggested_kind, "report");
        let drop_id = p3.pending_rules[0].id.clone();
        let after_drop = dismiss_persona_candidate(&file, &drop_id).unwrap();
        assert!(after_drop.pending_rules.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn persona_profile_backward_compatible_without_pending_rules() {
        let dir = temp_test_dir("compat");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("persona_profile.json");
        let legacy_json = r#"{
            "enabled": true,
            "displayName": "旧版档案",
            "roleSummary": "研发",
            "lexiconRules": [],
            "methodRules": [],
            "reportStyleRules": [],
            "skillExport": { "skillName": "old-style" },
            "updatedAt": "2026-01-01T00:00:00Z"
        }"#;
        fs::write(&file, legacy_json).unwrap();

        let loaded = load_persona_profile(&file);
        assert_eq!(loaded.display_name, "旧版档案");
        assert!(loaded.pending_rules.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
