use crate::{
    mcp_config::Config,
    mcp_http::{self, Parcel},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::{
    sync::{mpsc, oneshot, watch, Semaphore},
    task::JoinHandle,
};

type Sender = Arc<dyn Fn(Delivery) -> Result<(), String> + Send + Sync>;
/// Returns a guard for one request, or refuses it while a plugin update holds
/// the native services. The guard keeps an update from starting meanwhile.
type Admission = Arc<dyn Fn() -> Result<Box<dyn Send + Sync>, String> + Send + Sync>;
const MAX_PENDING: usize = 8;

#[derive(Serialize)]
pub struct Delivery {
    id: String,
    #[serde(flatten)]
    parcel: Parcel,
}
// This state must never own a Webview, AppHandle or Tauri Channel. A
// Channel's destructor evaluates JavaScript, including during native window
// teardown. A bounded mailbox contains only data and Tokio primitives.
struct Inbox {
    read: tokio::sync::Mutex<mpsc::Receiver<Delivery>>,
    closed: watch::Sender<bool>,
}
impl Inbox {
    async fn next(&self) -> Result<Option<Delivery>, String> {
        let mut closed = self.closed.subscribe();
        if *closed.borrow() {
            return Ok(None);
        }
        let mut read = self
            .read
            .try_lock()
            .map_err(|_| "已有 MCP 消息接收请求。")?;
        tokio::select! {
            biased;
            _ = closed.changed() => Ok(None),
            result = tokio::time::timeout(Duration::from_secs(15), read.recv()) => Ok(result.unwrap_or(None)),
        }
    }
}
struct Pending {
    claimed: bool,
    reply: oneshot::Sender<Result<Value, String>>,
}
struct Bridge {
    prefix: String,
    sequence: AtomicU64,
    pending: Mutex<HashMap<String, Pending>>,
    capacity: Semaphore,
    send: Sender,
    admission: Option<Admission>,
}
struct Ticket<'a> {
    bridge: &'a Bridge,
    id: String,
}
impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.bridge.pending.lock() {
            pending.remove(&self.id);
        }
    }
}

impl Bridge {
    fn new(send: Sender, admission: Option<Admission>) -> Result<Self, String> {
        let mut seed = [0u8; 16];
        getrandom::fill(&mut seed).map_err(|_| "无法生成 MCP 会话标识。")?;
        let prefix = seed.iter().map(|b| format!("{b:02x}")).collect();
        Ok(Self {
            prefix,
            sequence: AtomicU64::new(0),
            pending: Mutex::new(HashMap::new()),
            capacity: Semaphore::new(MAX_PENDING),
            send,
            admission,
        })
    }
    async fn dispatch(&self, parcel: Parcel) -> Result<Value, String> {
        let _permit = self
            .capacity
            .try_acquire()
            .map_err(|_| "MCP 正在处理其他请求。")?;
        let _admitted = self
            .admission
            .as_ref()
            .map(|admit| admit())
            .transpose()
            .map_err(|_| "插件正在更新，请稍后重试。")?;
        let id = format!(
            "mcp-{}-{}",
            self.prefix,
            self.sequence.fetch_add(1, Ordering::Relaxed)
        );
        let (reply, wait) = oneshot::channel();
        self.pending.lock().map_err(|_| unavailable())?.insert(
            id.clone(),
            Pending {
                claimed: false,
                reply,
            },
        );
        let _ticket = Ticket {
            bridge: self,
            id: id.clone(),
        };
        (self.send)(Delivery { id, parcel })?;
        tokio::time::timeout(Duration::from_secs(120), wait)
            .await
            .map_err(|_| "Studio MCP Core 响应超时。")?
            .map_err(|_| unavailable())?
    }
    fn claim(&self, id: &str) -> bool {
        let Ok(mut pending) = self.pending.lock() else {
            return false;
        };
        let Some(row) = pending.get_mut(id) else {
            return false;
        };
        if row.claimed {
            return false;
        }
        row.claimed = true;
        true
    }
    fn respond(&self, id: &str, value: Result<Value, String>) -> bool {
        let Ok(mut pending) = self.pending.lock() else {
            return false;
        };
        if !pending.get(id).is_some_and(|p| p.claimed) {
            return false;
        }
        let Some(row) = pending.remove(id) else {
            return false;
        };
        row.reply.send(value).is_ok()
    }
    fn cancel_pending(&self) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.clear();
        }
    }
}
struct Active {
    port: u16,
    token: Arc<str>,
    remote: Option<Arc<str>>,
    bridge: Arc<Bridge>,
    server: JoinHandle<()>,
}
impl Drop for Active {
    fn drop(&mut self) {
        self.server.abort();
        self.bridge.cancel_pending();
    }
}
#[derive(Default)]
struct Main {
    attach: Option<Sender>,
    inbox: Option<Arc<Inbox>>,
    active: Option<Active>,
    revision: u64,
}
#[derive(Default)]
pub struct McpHost {
    state: Mutex<Main>,
    serial: tokio::sync::Mutex<()>,
    admission: std::sync::OnceLock<Admission>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub running: bool,
    pub port: u16,
    url: String,
    local_url: String,
    lan_url: String,
    remote_url: Option<String>,
    token_header: &'static str,
    protocol_version: &'static str,
    has_token: bool,
    error: Option<String>,
}

fn unavailable() -> String {
    "Studio MCP Core 尚未就绪。".into()
}

impl McpHost {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
    pub(crate) fn hot_zero_counts(&self)->Result<(u32,u32),String>{
        let _serial=self.serial.try_lock().map_err(|_|"Native MCP transition not idle")?;
        let state=self.state.try_lock().map_err(|_|"Native MCP state not idle")?;
        if let Some(active)=state.active.as_ref(){
            let pending=active.bridge.pending.try_lock().map_err(|_|"Native MCP requests not idle")?;
            // Replacing the main document stops this listener and the new one
            // starts it again from the saved setting. Only a private remote
            // address, which is not saved, or a request in progress must wait.
            return Ok((active.remote.is_some() as u32,u32::try_from(pending.len()).map_err(|_|"Native MCP request count overflow")?));
        }
        Ok((0,0))
    }
    #[cfg(all(windows,feature="paired-peer"))]
    pub(crate) fn pairing_generation(&self)->Option<u64>{let s=self.state.lock().ok()?;s.attach.as_ref()?;s.inbox.as_ref()?;Some(s.revision)}
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        let _serial = self.serial.try_lock().map_err(|_|"MCP 正在启动或停止。".to_owned())?;
        let state = self.state.try_lock().map_err(|_|"MCP 正在处理请求。".to_owned())?;
        let _permit = state.active.as_ref().map(|a|a.bridge.capacity.try_acquire_many(MAX_PENDING as u32))
            .transpose().map_err(|_|"请先结束正在执行的 MCP 请求。".to_owned())?;
        f()
    }

    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
    pub(crate) fn admit_requests_with(&self, admission: Admission) {
        let _ = self.admission.set(admission);
    }

    pub fn attach(&self) -> Result<(), String> {
        let (write, read) = mpsc::channel(MAX_PENDING);
        let (closed, _) = watch::channel(false);
        let sender: Sender = Arc::new(move |request| {
            write
                .try_send(request)
                .map_err(|_| "Studio MCP 接收队列不可用。".into())
        });
        let mut state = self.state.lock().map_err(|_| unavailable())?;
        // A reload explicitly invalidates the listener before the next attach.
        if state.active.is_some() {
            return Err("无法替换运行中的 MCP 通道。".into());
        }
        state.revision = state.revision.wrapping_add(1);
        state.attach = Some(sender);
        if let Some(old) = state.inbox.replace(Arc::new(Inbox {
            read: tokio::sync::Mutex::new(read),
            closed,
        })) {
            old.closed.send_replace(true);
        }
        Ok(())
    }

    pub async fn next(&self) -> Result<Option<Delivery>, String> {
        let inbox = self
            .state
            .lock()
            .map_err(|_| unavailable())?
            .inbox
            .clone()
            .ok_or_else(unavailable)?;
        inbox.next().await
    }

    pub fn status(&self, path: &Path, error: Option<String>) -> Result<Status, String> {
        let state = self.state.lock().map_err(|_| unavailable())?;
        let active = state.active.as_ref().filter(|a| !a.server.is_finished());
        let port = active.map_or(mcp_http::PORT, |a| a.port);
        let url = active.map_or_else(String::new, |_| {
            format!("http://127.0.0.1:{port}{}", mcp_http::PATH)
        });
        Ok(Status {
            running: active.is_some(),
            port,
            url: url.clone(),
            local_url: url,
            lan_url: String::new(),
            remote_url: active
                .and_then(|a| a.remote.as_ref())
                .map(|host| format!("https://{host}{}", mcp_http::PATH)),
            token_header: mcp_http::TOKEN,
            protocol_version: mcp_http::VERSION,
            has_token: active.is_some() || path.is_file(),
            error,
        })
    }

    pub async fn restore(&self, path: &Path) -> Result<Status, String> {
        let _lock = self.serial.lock().await;
        match Config::load(path) {
            Ok(config) if config.enabled => {
                let error = self.launch(path, config, None).await.err();
                self.status(path, error)
            }
            Ok(_) => self.status(path, None),
            Err(error) => self.status(path, Some(error)),
        }
    }

    pub async fn start(
        &self,
        path: &Path,
        token: &str,
        remote_url: Option<&str>,
    ) -> Result<Status, String> {
        let _lock = self.serial.lock().await;
        let token = if token.is_empty() {
            Config::load(path)?.token
        } else {
            token.into()
        };
        if token.trim_matches(' ').is_empty() {
            return Err("首次启动请先填写访问 Token（任意非空字符），保存后可留空。".into());
        }
        let token = mcp_http::validate_token(&token)?.to_owned();
        let remote = remote_url
            .map(mcp_http::private_host)
            .transpose()?
            .map(Arc::<str>::from);
        if remote.is_some() && token.len() < 32 {
            return Err("跨电脑 MCP 需要至少 32 个字符的随机 Token。".into());
        }
        self.launch(
            path,
            Config {
                enabled: true,
                token,
            },
            remote,
        )
        .await?;
        self.status(path, None)
    }

    async fn launch(
        &self,
        path: &Path,
        config: Config,
        remote: Option<Arc<str>>,
    ) -> Result<(), String> {
        let (sender, revision) = {
            let mut state = self.state.lock().map_err(|_| unavailable())?;
            if let Some(active) = &state.active {
                if active.server.is_finished() {
                    state.active.take();
                } else if mcp_http::token_eq(&active.token, &config.token)
                    && active.remote == remote
                {
                    return Ok(());
                } else {
                    return Err("请先停止 MCP 服务，再更换 Token 或跨电脑模式。".into());
                }
            }
            (
                state.attach.clone().ok_or_else(unavailable)?,
                state.revision,
            )
        };
        #[cfg(feature = "top-ci")]
        let port = 0;
        #[cfg(not(feature = "top-ci"))]
        let port = mcp_http::PORT;
        let listener = mcp_http::bind(port, remote.is_some()).await?;
        let address = listener.local_addr().map_err(|_| unavailable())?;
        let bridge = Arc::new(Bridge::new(sender, self.admission.get().cloned())?);
        let mut state = self.state.lock().map_err(|_| unavailable())?;
        if state.revision != revision {
            return Err(unavailable());
        }
        config.save(path)?;
        let token: Arc<str> = config.token.into();
        let dispatch = bridge.clone();
        let server = tokio::spawn(mcp_http::serve(
            listener,
            address,
            token.clone(),
            remote.clone(),
            move |parcel| {
                let dispatch = dispatch.clone();
                async move { dispatch.dispatch(parcel).await }
            },
        ));
        state.active = Some(Active {
            port: address.port(),
            token,
            remote,
            bridge,
            server,
        });
        Ok(())
    }

    pub async fn stop(&self, path: &Path) -> Result<Status, String> {
        let _lock = self.serial.lock().await;
        let active = self.state.lock().map_err(|_| unavailable())?.active.take();
        if let Some(mut active) = active {
            active.server.abort();
            active.bridge.cancel_pending();
            let _ = (&mut active.server).await;
        }
        // Stop first even if the credential cannot be read or persisted.
        let mut config = Config::load(path)?;
        if config.enabled {
            config.enabled = false;
            config.save(path)?;
        }
        self.status(path, None)
    }

    pub fn invalidate(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.revision = state.revision.wrapping_add(1);
            state.attach = None;
            if let Some(inbox) = state.inbox.take() {
                inbox.closed.send_replace(true);
            }
            state.active.take();
        }
    }

    pub fn claim(&self, id: &str) -> bool {
        self.state
            .lock()
            .ok()
            .and_then(|state| state.active.as_ref().map(|a| a.bridge.claim(id)))
            .unwrap_or(false)
    }
    pub fn respond(&self, id: &str, reply: Result<Value, String>) -> bool {
        self.state
            .lock()
            .ok()
            .and_then(|state| state.active.as_ref().map(|a| a.bridge.respond(id, reply)))
            .unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn window_invalidation_wakes_pending_receiver_and_rebinds_cleanly() {
        let host = Arc::new(McpHost::default());
        host.attach().unwrap();
        let inbox = host.state.lock().unwrap().inbox.clone().unwrap();
        let read = inbox.clone();
        let task = tokio::spawn(async move { read.next().await });
        tokio::task::yield_now().await;
        host.invalidate();
        let reply = tokio::time::timeout(Duration::from_millis(200), task)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(reply.is_none());
        host.attach().unwrap();
        let new = host.state.lock().unwrap().inbox.clone().unwrap();
        assert!(!Arc::ptr_eq(&new, &inbox));
    }

    #[tokio::test]
    async fn channel_ticket_requires_single_claim_and_only_live_generation_can_reply() {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let sender: Sender = Arc::new(move |delivery| tx.send(delivery).map_err(|_| unavailable()));
        let first = Arc::new(Bridge::new(sender.clone(), None).unwrap());
        let second = Bridge::new(sender, None).unwrap();
        let bridge = first.clone();
        let task = tokio::spawn(async move { bridge.dispatch(Parcel::test_request()).await });
        let delivery = rx.recv().await.unwrap();
        assert!(!first.respond(&delivery.id, Ok(json!("premature"))));
        assert!(!second.claim(&delivery.id));
        assert!(first.claim(&delivery.id));
        assert!(!first.claim(&delivery.id));
        assert!(first.respond(&delivery.id, Ok(json!({"id":42}))));
        assert_eq!(task.await.unwrap().unwrap(), json!({"id":42}));
        assert!(!first.respond(&delivery.id, Ok(Value::Null)));
        let bridge = first.clone();
        let task = tokio::spawn(async move { bridge.dispatch(Parcel::test_request()).await });
        let delivery = rx.recv().await.unwrap();
        first.cancel_pending();
        assert!(task.await.unwrap().is_err());
        assert!(!first.claim(&delivery.id));
    }

    #[tokio::test]
    async fn request_is_refused_before_delivery_while_an_update_holds_native_services() {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let sender: Sender = Arc::new(move |delivery| tx.send(delivery).map_err(|_| unavailable()));
        let held = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let active = Arc::new(());
        let (gate, count) = (held.clone(), active.clone());
        let admission: Admission = Arc::new(move || {
            if gate.load(Ordering::Acquire) {
                return Err("held".into());
            }
            Ok(Box::new(count.clone()) as Box<dyn Send + Sync>)
        });
        let bridge = Arc::new(Bridge::new(sender, Some(admission)).unwrap());
        let refused = bridge.dispatch(Parcel::test_request()).await.unwrap_err();
        assert!(refused.contains("插件正在更新"));
        assert!(rx.try_recv().is_err());
        held.store(false, Ordering::Release);
        let runner = bridge.clone();
        let task = tokio::spawn(async move { runner.dispatch(Parcel::test_request()).await });
        let delivery = rx.recv().await.unwrap();
        // One guard lives for the whole request, so an update waits for it.
        assert_eq!(Arc::strong_count(&active), 3);
        assert!(bridge.claim(&delivery.id) && bridge.respond(&delivery.id, Ok(json!(1))));
        assert_eq!(task.await.unwrap().unwrap(), json!(1));
        assert_eq!(Arc::strong_count(&active), 2);
    }
}
