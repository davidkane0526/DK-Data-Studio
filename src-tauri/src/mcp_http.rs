// The native boundary only transports MCP. Tool discovery, authorization and
// execution stay in the existing Studio Kernel.
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    http::HeaderMap,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    convert::Infallible,
    future::Future,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{net::TcpListener, sync::Semaphore, task::JoinSet};

pub const PORT: u16 = 8766;
// 8767 belongs to paired devices.
const FALLBACK_PORTS: std::ops::RangeInclusive<u16> = 8768..=8775;
pub const PATH: &str = "/mcp";
pub const TOKEN: &str = "x-dkds-token";
pub const VERSION: &str = "2025-06-18";
pub const MAX_BYTES: usize = 16 * 1024 * 1024;
const PROTOCOL: &str = "mcp-protocol-version";
const MAX_CONNECTIONS: usize = 16;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Parcel {
    body: String,
    protocol_version: String,
}

#[cfg(feature="paired-status-mcp-candidate")]
impl Parcel {
    pub(crate) fn scoped_status_request(&self)->(&str,&str){(&self.body,&self.protocol_version)}
}

#[cfg(test)]
impl Parcel {
    pub(crate) fn paired_fixture_request(&self) -> (&str, &str) {
        (&self.body, &self.protocol_version)
    }

    pub(crate) fn test_request() -> Self {
        Self {
            body: r#"{"jsonrpc":"2.0","method":"ping","id":42}"#.into(),
            protocol_version: VERSION.into(),
        }
    }
}

async fn listen(port: u16) -> std::io::Result<TcpListener> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await
}

/// Another Studio edition may already serve the usual port. A local-only
/// service then takes the next free one and reports it. A private remote
/// address is forwarded to the usual port, so `fixed` never moves it.
pub async fn bind(port: u16, fixed: bool) -> Result<TcpListener, String> {
    let error = match listen(port).await {
        Ok(listener) => return Ok(listener),
        Err(error) => error,
    };
    if !fixed && port != 0 {
        for next in FALLBACK_PORTS {
            if let Ok(listener) = listen(next).await {
                return Ok(listener);
            }
        }
    }
    Err(match error.kind() {
        std::io::ErrorKind::AddrInUse => {
            format!("MCP 端口 {port} 已被占用，请关闭另一个正在运行 MCP 的 Studio 后重试。")
        }
        std::io::ErrorKind::PermissionDenied => {
            format!("Windows 不允许使用 MCP 端口 {port}，它可能被系统保留或被其他程序独占。")
        }
        _ => format!("无法启动本机 MCP 服务：{error}"),
    })
}

pub async fn serve<F, Fut>(
    listener: TcpListener,
    address: SocketAddr,
    token: Arc<str>,
    remote: Option<Arc<str>>,
    dispatch: F,
) where
    F: Fn(Parcel) -> Fut + Send + Sync + Clone + 'static,
    Fut: Future<Output = Result<Value, String>> + Send + 'static,
{
    serve_until(listener,address,token,remote,dispatch,std::future::pending::<()>()).await
}

/// Explicitly scoped owner shutdown. Existing serve keeps its old lifetime.
pub(crate) async fn serve_until<F, Fut, Stop>(
    listener: TcpListener,
    address: SocketAddr,
    token: Arc<str>,
    remote: Option<Arc<str>>,
    dispatch: F,
    stop: Stop,
) where
    F: Fn(Parcel) -> Fut + Send + Sync + Clone + 'static,
    Fut: Future<Output = Result<Value, String>> + Send + 'static,
    Stop: Future<Output=()> + Send,
{
    tokio::pin!(stop);
    let mut tasks = JoinSet::new();
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        tokio::select! {
            biased;
            _ = &mut stop => break,
            _ = tasks.join_next(), if !tasks.is_empty() => {},
            result = listener.accept() => {
                let Ok((socket, peer)) = result else {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                };
                if !peer.ip().is_loopback() { continue; }
                let Ok(slot) = slots.clone().try_acquire_owned() else { continue; };
                let token = token.clone();
                let dispatch = dispatch.clone();
                let remote = remote.clone();
                tasks.spawn(async move {
                    let _slot = slot;
                    let service = service_fn(move |request|{
                        route(request, address.port(), token.clone(), remote.clone(), dispatch.clone())
                    });
                    // Single request per connection. With the bounded header and body
                    // timeouts a slow loopback client cannot indefinitely hold idle slots.
                    let _ = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new())
                        .header_read_timeout(Duration::from_secs(5)).keep_alive(false)
                        .max_buf_size(32 * 1024)
                        .serve_connection(TokioIo::new(socket), service).await;
                });
            }
        }
    }
    drop(listener);
    tasks.abort_all();
    while tasks.join_next().await.is_some() {}
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    if values.next().is_some() {
        return None;
    }
    Some(value)
}

fn owned_authority(value: &str, port: u16) -> bool {
    value == format!("127.0.0.1:{port}") || value.eq_ignore_ascii_case(&format!("localhost:{port}"))
}

fn origin_valid(headers: &HeaderMap, port: u16) -> bool {
    !headers.contains_key(hyper::header::ORIGIN)
        || header(headers, "origin")
            .and_then(|origin| origin.strip_prefix("http://"))
            .is_some_and(|value| owned_authority(value, port))
}

// The caller enables one explicit Tailscale Serve HTTPS endpoint per session.
pub fn private_host(value: &str) -> Result<String, String> {
    let value = value.trim();
    let bad = || {
        "请输入 Tailscale Serve 的 HTTPS 地址，例如 https://computer.network.ts.net/mcp。"
            .to_owned()
    };
    let rest = value.strip_prefix("https://").ok_or_else(bad)?;
    let host = rest
        .strip_suffix(PATH)
        .or_else(|| rest.strip_suffix('/'))
        .unwrap_or(rest);
    let host = host.to_ascii_lowercase();
    let labels: Vec<_> = host.split('.').collect();
    if host.len() > 253
        || labels.len() != 4
        || labels[2..] != ["ts", "net"]
        || labels.iter().any(|part| {
            part.is_empty()
                || part.len() > 63
                || part.starts_with('-')
                || part.ends_with('-')
                || !part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
    {
        return Err(bad());
    }
    Ok(host)
}

fn private_authority(value: &str, host: &str) -> bool {
    value
        .strip_suffix(":443")
        .unwrap_or(value)
        .eq_ignore_ascii_case(host)
}

fn tailnet_peer(value: &str) -> bool {
    match value.parse::<IpAddr>() {
        // 100.64.0.0/10 and fd7a:115c:a1e0::/48 are Tailscale's node ranges.
        Ok(IpAddr::V4(ip)) => {
            let p = ip.octets();
            p[0] == 100 && (64..128).contains(&p[1])
        }
        Ok(IpAddr::V6(ip)) => ip.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
        Err(_) => false,
    }
}

fn request_authority(parts: &hyper::http::request::Parts, port: u16, remote: Option<&str>) -> bool {
    let h = &parts.headers;
    let Some(host) = header(h, "host") else {
        return false;
    };
    // A proxy marker on the local route is never valid. In particular a
    // loopback proxy may not turn on remote access when the UI is local-only.
    let forwarded = h.keys().any(|key| {
        let name = key.as_str().replace('_', "-");
        name.starts_with("x-forwarded-") || name.starts_with("tailscale-") || name == "forwarded"
    });
    let uri_authority = parts.uri.authority().map(|a| a.as_str());
    if !forwarded {
        return owned_authority(host, port)
            && origin_valid(h, port)
            && uri_authority.is_none_or(|value| owned_authority(value, port));
    }
    let Some(remote) = remote else {
        return false;
    };
    (owned_authority(host, port) || private_authority(host, remote))
        && uri_authority.is_none_or(|value| private_authority(value, remote) || owned_authority(value, port))
        && header(h, "x-forwarded-host").is_some_and(|value| private_authority(value, remote))
        && header(h, "x-forwarded-proto") == Some("https")
        && header(h, "x-forwarded-for").is_some_and(tailnet_peer)
        // Serve removes client-supplied identity headers. Require a Tailnet
        // identity and explicitly deny Funnel. Accept neither browser origins
        // nor inferred identity for anonymous/tagged clients.
        && header(h, "tailscale-user-login").is_some_and(|v| !v.trim().is_empty())
        && !h.contains_key("origin")
        && !h.keys().any(|name| name.as_str().replace('_', "-") == "tailscale-funnel-request")
}

pub fn validate_token(value: &str) -> Result<&str, String> {
    let value = value.trim_matches(' ');
    if value.is_empty() || value.len() > 256 || !value.bytes().all(|b| (b' '..=b'~').contains(&b)) {
        return Err("MCP Token 须为 1–256 个可打印 ASCII 字符，不含换行。".into());
    }
    Ok(value)
}

pub fn token_eq(expected: &str, actual: &str) -> bool {
    if expected.len() > 256 || actual.len() > 256 {
        return false;
    }
    let padded = |value: &str| {
        let mut output = [0u8; 258];
        output[..value.len()].copy_from_slice(value.as_bytes());
        output[256..].copy_from_slice(&(value.len() as u16).to_le_bytes());
        output
    };
    bool::from(padded(expected).ct_eq(&padded(actual)))
}

fn output(status: StatusCode, value: Option<Value>) -> Response<Full<Bytes>> {
    let mut response = Response::builder()
        .status(status)
        .header("cache-control", "no-store");
    if status == StatusCode::METHOD_NOT_ALLOWED {
        response = response.header("allow", "POST");
    }
    if value.is_some() {
        response = response.header("content-type", "application/json; charset=utf-8");
    }
    response
        .body(Full::new(
            value.map_or_else(Bytes::new, |v| Bytes::from(v.to_string())),
        ))
        .expect("MCP static response")
}

fn error(status: StatusCode, code: i32, message: &str) -> Response<Full<Bytes>> {
    output(
        status,
        Some(json!({"jsonrpc":"2.0","id":null,"error":{"code":code,"message":message}})),
    )
}

async fn route<F, Fut>(
    request: Request<Incoming>,
    port: u16,
    token: Arc<str>,
    remote: Option<Arc<str>>,
    dispatch: F,
) -> Result<Response<Full<Bytes>>, Infallible>
where
    F: Fn(Parcel) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let (parts, body) = request.into_parts();
    let res = if !request_authority(&parts, port, remote.as_deref()) {
        error(
            StatusCode::FORBIDDEN,
            -32001,
            "Host or Origin is not an enabled MCP endpoint",
        )
    } else if parts.uri.path() != PATH {
        error(StatusCode::NOT_FOUND, -32601, "MCP endpoint not found")
    } else if parts.method != Method::POST {
        error(
            StatusCode::METHOD_NOT_ALLOWED,
            -32600,
            "MCP Streamable HTTP endpoint requires POST",
        )
    } else if !header(&parts.headers, TOKEN).is_some_and(|value| token_eq(&token, value)) {
        error(StatusCode::UNAUTHORIZED, -32001, "Unauthorized")
    } else {
        let protocol = header(&parts.headers, PROTOCOL).unwrap_or_default();
        if (parts.headers.contains_key(PROTOCOL) && protocol.is_empty())
            || !matches!(protocol, "" | VERSION | "2025-11-25")
        {
            error(
                StatusCode::BAD_REQUEST,
                -32019,
                "Unsupported MCP-Protocol-Version",
            )
        } else {
            match tokio::time::timeout(
                Duration::from_secs(15),
                Limited::new(body, MAX_BYTES).collect(),
            )
            .await
            {
                Err(_) => error(
                    StatusCode::REQUEST_TIMEOUT,
                    -32600,
                    "MCP request body timed out",
                ),
                Ok(Err(e)) if e.is::<http_body_util::LengthLimitError>() => error(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    -32600,
                    "MCP request exceeds 16 MiB",
                ),
                Ok(Err(_)) => error(
                    StatusCode::BAD_REQUEST,
                    -32600,
                    "MCP request body is incomplete",
                ),
                Ok(Ok(collected)) => match String::from_utf8(collected.to_bytes().to_vec()) {
                    Err(_) => error(
                        StatusCode::BAD_REQUEST,
                        -32700,
                        "MCP request is not valid UTF-8",
                    ),
                    Ok(body) => {
                        let notification =
                            serde_json::from_str::<Value>(&body)
                                .ok()
                                .is_some_and(|value| {
                                    value["jsonrpc"] == "2.0"
                                        && value.get("id").is_none()
                                        && value
                                            .get("method")
                                            .and_then(Value::as_str)
                                            .is_some_and(|m| m.starts_with("notifications/"))
                                });
                        if notification {
                            output(StatusCode::ACCEPTED, None)
                        } else {
                            match dispatch(Parcel {
                                body,
                                protocol_version: protocol.into(),
                            })
                            .await
                            {
                                Ok(value) => output(StatusCode::OK, Some(value)),
                                Err(message) => {
                                    error(StatusCode::INTERNAL_SERVER_ERROR, -32603, &message)
                                }
                            }
                        }
                    }
                },
            }
        }
    };
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn occupied_port_moves_a_local_service_but_never_a_forwarded_one() {
        let first = bind(0, false).await.unwrap();
        let taken = first.local_addr().unwrap().port();
        let second = bind(taken, false).await.unwrap();
        let moved = second.local_addr().unwrap().port();
        assert!(moved != taken && FALLBACK_PORTS.contains(&moved));
        assert!(bind(taken, true).await.unwrap_err().contains("已被占用"));
    }

    #[tokio::test]
    async fn loopback_checks_auth_origin_protocol_and_notification_before_dispatch() {
        let listener = bind(0, false).await.unwrap();
        let addr = listener.local_addr().unwrap();
        assert!(addr.ip().is_loopback());
        let calls = Arc::new(AtomicUsize::new(0));
        let cloned = calls.clone();
        let task = tokio::spawn(serve(listener, addr, "test-mcp".into(), None, move |p| {
            let cloned = cloned.clone();
            async move {
                cloned.fetch_add(1, Ordering::Relaxed);
                Ok(json!({"input":p.body,"protocol":p.protocol_version}))
            }
        }));
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let post = || client.post(format!("http://{addr}/mcp"));
        let authorized = || post().header(TOKEN, "test-mcp");
        assert_eq!(post().send().await.unwrap().status(), 401);
        assert_eq!(
            authorized()
                .header("origin", "https://outside.invalid")
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        assert_eq!(
            authorized()
                .header("host", "outside.invalid")
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        assert_eq!(
            authorized()
                .header(PROTOCOL, "2000-01-01")
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
        assert_eq!(
            authorized()
                .header(TOKEN, "another")
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
        assert_eq!(
            authorized()
                .body(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
                .send()
                .await
                .unwrap()
                .status(),
            202
        );
        assert_eq!(calls.load(Ordering::Relaxed), 0);
        let response = authorized()
            .header(PROTOCOL, "2025-11-25")
            .body(r#"{"jsonrpc":"2.0","method":"ping","id":"中文"}"#)
            .send()
            .await
            .unwrap();
        let json: Value = response.json().await.unwrap();
        assert_eq!(json["protocol"], "2025-11-25");
        assert!(json["input"].as_str().unwrap().contains("中文"));
        assert_eq!(calls.load(Ordering::Relaxed), 1);
        task.abort();
        let _ = task.await;
        assert!(authorized().send().await.is_err());
    }

    #[test]
    fn private_endpoint_parsing_does_not_allow_arbitrary_urls() {
        assert_eq!(
            private_host("https://Node.Network.ts.net/mcp").unwrap(),
            "node.network.ts.net"
        );
        assert!(private_host("https://node.network.ts.net").is_ok());
        for bad in [
            "http://node.net.ts.net/mcp",
            "https://node.net.ts.net.evil/mcp",
            "https://node.net.ts.net@attacker.invalid",
            "https://node.net.ts.net/mcp?token=bad",
            "https://node.net.ts.net:8443/mcp",
            "https://node.net.ts.net/elsewhere",
            "https://100.100.2.3/mcp",
            "https://node.net.ts.net/#mcp",
        ] {
            assert!(private_host(bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn tailnet_https_is_opt_in_and_still_requires_token() {
        for enabled in [false, true] {
            let listener = bind(0, false).await.unwrap();
            let addr = listener.local_addr().unwrap();
            assert!(addr.ip().is_loopback());
            let remote = enabled.then(|| Arc::<str>::from("node.network.ts.net"));
            let task = tokio::spawn(serve(
                listener,
                addr,
                "test-token".into(),
                remote,
                |_| async { Ok(json!({"ok":true})) },
            ));
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            let body = r#"{"jsonrpc":"2.0","method":"ping","id":7}"#;
            let local = || {
                client
                    .post(format!("http://{addr}/mcp"))
                    .header(TOKEN, "test-token")
                    .body(body)
            };
            assert_eq!(local().send().await.unwrap().status(), 200);
            assert_eq!(
                local()
                    .header("host", "node.network.ts.net")
                    .send()
                    .await
                    .unwrap()
                    .status(),
                403
            );
            let request = |token, scheme, host, peer, login: Option<&str>| {
                let request = client
                    .post(format!("http://{addr}/mcp"))
                    .header(TOKEN, token)
                    .header("host", "node.network.ts.net")
                    .header("x-forwarded-host", host)
                    .header("x-forwarded-proto", scheme)
                    .header("x-forwarded-for", peer)
                    .body(body);
                if let Some(login) = login {
                    request.header("Tailscale-User-Login", login)
                } else {
                    request
                }
            };
            let auth = || {
                request(
                    "test-token",
                    "https",
                    "node.network.ts.net",
                    "100.64.0.42",
                    Some("owner@example.invalid"),
                )
            };
            assert_eq!(
                auth().send().await.unwrap().status().as_u16(),
                if enabled { 200 } else { 403 }
            );
            assert_eq!(
                auth()
                    .header("tailscale-funnel-request", "?1")
                    .send()
                    .await
                    .unwrap()
                    .status(),
                403
            );
            assert_eq!(
                auth()
                    .header("origin", "https://node.network.ts.net")
                    .send()
                    .await
                    .unwrap()
                    .status(),
                403
            );
            assert_eq!(
                auth()
                    .header("x-forwarded-proto", "https")
                    .send()
                    .await
                    .unwrap()
                    .status(),
                403
            );
            for (scheme, host, peer, login) in [
                (
                    "http",
                    "node.network.ts.net",
                    "100.64.0.42",
                    Some("owner@example.invalid"),
                ),
                (
                    "https",
                    "other.network.ts.net",
                    "100.64.0.42",
                    Some("owner@example.invalid"),
                ),
                (
                    "https",
                    "node.network.ts.net",
                    "127.0.0.1",
                    Some("owner@example.invalid"),
                ),
                ("https", "node.network.ts.net", "100.64.0.42", None),
            ] {
                assert_eq!(
                    request("test-token", scheme, host, peer, login)
                        .send()
                        .await
                        .unwrap()
                        .status(),
                    403
                );
            }
            if enabled {
                assert_eq!(
                    request(
                        "wrong",
                        "https",
                        "node.network.ts.net",
                        "100.64.0.42",
                        Some("owner@example.invalid")
                    )
                    .send()
                    .await
                    .unwrap()
                    .status(),
                    401
                );
                assert_eq!(
                    request(
                        "test-token",
                        "https",
                        "node.network.ts.net:443",
                        "fd7a:115c:a1e0::42",
                        Some("owner@example.invalid")
                    )
                    .send()
                    .await
                    .unwrap()
                    .status(),
                    200
                );
            }
            task.abort();
        }
    }

    #[tokio::test]
    async fn oversized_request_is_not_dispatched() {
        let listener = bind(0, false).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(serve(listener, addr, "t".into(), None, |_| async {
            panic!("oversized payload reached the Core")
        }));
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let response = client
            .post(format!("http://{addr}/mcp"))
            .header(TOKEN, "t")
            .body(vec![b'x'; MAX_BYTES + 1])
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 413);
        task.abort();
    }
}
