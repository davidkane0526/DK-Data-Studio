// Compiled only in tests. Exercises synthetic data over the actual LAN
// listener; it cannot be instantiated by a desktop renderer or production IPC.
use super::*;
use tokio::sync::Notify;

pub(super) struct Fixture {
    scope: Mutex<Option<Scope>>,
    pause: bool,
    entered: Notify,
    resumed: Notify,
}

struct Scope {
    grant: [u8; 48],
    generation: u64,
}

impl Fixture {
    pub(super) async fn handle(
        &self,
        request: &Request<Incoming>,
        pair: &Mutex<Pair>,
        session: Option<&str>,
        open_access: bool,
    ) -> Reply {
        let session_ok = |pair: &Pair| session.is_some_and(|s| pair.sessions.contains(s));
        let grant = request
            .headers()
            .get("x-dkds-project-view")
            .map(|value| value.as_bytes());
        let check = |s: &Scope| {
            grant.is_some_and(|g| g.len() == s.grant.len() && bool::from(g.ct_eq(&s.grant)))
        };
        let current_generation = || {
            // Same lock order before and after suspension. No lock spans await.
            let pair = pair.lock().ok()?;
            if open_access || !session_ok(&pair) {
                return None;
            }
            let scope = self.scope.lock().ok()?;
            scope.as_ref().filter(|s| check(s)).map(|s| s.generation)
        };
        let deny = || plain(StatusCode::FORBIDDEN, "");
        let Some(generation) = current_generation() else {
            return deny();
        };
        if request.method() != Method::GET {
            return plain(StatusCode::METHOD_NOT_ALLOWED, "");
        }
        let rows = request.uri().path().ends_with("/rows");
        if rows && request.uri().query() != Some("id=synthetic&revision=1&start=0&limit=2") {
            return plain(StatusCode::BAD_REQUEST, "");
        }
        if rows && self.pause {
            self.entered.notify_one();
            if tokio::time::timeout(Duration::from_secs(1), self.resumed.notified())
                .await
                .is_err()
            {
                return plain(StatusCode::SERVICE_UNAVAILABLE, "");
            }
        }
        if current_generation() != Some(generation) {
            return deny();
        }
        let synthetic = if rows {
            r#"{"artifactId":"synthetic","revision":1,"start":0,"values":[[-1],[2]]}"#
        } else {
            r#"{"projectId":"synthetic","tables":[{"id":"synthetic","revision":1,"rowCount":2}]}"#
        };
        reply(StatusCode::OK, "application/json", synthetic)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::test_get;
    use super::*;

    const PROJECT: &str = "/api/desktop-project";
    const ROWS: &str = "/api/desktop-project/rows?id=synthetic&revision=1&start=0&limit=2";
    const GRANT: [u8; 48] = [b'a'; 48];

    fn fixture(pause: bool) -> Arc<Fixture> {
        Arc::new(Fixture {
            scope: Mutex::new(Some(Scope {
                grant: GRANT,
                generation: 1,
            })),
            pause,
            entered: Notify::new(),
            resumed: Notify::new(),
        })
    }

    async fn start(open: bool, f: Option<Arc<Fixture>>) -> Service {
        Service::start_inner(Ipv4Addr::LOCALHOST, 0, open, Arc::new(|_| None), None, f)
            .await
            .unwrap()
    }

    async fn paired(app: &Service, host: &str) -> String {
        let page = test_get(app.port, &format!("/?key={}", app.status().0), "", host).await;
        let cookie = page
            .lines()
            .find_map(|line| line.strip_prefix("set-cookie: "))
            .unwrap()
            .split(';')
            .next()
            .unwrap();
        format!("Cookie: {cookie}\r\n")
    }

    fn grant() -> String {
        format!(
            "X-DKDS-Project-View: {}\r\n",
            String::from_utf8_lossy(&GRANT)
        )
    }

    #[tokio::test]
    async fn test_fixture_requires_pair_and_view_grant_and_default_has_no_endpoint() {
        let app = start(false, Some(fixture(false))).await;
        let host = format!("127.0.0.1:{}", app.port);
        let cookie = paired(&app, &host).await;
        for headers in [&cookie, &grant()] {
            assert!(test_get(app.port, PROJECT, headers, &host)
                .await
                .starts_with("HTTP/1.1 403"));
        }
        let headers = cookie + &grant();
        let body = test_get(app.port, ROWS, &headers, &host).await;
        assert!(body.starts_with("HTTP/1.1 200") && body.contains("[[-1],[2]]"));
        assert!(
            test_get(app.port, "/api/desktop-project/rows", &headers, &host)
                .await
                .starts_with("HTTP/1.1 400")
        );
        app.shutdown().await;

        let default = start(false, None).await;
        let host = format!("127.0.0.1:{}", default.port);
        let headers = paired(&default, &host).await + &grant();
        assert!(test_get(default.port, PROJECT, &headers, &host)
            .await
            .starts_with("HTTP/1.1 404"));
        default.shutdown().await;
        let open = start(true, Some(fixture(false))).await;
        let host = format!("127.0.0.1:{}", open.port);
        assert!(test_get(open.port, PROJECT, &grant(), &host)
            .await
            .starts_with("HTTP/1.1 403"));
        open.shutdown().await;
    }

    #[tokio::test]
    async fn test_fixture_drops_pending_reads_on_tab_generation_change_or_pair_rotation() {
        for rotate in [false, true] {
            let f = fixture(true);
            let app = start(false, Some(Arc::clone(&f))).await;
            let port = app.port;
            let host = format!("127.0.0.1:{port}");
            let headers = paired(&app, &host).await + &grant();
            let pending = tokio::spawn(async move { test_get(port, ROWS, &headers, &host).await });
            tokio::time::timeout(Duration::from_secs(1), f.entered.notified())
                .await
                .unwrap();
            if rotate {
                app.rotate().unwrap();
            } else {
                f.scope.lock().unwrap().as_mut().unwrap().generation += 1;
            }
            f.resumed.notify_one();
            let response = pending.await.unwrap();
            assert!(response.starts_with("HTTP/1.1 403"));
            assert!(!response.contains("[[-1],[2]]"));
            app.shutdown().await;
        }
    }
}
