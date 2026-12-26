use crate::workspace_io::{atomic_write_string, get_workspace_sync_status};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenAiSecretFile {
    api_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAiChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAiChatRequestInput {
    #[serde(default)]
    pub root_path: Option<String>,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub api_key_override: Option<String>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    pub messages: Vec<OpenAiChatMessage>,
    #[serde(default = "default_true")]
    pub include_workspace_brief: bool,
    #[serde(default = "default_true")]
    pub include_persona: bool,
}

fn normalize_reasoning_effort(raw: Option<&str>) -> Option<&'static str> {
    match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        Some("minimal") => Some("minimal"),
        Some("low") => Some("low"),
        Some("medium") => Some("medium"),
        Some("high") => Some("high"),
        Some("xhigh") => Some("xhigh"),
        _ => None,
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAiChatResponse {
    pub reply: String,
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_tokens: Option<u64>,
}

/// 将 OpenAI 兼容 API Key 保存到本机应用配置目录（绝不写入工作区目录或 app_settings.json）
pub fn save_openai_api_key(secret_file: &Path, api_key: &str) -> Result<(), String> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return clear_openai_api_key(secret_file);
    }
    let payload = OpenAiSecretFile {
        api_key: trimmed.to_string(),
    };
    let json = serde_json::to_string_pretty(&payload).map_err(|e| format!("序列化失败: {e}"))?;
    atomic_write_string(secret_file, &json).map_err(|e| format!("保存本机密钥失败: {e}"))
}

/// 从本机应用配置目录读取 OpenAI 兼容 API Key（仅后端内部使用，不回传明文给前端）
pub fn load_openai_api_key(secret_file: &Path) -> Option<String> {
    let raw = fs::read_to_string(secret_file).ok()?;
    let cleaned = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    let parsed: OpenAiSecretFile = serde_json::from_str(cleaned).ok()?;
    let key = parsed.api_key.trim().to_string();
    if key.is_empty() {
        None
    } else {
        Some(key)
    }
}

/// 清除本机保存的 OpenAI 兼容 API Key
pub fn clear_openai_api_key(secret_file: &Path) -> Result<(), String> {
    if secret_file.exists() {
        fs::remove_file(secret_file).map_err(|e| format!("清除本机密钥失败: {e}"))?;
    }
    Ok(())
}

/// 规范化 OpenAI 兼容 chat/completions 地址
pub fn build_openai_completions_url(base_url: &str) -> Result<String, String> {
    let trimmed = base_url.trim();
    let effective = if trimmed.is_empty() {
        "https://api.openai.com/v1"
    } else {
        trimmed
    };
    let lower = effective.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("接口 Base URL 必须以 http:// 或 https:// 开头".to_string());
    }
    let no_trailing = effective.trim_end_matches('/');
    let url = if no_trailing.to_ascii_lowercase().ends_with("/chat/completions") {
        no_trailing.to_string()
    } else {
        format!("{no_trailing}/chat/completions")
    };
    Ok(url)
}

fn is_local_endpoint(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://localhost")
        || lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://[::1]")
}

fn format_http_error(status: reqwest::StatusCode, body_text: &str) -> String {
    let snippet: String = body_text.trim().chars().take(240).collect();
    match status.as_u16() {
        401 | 403 => "鉴权失败（401/403），请检查本机 API Key 是否正确或已过期".to_string(),
        404 => format!("接口地址不存在（404），请确认 Base URL 与模型路径：{snippet}"),
        429 => "请求过于频繁或额度不足（429），请稍后再试".to_string(),
        code => format!("模型接口返回错误（HTTP {code}）: {snippet}"),
    }
}

pub fn compose_openai_system_prompt(brief_text: &str, persona_prompt: Option<&str>) -> String {
    let base = if brief_text.trim().is_empty() {
        "你是 LoomTree 项目助手，请用简体中文简洁回答用户关于项目规划与工作流拆解的问题。当前通过纯 OpenAI 兼容接口对话，无法直接修改用户本地文件；如用户需要自动改写项目文件，请建议切换至 Orca 会话通道。".to_string()
    } else {
        format!(
            "你是 LoomTree 项目助手，请用简体中文基于以下当前工作区摘要回答问题。注意：当前通过纯 OpenAI 兼容接口对话，无法直接读写用户本地文件；如用户要求直接修改画布节点、文档或待办，请给出可执行修改建议并提示用户切换到 Orca 会话通道自动执行。\n\n{brief_text}"
        )
    };
    match persona_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        Some(persona) => format!("{base}\n\n---\n{persona}"),
        None => base,
    }
}

/// 通过 OpenAI 兼容协议发起对话，可选自动注入当前工作区摘要 `.loomtree/agent_brief.md` 与个人口径约束
pub async fn send_openai_chat_message(
    secret_file: &Path,
    persona_prompt: Option<&str>,
    input: OpenAiChatRequestInput,
) -> Result<OpenAiChatResponse, String> {
    let endpoint = build_openai_completions_url(&input.base_url)?;
    let model = input.model.trim().to_string();
    if model.is_empty() {
        return Err("请先填写模型名称（例如 gpt-4.1、deepseek-chat 或本地 Ollama 模型名）".to_string());
    }

    let api_key = input
        .api_key_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| load_openai_api_key(secret_file));

    if api_key.is_none() && !is_local_endpoint(&endpoint) {
        return Err("尚未配置本机 API Key，请在对话面板或「设置 → API 与模型」中填入并保存".to_string());
    }

    let mut outbound_messages: Vec<serde_json::Value> = Vec::new();
    let trimmed_persona = persona_prompt.map(str::trim).filter(|s| !s.is_empty());
    if input.include_workspace_brief || (input.include_persona && trimmed_persona.is_some()) {
        let mut brief_text = String::new();
        if input.include_workspace_brief {
            if let Some(root) = input
                .root_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                if let Ok(status) = get_workspace_sync_status(root) {
                    if let Ok(raw) = fs::read_to_string(&status.brief_path) {
                        brief_text = raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string();
                    }
                }
            }
        }
        let sys_prompt = compose_openai_system_prompt(
            &brief_text,
            if input.include_persona {
                trimmed_persona
            } else {
                None
            },
        );
        outbound_messages.push(serde_json::json!({
            "role": "system",
            "content": sys_prompt,
        }));
    }

    for msg in &input.messages {
        let role = msg.role.trim();
        let content = msg.content.trim();
        if content.is_empty() {
            continue;
        }
        if role == "user" || role == "assistant" || role == "system" {
            outbound_messages.push(serde_json::json!({
                "role": role,
                "content": content,
            }));
        }
    }

    if outbound_messages.is_empty() {
        return Err("发送内容不能为空".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;

    let mut payload = serde_json::json!({
        "model": model,
        "messages": outbound_messages,
    });
    if let Some(effort) = normalize_reasoning_effort(input.reasoning_effort.as_deref()) {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("reasoning_effort".to_string(), serde_json::json!(effort));
        }
    }

    let mut req = client.post(&endpoint).json(&payload);
    if let Some(key) = api_key {
        req = req.bearer_auth(key);
    }

    let resp = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "请求模型接口超时（60 秒），请检查网络或代理设置".to_string()
        } else {
            format!("无法连接到模型接口: {e}")
        }
    })?;

    let status = resp.status();
    let body_text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format_http_error(status, &body_text));
    }

    let parsed: serde_json::Value =
        serde_json::from_str(&body_text).map_err(|e| format!("解析模型响应 JSON 失败: {e}"))?;
    let reply = parsed
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|item| item.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "模型返回成功但未包含有效文本回复".to_string())?
        .to_string();
    let resolved_model = parsed
        .get("model")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&model)
        .to_string();
    let total_tokens = parsed
        .get("usage")
        .and_then(|u| u.get("total_tokens"))
        .and_then(|v| v.as_u64());

    Ok(OpenAiChatResponse {
        reply,
        model: resolved_model,
        total_tokens,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_openai_completions_url_normalizes_paths() {
        assert_eq!(
            build_openai_completions_url("").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_openai_completions_url("https://api.deepseek.com/v1/").unwrap(),
            "https://api.deepseek.com/v1/chat/completions"
        );
        assert_eq!(
            build_openai_completions_url("http://localhost:11434/v1/chat/completions").unwrap(),
            "http://localhost:11434/v1/chat/completions"
        );
        assert!(build_openai_completions_url("ftp://example.com").is_err());
    }

    #[test]
    fn normalize_reasoning_effort_filters_default_and_invalid() {
        assert_eq!(normalize_reasoning_effort(None), None);
        assert_eq!(normalize_reasoning_effort(Some("")), None);
        assert_eq!(normalize_reasoning_effort(Some("default")), None);
        assert_eq!(normalize_reasoning_effort(Some("unknown")), None);
        assert_eq!(normalize_reasoning_effort(Some(" LOW ")), Some("low"));
        assert_eq!(normalize_reasoning_effort(Some("medium")), Some("medium"));
        assert_eq!(normalize_reasoning_effort(Some("high")), Some("high"));
        assert_eq!(normalize_reasoning_effort(Some("xhigh")), Some("xhigh"));
    }

    #[test]
    fn compose_openai_system_prompt_injects_persona_cleanly() {
        let without = compose_openai_system_prompt("项目摘要A", None);
        assert!(without.contains("项目摘要A"));
        assert!(!without.contains("---"));

        let with = compose_openai_system_prompt("", Some("【个人工作口径与表达约束（务必遵守）】\n- 少用黑话"));
        assert!(with.contains("LoomTree 项目助手"));
        assert!(with.contains("【个人工作口径与表达约束（务必遵守）】"));
        assert!(with.contains("少用黑话"));
    }

    #[test]
    fn openai_secret_save_has_and_clear_lifecycle() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("loomtree_secret_test_{nanos}"));
        let file = dir.join("openai_secret.json");

        assert!(load_openai_api_key(&file).is_none());
        save_openai_api_key(&file, "  sk-test-placeholder-12345  ").unwrap();
        assert_eq!(
            load_openai_api_key(&file).as_deref(),
            Some("sk-test-placeholder-12345")
        );
        clear_openai_api_key(&file).unwrap();
        assert!(load_openai_api_key(&file).is_none());
        assert!(!file.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
