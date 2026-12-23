use crate::{agent_secret, agent_stream::Events};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{multipart, redirect, Client, RequestBuilder, Response, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

#[cfg(not(feature = "top-ci"))]
const OFFICIAL: &str = "https://api.openai.com/v1";
const OPENAI_CHAT: &str = "https://api.openai.com/v1/chat/completions";
const JSON_LIMIT: usize = 8 * 1024 * 1024;
const STREAM_LIMIT: usize = 4 * JSON_LIMIT;
const DOWNLOAD_LIMIT: usize = 16 * 1024 * 1024;
const FILE_LIMIT: usize = 49_999_999;
const LIVE_LIMIT: usize = 4;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub request_id: String,
    pub operation: String,
    pub preset: Option<String>,
    endpoint: Option<String>,
    body: Option<Value>,
    timeout_ms: Option<u64>,
    size: Option<usize>,
    offset: Option<usize>,
    base64: Option<String>,
    extension: Option<String>,
    response_id: Option<String>,
    container_id: Option<String>,
    file_id: Option<String>,
}

struct Upload {
    bytes: Vec<u8>,
    size: usize,
    touched: Instant,
}
#[derive(Default)]
struct State {
    running: HashMap<String, Option<oneshot::Sender<()>>>,
    uploads: HashMap<String, Upload>,
}
pub struct AgentTransport {
    client: Client,
    state: Mutex<State>,
    #[cfg(feature = "top-ci")]
    pub fixture: crate::agent_fixture::Fixture,
}

struct Running<'a> {
    state: &'a Mutex<State>,
    id: &'a str,
}
impl Drop for Running<'_> {
    fn drop(&mut self) {
        if let Ok(mut state) = self.state.lock() {
            state.running.remove(self.id);
        }
    }
}
fn unavailable() -> String {
    "AI 连接服务暂不可用。".into()
}
fn failed() -> String {
    "AI 连接未完成，请检查网络和设置。".into()
}
fn too_large() -> String {
    "云端响应超过本地大小限制。".into()
}
fn request_id(id: &str) -> bool {
    id.len() == 40
        && id.starts_with("pdf-")
        && id[4..].bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
}
fn reference(id: Option<&str>) -> Result<&str, String> {
    id.filter(|s| {
        !s.is_empty()
            && s.len() <= 180
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
    .ok_or_else(|| "云端资源标识无效。".into())
}

impl AgentTransport {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
    pub(crate) fn hot_zero_requests(&self)->Result<u32,String>{
        let state=self.state.try_lock().map_err(|_|"Native agent state not idle")?;
        u32::try_from(state.running.len().saturating_add(state.uploads.len())).map_err(|_|"Native agent request count overflow".into())
    }
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        let _state = self.state.try_lock().map_err(|_|"AI 任务正在运行。".to_owned())?;
        if !_state.running.is_empty() || !_state.uploads.is_empty() { return Err("请先结束 AI 任务。".into()); }
        f()
    }

    pub fn new() -> Result<Self, Box<dyn std::error::Error>> {
        Ok(Self {
            client: Client::builder()
                .redirect(redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .build()?,
            state: Mutex::new(State::default()),
            #[cfg(feature = "top-ci")]
            fixture: crate::agent_fixture::Fixture::start()?,
        })
    }

    pub fn cancel(&self, id: &str) -> bool {
        let Ok(mut state) = self.state.lock() else {
            return false;
        };
        let upload = state.uploads.remove(id).is_some();
        let sent = state
            .running
            .get_mut(id)
            .and_then(Option::take)
            .is_some_and(|signal| signal.send(()).is_ok());
        upload || sent
    }
    pub fn close_all(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.uploads.clear();
            for signal in state.running.values_mut().filter_map(Option::take) {
                let _ = signal.send(());
            }
        }
    }
    pub fn clean(&self) {
        if let Ok(mut state) = self.state.lock() {
            state
                .uploads
                .retain(|_, row| row.touched.elapsed() < Duration::from_secs(120));
        }
    }

    fn stage(&self, request: &Request) -> Result<Value, String> {
        let size = request
            .size
            .filter(|n| (1..=FILE_LIMIT).contains(n))
            .ok_or("上传大小无效。")?;
        let offset = request.offset.ok_or("上传偏移无效。")?;
        let base64 = request
            .base64
            .as_deref()
            .filter(|s| !s.is_empty() && s.len() <= 512 * 1024)
            .ok_or("上传分块无效。")?;
        let bytes = STANDARD.decode(base64).map_err(|_| "上传分块无效。")?;
        if bytes.is_empty() || offset.checked_add(bytes.len()).is_none_or(|end| end > size) {
            return Err("上传分块超出允许范围。".into());
        }
        let mut state = self.state.lock().map_err(|_| unavailable())?;
        state
            .uploads
            .retain(|_, row| row.touched.elapsed() < Duration::from_secs(120));
        if state.running.contains_key(&request.request_id) {
            return Err("请求已在执行。".into());
        }
        if !state.uploads.contains_key(&request.request_id) && offset == 0 {
            // One staged file at a time keeps the total pending allocation bounded.
            if !state.uploads.is_empty() {
                return Err("已有文件正在准备上传。".into());
            }
            let mut buffer = Vec::new();
            buffer
                .try_reserve_exact(size)
                .map_err(|_| "上传内存不足。")?;
            state.uploads.insert(
                request.request_id.clone(),
                Upload {
                    bytes: buffer,
                    size,
                    touched: Instant::now(),
                },
            );
        }
        let row = state
            .uploads
            .get_mut(&request.request_id)
            .filter(|row| row.size == size && row.bytes.len() == offset)
            .ok_or("上传偏移不匹配。")?;
        row.bytes.extend_from_slice(&bytes);
        row.touched = Instant::now();
        Ok(json!({"ok":true,"body":{"offset":row.bytes.len()}}))
    }

    pub async fn request(
        &self,
        root: &Path,
        request: Request,
        mut emit: impl FnMut(Value) -> Result<(), String>,
    ) -> Result<Value, String> {
        if !request_id(&request.request_id) {
            return Err("AI 请求标识无效。".into());
        }
        if request.operation == "stage" {
            return self.stage(&request);
        }
        let (rx, _guard) = {
            let mut state = self.state.lock().map_err(|_| unavailable())?;
            if state.running.len() >= LIVE_LIMIT || state.running.contains_key(&request.request_id)
            {
                return Err("AI 请求已在执行或达到并发上限。".into());
            }
            let (tx, rx) = oneshot::channel();
            state.running.insert(request.request_id.clone(), Some(tx));
            (
                rx,
                Running {
                    state: &self.state,
                    id: &request.request_id,
                },
            )
        };
        let timeout =
            Duration::from_millis(request.timeout_ms.unwrap_or(120_000).clamp(1000, 120_000));
        tokio::select! {
            biased;
            _ = rx => Err("AI 请求已取消。".into()),
            result = tokio::time::timeout(timeout, self.send(root, &request, &mut emit)) => {
                result.unwrap_or_else(|_| Err("AI 请求超时。".into()))
            }
        }
    }

    async fn send(
        &self,
        root: &Path,
        row: &Request,
        emit: &mut impl FnMut(Value) -> Result<(), String>,
    ) -> Result<Value, String> {
        let generic = row.operation == "chat" || row.operation == "document";
        let request = if generic {
            let preset = row.preset.as_deref().ok_or("未指定 AI 服务。")?;
            let url = agent_secret::endpoint(row.endpoint.as_deref().unwrap_or(""))?;
            #[cfg(feature = "top-ci")]
            if url.origin() != Url::parse(&self.fixture.base).unwrap().origin() {
                return Err("Native AI test only accepts the local fixture.".into());
            }
            if row.operation == "document"
                && url.scheme() == "http"
                && !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
            {
                return Err("文档只能发送到 HTTPS 或本机接口。".into());
            }
            let secret = credential(root, preset, &url)?;
            json_post(
                &self.client,
                url,
                row.body.as_ref(),
                &secret,
                preset == "anthropic",
            )?
        } else {
            let secret = credential(root, "openai", &Url::parse(OPENAI_CHAT).unwrap())?;
            #[cfg(feature = "top-ci")]
            let official = self.fixture.base.as_str();
            #[cfg(not(feature = "top-ci"))]
            let official = OFFICIAL;
            let url = |path: &str| format!("{official}{path}");
            match row.operation.as_str() {
                "respond" => json_post(
                    &self.client,
                    Url::parse(&url("/responses")).unwrap(),
                    row.body.as_ref(),
                    &secret,
                    false,
                )?,
                "retrieve" => self
                    .client
                    .get(url(&format!(
                        "/responses/{}?include%5B%5D=code_interpreter_call.outputs",
                        reference(row.response_id.as_deref())?
                    )))
                    .bearer_auth(&secret),
                "cancel" => self
                    .client
                    .post(url(&format!(
                        "/responses/{}/cancel",
                        reference(row.response_id.as_deref())?
                    )))
                    .bearer_auth(&secret),
                "download" => self
                    .client
                    .get(url(&format!(
                        "/containers/{}/files/{}/content",
                        reference(row.container_id.as_deref())?,
                        reference(row.file_id.as_deref())?
                    )))
                    .bearer_auth(&secret),
                "upload" => {
                    let part = self.upload_part(row)?;
                    let form = multipart::Form::new()
                        .text("purpose", "user_data")
                        .text("expires_after[anchor]", "created_at")
                        .text("expires_after[seconds]", "3600")
                        .part("file", part);
                    self.client
                        .post(url("/files"))
                        .bearer_auth(&secret)
                        .multipart(form)
                }
                _ => return Err("未知的 AI 接口操作。".into()),
            }
        };

        let response = request.send().await.map_err(|_| failed())?;
        let ok = response.status().is_success();
        let status = response.status().as_u16();
        let status_text = response.status().canonical_reason().unwrap_or("");
        if !ok && !generic {
            return Ok(json!({"ok":false,"status":status}));
        }
        let stream = row.operation == "respond"
            && row.body.as_ref().is_some_and(|body| body["stream"] == true);
        let body = read_response(response, row.operation.as_str(), stream, |mut event| {
            event["requestId"] = json!(row.request_id);
            emit(event)
        })
        .await?;
        Ok(json!({"ok":ok,"status":status,"statusText":status_text,"body":body}))
    }

    fn upload_part(&self, row: &Request) -> Result<multipart::Part, String> {
        let ext = row.extension.as_deref().unwrap_or("");
        let mime = match ext {
            "pdf" => "application/pdf",
            "png" => "image/png",
            "jpg" => "image/jpeg",
            "webp" => "image/webp",
            "csv" => "text/csv",
            "txt" => "text/plain",
            _ => return Err("上传格式不受支持。".into()),
        };
        let upload = self
            .state
            .lock()
            .map_err(|_| unavailable())?
            .uploads
            .remove(&row.request_id)
            .filter(|r| r.bytes.len() == r.size && r.touched.elapsed() < Duration::from_secs(120))
            .ok_or("上传准备未完成或已过期。")?;
        multipart::Part::bytes(upload.bytes)
            .file_name(format!("document.{ext}"))
            .mime_str(mime)
            .map_err(|_| failed())
    }
}

fn credential(root: &Path, preset: &str, url: &Url) -> Result<String, String> {
    let row = agent_secret::load(root, preset)?.ok_or("请先保存 AI API Key。")?;
    if row.endpoint != url.as_str() {
        return Err("AI 地址已更改，请为新地址重新保存 API Key。".into());
    }
    Ok(row.key)
}

fn json_post(
    client: &Client,
    url: Url,
    body: Option<&Value>,
    key: &str,
    anthropic: bool,
) -> Result<RequestBuilder, String> {
    let bytes = serde_json::to_vec(body.ok_or("AI 请求内容为空。")?).map_err(|_| failed())?;
    if bytes.len() > STREAM_LIMIT {
        return Err("AI 请求超过本地大小限制。".into());
    }
    let request = client
        .post(url)
        .header("content-type", "application/json")
        .body(bytes);
    if anthropic {
        let mut value = reqwest::header::HeaderValue::from_str(key).map_err(|_| failed())?;
        value.set_sensitive(true);
        Ok(request
            .header("x-api-key", value)
            .header("anthropic-version", "2023-06-01"))
    } else {
        Ok(request.bearer_auth(key))
    }
}

async fn read_response(
    mut response: Response,
    operation: &str,
    stream: bool,
    mut emit: impl FnMut(Value) -> Result<(), String>,
) -> Result<Value, String> {
    let limit = if stream {
        STREAM_LIMIT
    } else if operation == "download" {
        DOWNLOAD_LIMIT
    } else {
        JSON_LIMIT
    };
    if response
        .content_length()
        .is_some_and(|len| len > limit as u64)
    {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    let mut events = Events::default();
    let mut total = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| failed())? {
        total += chunk.len();
        if total > limit {
            return Err(too_large());
        }
        if stream {
            events.feed(&chunk, &mut emit)?;
        } else {
            bytes.extend_from_slice(&chunk);
        }
    }
    if stream {
        return events.finish(&mut emit);
    }
    if operation == "download" {
        return Ok(json!({"base64":STANDARD.encode(&bytes),"size":bytes.len()}));
    }
    if bytes.is_empty() && matches!(operation, "chat" | "document") {
        return Ok(Value::Null);
    }
    match serde_json::from_slice(&bytes) {
        Ok(value) => Ok(value),
        Err(_) if matches!(operation, "chat" | "document") => {
            Ok(json!({"text":String::from_utf8_lossy(&bytes)}))
        }
        Err(_) => Err("云端返回了无法解析的结果。".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_fixture::Fixture;

    #[tokio::test]
    async fn real_loopback_http_keeps_utf8_chunks_and_rejects_redirect() {
        let fixture = Fixture::start().unwrap();
        let transport = AgentTransport::new().unwrap();
        let post = |path: &str| {
            json_post(
                &transport.client,
                Url::parse(&format!("{}{path}", fixture.base)).unwrap(),
                Some(&json!({"model":"test"})),
                "fixture-only-key",
                false,
            )
            .unwrap()
        };
        let reply = post("/chat/completions").send().await.unwrap();
        assert_eq!(reply.status().as_u16(), 200);
        let main = read_response(reply, "chat", false, |_| Ok(()))
            .await
            .unwrap();
        assert_eq!(main["choices"][0]["message"]["content"], "OK");
        assert_eq!(
            post("/redirect").send().await.unwrap().status().as_u16(),
            307
        );
        let response = post("/responses").send().await.unwrap();
        let mut chunks = vec![];
        let result = read_response(response, "respond", true, |event| {
            chunks.push(event["delta"].as_str().unwrap().to_owned());
            Ok(())
        })
        .await
        .unwrap();
        assert_eq!(chunks, ["中文"]);
        assert_eq!(result["id"], "resp_fixture");
    }

    #[test]
    fn invalid_chunk_and_cancellation_do_not_allow_partial_upload() {
        let transport = AgentTransport::new().unwrap();
        let id = "pdf-00000000-0000-0000-0000-000000000000";
        let stage = |offset: usize| {
            serde_json::from_value(json!({
                "operation":"stage","requestId":id,"size":4,"offset":offset,"base64":"YWI="
            }))
            .unwrap()
        };
        assert_eq!(transport.stage(&stage(0)).unwrap()["body"]["offset"], 2);
        assert!(transport.stage(&stage(1)).is_err());
        assert!(transport.cancel(id));
        assert!(transport.stage(&stage(2)).is_err());
        assert!(!transport.cancel(id));
    }
}
