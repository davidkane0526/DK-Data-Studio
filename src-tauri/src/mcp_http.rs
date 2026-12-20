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
    net::{Ipv4Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{net::TcpListener, sync::Semaphore, task::JoinSet};

pub const PORT: u16 = 8766;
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

#[cfg(test)]
impl Parcel {
    pub(crate) fn test_request() -> Self {
        Self {
            body: r#"{"jsonrpc":"2.0","method":"ping","id":42}"#.into(),
            protocol_version: VERSION.into(),
        }
    }
}

pub async fn bind(port: u16) -> Result<TcpListener, String> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .await
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::AddrInUse {
                format!("MCP 端口 {port} 已被占用。")
            } else {
                "无法启动本机 MCP 服务。".into()
            }
        })
}

pub async fn serve<F, Fut>(listener: TcpListener, address: SocketAddr, token: Arc<str>, dispatch: F)
where
    F: Fn(Parcel) -> Fut + Send + Sync + Clone + 'static,
    Fut: Future<Output = Result<Value, String>> + Send + 'static,
{
    let mut tasks = JoinSet::new();
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        tokio::select! {
            result = listener.accept() => {
                let Ok((socket, peer)) = result else {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                };
                if !peer.ip().is_loopback() { continue; }
                let Ok(slot) = slots.clone().try_acquire_owned() else { continue; };
                let token = token.clone();
                let dispatch = dispatch.clone();
                tasks.spawn(async move {
                    let _slot = slot;
                    let service = service_fn(move |request|{
                        route(request, address.port(), token.clone(), dispatch.clone())
                    });
                    // Single request per connection. With the bounded header and body
                    // timeouts a slow loopback client cannot indefinitely hold idle slots.
                    let _ = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new())
                        .header_read_timeout(Duration::from_secs(5)).keep_alive(false)
                        .max_buf_size(32 * 1024)
                        .serve_connection(TokioIo::new(socket), service).await;
                });
            }
            _ = tasks.join_next(), if !tasks.is_empty() => {}
        }
    }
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
    dispatch: F,
) -> Result<Response<Full<Bytes>>, Infallible>
where
    F: Fn(Parcel) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let (parts, body) = request.into_parts();
    let res = if !header(&parts.headers, "host").is_some_and(|value| owned_authority(value, port))
        || !origin_valid(&parts.headers, port)
        || parts
            .uri
            .authority()
            .is_some_and(|a| !owned_authority(a.as_str(), port))
    {
        error(
            StatusCode::FORBIDDEN,
            -32001,
            "Host or Origin is not the local MCP endpoint",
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
    async fn loopback_checks_auth_origin_protocol_and_notification_before_dispatch() {
        let listener = bind(0).await.unwrap();
        let addr = listener.local_addr().unwrap();
        assert!(addr.ip().is_loopback());
        let calls = Arc::new(AtomicUsize::new(0));
        let cloned = calls.clone();
        let task = tokio::spawn(serve(listener, addr, "test-mcp".into(), move |p| {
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

    #[tokio::test]
    async fn oversized_request_is_not_dispatched() {
        let listener = bind(0).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(serve(listener, addr, "t".into(), |_| async {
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
