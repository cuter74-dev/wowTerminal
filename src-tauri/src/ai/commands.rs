//! AI 관련 Tauri command.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;

use crate::ai::adapters::OpenAiCompatibleBackend;
use crate::ai::config::{BackendConfig, OpenAiCompatibleConfig};
use crate::ai::registry::AiRegistry;
use crate::ai::store::{config_id, config_secret_id, BackendsStore};
use crate::ai::types::{ChatRequest, ChatResponse};
use crate::secrets::{KeyringStore, SecretStore};

const KEYRING_SERVICE: &str = "wowterminal-ai";

/// 앱 상태 — backends.toml store + secret store. Registry는 별도 manage.
pub struct AiState {
    pub backends: BackendsStore,
    pub secrets: Arc<dyn SecretStore>,
}

pub fn build_state(backends_path: std::path::PathBuf) -> AiState {
    AiState {
        backends: BackendsStore::new(backends_path),
        secrets: Arc::new(KeyringStore::new(KEYRING_SERVICE)),
    }
}

/// 등록된 백엔드 ID만 반환 (간단 호환용).
#[tauri::command]
pub async fn ai_list_backends(registry: State<'_, AiRegistry>) -> Result<Vec<String>, String> {
    Ok(registry.list_ids().await)
}

#[tauri::command]
pub async fn ai_complete(
    backend_id: String,
    request: ChatRequest,
    registry: State<'_, AiRegistry>,
) -> Result<ChatResponse, String> {
    registry
        .complete(&backend_id, request)
        .await
        .map_err(|e| e.to_string())
}

/// 스트리밍 응답 이벤트 — 프론트는 Channel로 받는다.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum StreamEvent {
    Delta {
        delta: String,
    },
    Done {
        content: String,
        /// 회사 API가 알려 준 토큰 수(#201). 모르는 서버면 None.
        usage: Option<StreamUsage>,
    },
    Error {
        message: String,
    },
}

/// 응답 하나에 쓴 토큰 수 — 사용량 창(#200)이 오늘·이번 달 합계를 낸다.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamUsage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
}

#[tauri::command]
pub async fn ai_complete_stream(
    backend_id: String,
    request: ChatRequest,
    on_event: Channel<StreamEvent>,
    registry: State<'_, AiRegistry>,
) -> Result<(), String> {
    let sink = on_event.clone();
    let on_delta: crate::ai::DeltaSink = Box::new(move |delta| {
        let _ = sink.send(StreamEvent::Delta { delta });
    });
    match registry
        .complete_stream(&backend_id, request, on_delta)
        .await
    {
        Ok(resp) => {
            let _ = on_event.send(StreamEvent::Done {
                content: resp.content,
                usage: resp.usage.map(|u| StreamUsage {
                    prompt_tokens: u.prompt_tokens,
                    completion_tokens: u.completion_tokens,
                }),
            });
        }
        Err(e) => {
            let _ = on_event.send(StreamEvent::Error {
                message: e.to_string(),
            });
        }
    }
    Ok(())
}

/// UI에 노출되는 백엔드 정보. api_key 자체는 절대 반환 안 함.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendInfo {
    pub id: String,
    pub display_name: String,
    pub api_base: String,
    pub default_model: String,
    /// 추론 모델용 사고력 강도(low/medium/high) 또는 미설정 시 None (#123).
    pub reasoning_effort: Option<String>,
    /// API 키가 keyring에 저장되어 있으면 true.
    pub has_api_key: bool,
}

#[tauri::command]
pub async fn ai_list_backend_configs(
    state: State<'_, AiState>,
) -> Result<Vec<BackendInfo>, String> {
    let list = state.backends.list().map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(list.len());
    for c in list {
        match c {
            BackendConfig::OpenAiCompatible(o) => {
                let has = o
                    .api_key_secret_id
                    .as_deref()
                    .map(|sid| state.secrets.load(sid).is_ok())
                    .unwrap_or(false);
                out.push(BackendInfo {
                    id: o.id,
                    display_name: o.display_name,
                    api_base: o.api_base,
                    default_model: o.default_model,
                    reasoning_effort: o.reasoning_effort,
                    has_api_key: has,
                });
            }
        }
    }
    Ok(out)
}

#[derive(Deserialize)]
struct ModelsResp {
    data: Vec<ModelEntry>,
}
#[derive(Deserialize)]
struct ModelEntry {
    id: String,
}

/// OpenAI 호환 `/models` 엔드포인트로 사용 가능한 모델 목록을 가져온다.
/// Ollama(`http://localhost:11434/v1`)의 로컬 모델, 회사 API(#201)의 모델 목록.
/// `api_key`가 비어 있고 `backend_id`가 오면(저장된 백엔드 고치기) 저장된 키를 쓴다 — 키는
/// 이 요청 한 번에만 쓰고 프론트로 돌려보내지 않는다.
#[tauri::command]
pub async fn ai_list_models(
    api_base: String,
    api_key: Option<String>,
    backend_id: Option<String>,
    state: State<'_, AiState>,
) -> Result<Vec<String>, String> {
    let typed = api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let key = match (typed, backend_id) {
        (Some(k), _) => Some(k),
        (None, Some(id)) => stored_key(&state, &id),
        (None, None) => None,
    };
    list_models(&api_base, key.as_deref()).await
}

/// 저장된 백엔드의 API 키(없거나 못 읽으면 None).
fn stored_key(state: &AiState, id: &str) -> Option<String> {
    let cfg = state
        .backends
        .list()
        .ok()?
        .into_iter()
        .find(|b| config_id(b) == id)?;
    let sid = config_secret_id(&cfg)?;
    let bytes = state.secrets.load(sid).ok()?;
    std::str::from_utf8(bytes.as_slice())
        .ok()
        .map(str::to_string)
}

/// Anthropic 주소인지 — 모델 목록은 OpenAI 호환 층이 아니라 원래 API라 키를 `x-api-key`로 보낸다.
fn is_anthropic(api_base: &str) -> bool {
    api_base
        .trim()
        .split("://")
        .nth(1)
        .unwrap_or("")
        .split(['/', ':'])
        .next()
        .is_some_and(|h| h.eq_ignore_ascii_case("api.anthropic.com"))
}

pub async fn list_models(api_base: &str, api_key: Option<&str>) -> Result<Vec<String>, String> {
    fetch_models(api_base, api_key, is_anthropic(api_base)).await
}

async fn fetch_models(
    api_base: &str,
    api_key: Option<&str>,
    anthropic: bool,
) -> Result<Vec<String>, String> {
    let base = api_base.trim().trim_end_matches('/');
    let url = if base.ends_with("/models") {
        base.to_string()
    } else {
        format!("{base}/models")
    };
    let client = reqwest::Client::new();
    let mut req = client.get(&url);
    if let Some(k) = api_key.map(str::trim).filter(|s| !s.is_empty()) {
        req = if anthropic {
            req.header("x-api-key", k)
                .header("anthropic-version", "2023-06-01")
        } else {
            req.bearer_auth(k)
        };
    }
    if anthropic {
        // 기본 20개라 한 번에 넉넉히 받는다.
        req = req.query(&[("limit", "1000")]);
    }
    let resp = req.send().await.map_err(|e| format!("요청 실패: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let parsed: ModelsResp = resp.json().await.map_err(|e| format!("파싱 실패: {e}"))?;
    // Gemini는 id가 "models/gemini-…"로 온다 — 채팅 요청엔 앞부분 없이 쓰므로 뗀다.
    let mut models: Vec<String> = parsed
        .data
        .into_iter()
        .map(|m| m.id.strip_prefix("models/").unwrap_or(&m.id).to_string())
        .collect();
    models.sort();
    models.dedup();
    Ok(models)
}

/// 프론트가 보내는 백엔드 저장 payload. apiKey가 비어있지 않으면 keyring에 저장한다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBackendArgs {
    pub id: String,
    pub display_name: String,
    pub api_base: String,
    pub default_model: String,
    /// 추론 모델용 사고력 강도(low/medium/high). 빈 값/None이면 미설정(#123).
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    /// 평문. 받자마자 keyring에 저장하고 메모리에서는 잊는다.
    /// None / 빈 문자열이면 keyring을 건드리지 않음 (기존 키 유지).
    pub api_key: Option<String>,
}

#[tauri::command]
pub async fn ai_save_backend(
    args: SaveBackendArgs,
    state: State<'_, AiState>,
    registry: State<'_, AiRegistry>,
) -> Result<(), String> {
    // api_key가 들어왔으면 keyring에 저장. secret_id = backend id 그대로.
    let trimmed = args.api_key.as_deref().map(|s| s.trim()).unwrap_or("");
    let has_new_key = !trimmed.is_empty();
    if has_new_key {
        state
            .secrets
            .save(&args.id, trimmed.as_bytes())
            .map_err(|e| e.to_string())?;
    }

    // 기존 config을 찾아 secret_id 결정. 새로 들어왔으면 args.id, 아니면 기존 유지.
    let existing = state
        .backends
        .list()
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|b| config_id(b) == args.id);
    let secret_id = if has_new_key {
        Some(args.id.clone())
    } else {
        existing
            .as_ref()
            .and_then(|c| config_secret_id(c).map(|s| s.to_string()))
    };

    let config = BackendConfig::OpenAiCompatible(OpenAiCompatibleConfig {
        id: args.id.clone(),
        display_name: args.display_name,
        api_base: args.api_base,
        api_key_secret_id: secret_id.clone(),
        default_model: args.default_model,
        reasoning_effort: args.reasoning_effort,
    });
    state
        .backends
        .upsert(config.clone())
        .map_err(|e| e.to_string())?;

    // registry에도 즉시 반영.
    register_backend(&registry, &config, state.secrets.as_ref()).await?;
    Ok(())
}

#[tauri::command]
pub async fn ai_delete_backend(
    id: String,
    state: State<'_, AiState>,
    registry: State<'_, AiRegistry>,
) -> Result<(), String> {
    let removed = state.backends.delete(&id).map_err(|e| e.to_string())?;
    if let Some(cfg) = removed {
        if let Some(sid) = config_secret_id(&cfg) {
            // 키는 best-effort 삭제. NotFound는 무시.
            let _ = state.secrets.delete(sid);
        }
    }
    registry.unregister(&id).await;
    Ok(())
}

/// 앱 시작 시 backends.toml의 모든 백엔드를 registry에 등록.
pub async fn bootstrap_registry(state: &AiState, registry: &AiRegistry) {
    let list = match state.backends.list() {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[ai] failed to load backends.toml: {e}");
            return;
        }
    };
    for c in list {
        if let Err(e) = register_backend(registry, &c, state.secrets.as_ref()).await {
            eprintln!("[ai] register {} failed: {e}", config_id(&c));
        }
    }
}

async fn register_backend(
    registry: &AiRegistry,
    cfg: &BackendConfig,
    secrets: &dyn SecretStore,
) -> Result<(), String> {
    match cfg {
        BackendConfig::OpenAiCompatible(o) => {
            let api_key = if let Some(sid) = o.api_key_secret_id.as_deref() {
                match secrets.load(sid) {
                    Ok(bytes) => Some(
                        std::str::from_utf8(bytes.as_slice())
                            .map_err(|_| "api key not utf-8".to_string())?
                            .to_string(),
                    ),
                    Err(_) => None,
                }
            } else {
                None
            };
            let backend = Arc::new(
                OpenAiCompatibleBackend::new(&o.id, &o.api_base, api_key)
                    .with_reasoning_effort(o.reasoning_effort.clone()),
            );
            registry.register(backend).await;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wiremock::matchers::{header, method, path, query_param};
    use wiremock::{Mock, MockServer, Request, ResponseTemplate};

    #[test]
    fn anthropic_host_detection() {
        assert!(is_anthropic("https://api.anthropic.com/v1"));
        assert!(is_anthropic(" https://API.anthropic.com/v1/ "));
        assert!(!is_anthropic("https://api.openai.com/v1"));
        assert!(!is_anthropic("https://api.anthropic.com.example/v1"));
    }

    #[tokio::test]
    async fn anthropic_models_use_x_api_key() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/v1/models"))
            .and(header("x-api-key", "k-test"))
            .and(header("anthropic-version", "2023-06-01"))
            .and(query_param("limit", "1000"))
            .and(|r: &Request| !r.headers.contains_key("authorization"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "data": [
                    {"type": "model", "id": "claude-sonnet-5-5", "display_name": "Claude Sonnet 5.5"},
                    {"type": "model", "id": "claude-haiku-5-5", "display_name": "Claude Haiku 5.5"}
                ],
                "has_more": false
            })))
            .expect(1)
            .mount(&server)
            .await;
        let got = fetch_models(&format!("{}/v1", server.uri()), Some("k-test"), true)
            .await
            .expect("ok");
        assert_eq!(got, vec!["claude-haiku-5-5", "claude-sonnet-5-5"]);
    }

    #[tokio::test]
    async fn gemini_model_ids_lose_prefix() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/v1beta/openai/models"))
            .and(header("authorization", "Bearer g-test"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "object": "list",
                "data": [
                    {"id": "models/gemini-3.8-flash", "object": "model"},
                    {"id": "models/gemini-4-neon", "object": "model"}
                ]
            })))
            .expect(1)
            .mount(&server)
            .await;
        let got = fetch_models(
            &format!("{}/v1beta/openai/", server.uri()),
            Some("g-test"),
            false,
        )
        .await
        .expect("ok");
        assert_eq!(got, vec!["gemini-3.8-flash", "gemini-4-neon"]);
    }
}
