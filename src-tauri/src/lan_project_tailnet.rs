//! Windows-private HTTPS front door for the separate paired project viewer.
#[path = "delivery.rs"]
pub mod delivery;
// A verified transport is never a project-data grant.
use hyper::http::{header, request::Parts, Method};
use std::net::{IpAddr, Ipv4Addr, SocketAddrV4};

pub struct PrivateRoute {
    hostname: String,
    login: String,
    listen: SocketAddrV4,
}
#[cfg_attr(not(windows), allow(dead_code))]
enum Proof {
    TailscaleService(u32),
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RouteKind {
    PairPage,
    PairRequest,
    Logout,
    ViewerPage,
    ViewerScript,
    ProtectedProject,
}

impl PrivateRoute {
    /// Only call with an OS/native-authenticated Serve status (including exact
    /// hostname, canonical IPv4 local backend, HTTPS and Funnel disabled) and
    /// an independently user-approved account. Never call from raw renderer
    /// parameters or from HTTP. No automatic configuration is performed.
    fn for_verified_serve(hostname: String, login: String, listen: SocketAddrV4) -> Option<Self> {
        let hostname_valid = hostname.len() <= 253
            && hostname.ends_with(".ts.net")
            && hostname.split('.').count() >= 4
            && hostname.split('.').all(|p| {
                !p.is_empty()
                    && p.len() <= 63
                    && !p.starts_with('-')
                    && !p.ends_with('-')
                    && p.bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            });
        let login_valid = !login.is_empty()
            && login.len() <= 256
            && login.bytes().all(|b| b.is_ascii_graphic() && b != b',');
        (hostname_valid && login_valid && listen.ip() == &Ipv4Addr::LOCALHOST && listen.port() != 0)
            .then_some(Self {
                hostname,
                login,
                listen,
            })
    }
    /// Evidence is the result of authenticated native reads of Tailscale's
    /// daemon status and Serve configuration, never arbitrary renderer JSON.
    /// Match the canonical DNS hostname and this exact IPv4 backend on :443.
    fn from_native_status(
        status: &[u8],
        serve: &[u8],
        approved_login: String,
        listen: SocketAddrV4,
    ) -> Option<Self> {
        if status.len() > 1024 * 1024 || serve.len() > 256 * 1024 {
            return None;
        }
        let s: serde_json::Value = serde_json::from_slice(status).ok()?;
        let c: serde_json::Value = serde_json::from_slice(serve).ok()?;
        if s.get("BackendState")?.as_str()? != "Running" {
            return None;
        }
        let dns = s.get("Self")?.get("DNSName")?.as_str()?;
        let hostname = dns.strip_suffix('.')?;
        let public = format!("{hostname}:443");
        let upstream = format!("http://{listen}");
        let top = c.as_object()?;
        if top.keys().any(|k| {
            !matches!(
                k.as_str(),
                "TCP" | "Web" | "AllowFunnel" | "Foreground" | "Services"
            )
        }) {
            return None;
        }
        // Complete authenticated Go ServeConfig omits these empty maps.
        for key in ["Foreground", "Services"] {
            if top
                .get(key)
                .is_some_and(|v| v.as_object().is_none_or(|m| !m.is_empty()))
            {
                return None;
            }
        }
        if let Some(funnel) = top.get("AllowFunnel") {
            let entries = funnel.as_object()?;
            if entries
                .iter()
                .any(|(key, enabled)| key != &public || enabled.as_bool() != Some(false))
            {
                return None;
            }
        }
        let ports = top.get("TCP")?.as_object()?;
        let tcp = ports.get("443")?.as_object()?;
        if ports.len() != 1 || tcp.len() != 1 || tcp.get("HTTPS")?.as_bool() != Some(true) {
            return None;
        }
        let web = top.get("Web")?.as_object()?;
        let dedicated = web.get(&public)?.as_object()?;
        if web.len() != 1 || dedicated.len() != 1 {
            return None;
        }
        let handlers = dedicated.get("Handlers")?.as_object()?;
        let handler = handlers.get("/")?.as_object()?;
        if handlers.len() != 1 || handler.len() != 1 || handler.get("Proxy")?.as_str()? != upstream
        {
            return None;
        }
        Self::for_verified_serve(hostname.to_owned(), approved_login, listen)
    }
    pub fn https_url(&self) -> String {
        format!("https://{}/desktop-project", self.hostname)
    }
    fn check(&self, parts: &Parts, proof: Proof) -> Option<RouteKind> {
        let Proof::TailscaleService(pid) = proof;
        if pid == 0 || parts.uri.scheme().is_some() || parts.uri.authority().is_some() {
            return None;
        }
        let h = &parts.headers;
        let single = |name: &str| {
            let mut values = h.get_all(name).iter();
            let value = values.next()?.to_str().ok()?;
            (values.next().is_none() && !value.is_empty() && !value.contains(',')).then_some(value)
        };
        // Only Tailscale itself may have supplied these observations.
        if h.keys().any(|k| {
            let n = k.as_str();
            n.contains('_')
                || n == "forwarded"
                || n == "tailscale-funnel-request"
                || n == "x-forwarded-port"
        }) || single("x-forwarded-proto") != Some("https")
            || single("x-forwarded-host") != Some(self.hostname.as_str())
            || single("tailscale-user-login") != Some(self.login.as_str())
            || !single("x-forwarded-for").is_some_and(tailnet_address)
        {
            return None;
        }
        let loopback_host = self.listen.to_string();
        let host = single("host")?;
        if host != self.hostname && host != loopback_host {
            return None;
        }
        let origin = format!("https://{}", self.hostname);
        if h.contains_key(header::ORIGIN) && single("origin") != Some(origin.as_str()) {
            return None;
        }
        if h.contains_key("sec-fetch-site")
            && !matches!(single("sec-fetch-site"), Some("same-origin" | "none"))
        {
            return None;
        }
        match (&parts.method, parts.uri.path()) {
            (&Method::GET, "/") => Some(RouteKind::PairPage),
            (&Method::POST, "/api/pair")
                if single("origin") == Some(origin.as_str()) && parts.uri.query().is_none() =>
            {
                Some(RouteKind::PairRequest)
            }
            (&Method::POST,"/api/logout") if single("origin")==Some(origin.as_str())
                && parts.uri.query().is_none()=>Some(RouteKind::Logout),
            (&Method::GET, "/desktop-project") => Some(RouteKind::ViewerPage),
            (&Method::GET, "/desktop-project-view.js") => Some(RouteKind::ViewerScript),
            (&Method::GET, "/api/desktop-project" | "/api/desktop-project/rows" | "/api/desktop-project/index" | "/api/desktop-project/workflows") => {
                Some(RouteKind::ProtectedProject)
            }
            _ => None,
        }
    }
}

fn tailnet_address(s: &str) -> bool {
    match s.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => {
            let o = ip.octets();
            o[0] == 100 && (64..128).contains(&o[1])
        }
        Ok(IpAddr::V6(ip)) => ip.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
        Err(_) => false,
    }
}

#[cfg(windows)]
#[path = "native_route.rs"]
pub mod native_route;

#[cfg(windows)]
mod windows_peer {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::{
        mem::{size_of, MaybeUninit},
        net::{Ipv4Addr, SocketAddrV4},
    };
    use windows_sys::Win32::{
        Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR},
        NetworkManagement::IpHelper::{
            GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, MIB_TCP_STATE_ESTAB,
            TCP_TABLE_OWNER_PID_CONNECTIONS,
        },
        Networking::WinSock::AF_INET,
        System::Services::{
            CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatusEx,
            SC_MANAGER_CONNECT, SC_STATUS_PROCESS_INFO, SERVICE_QUERY_STATUS, SERVICE_RUNNING,
            SERVICE_STATUS_PROCESS,
        },
    };
    use windows_sys::Win32::{
        Foundation::{FILETIME, WAIT_TIMEOUT},
        System::Threading::{
            GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
            PROCESS_SYNCHRONIZE,
        },
    };
    pub(super) struct Process {
        pid: u32,
        handle: OwnedHandle,
        created: u64,
    }
    impl Process {
        pub(super) fn acquire() -> Option<Self> {
            let pid = service_pid()?;
            let handle = unsafe {
                OpenProcess(
                    PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                    0,
                    pid,
                )
            };
            if handle.is_null() {
                return None;
            }
            let handle = unsafe { OwnedHandle::from_raw_handle(handle.cast()) };
            let created = created_at(&handle)?;
            let p = Self {
                pid,
                handle,
                created,
            };
            p.is_current().then_some(p)
        }
        pub(super) fn is_current(&self) -> bool {
            service_pid() == Some(self.pid)
                && unsafe { WaitForSingleObject(self.handle.as_raw_handle().cast(), 0) }
                    == WAIT_TIMEOUT
                && created_at(&self.handle) == Some(self.created)
        }
        pub(super) fn pid(&self) -> u32 {
            self.pid
        }
    }
    fn created_at(handle: &OwnedHandle) -> Option<u64> {
        let (mut c, mut e, mut k, mut u) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        let ok = unsafe {
            GetProcessTimes(
                handle.as_raw_handle().cast(),
                &mut c,
                &mut e,
                &mut k,
                &mut u,
            )
        };
        (ok != 0).then_some((u64::from(c.dwHighDateTime) << 32) | u64::from(c.dwLowDateTime))
    }
    const TABLE_CAP: usize = 4 * 1024 * 1024;
    #[cfg(test)]
    pub(super) fn tailscale_owns(local: SocketAddrV4, peer: SocketAddrV4) -> Option<u32> {
        let first = service_pid()?;
        let owner = socket_pid(peer, local)?;
        let second = service_pid()?;
        (first == owner && owner == second).then_some(owner)
    }
    fn service_pid() -> Option<u32> {
        unsafe {
            let scm = OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT);
            if scm.is_null() {
                return None;
            }
            let service = OpenServiceW(scm, windows_sys::w!("Tailscale"), SERVICE_QUERY_STATUS);
            CloseServiceHandle(scm);
            if service.is_null() {
                return None;
            }
            let mut status = MaybeUninit::<SERVICE_STATUS_PROCESS>::uninit();
            let mut needed = 0;
            let ok = QueryServiceStatusEx(
                service,
                SC_STATUS_PROCESS_INFO,
                status.as_mut_ptr().cast(),
                size_of::<SERVICE_STATUS_PROCESS>() as u32,
                &mut needed,
            );
            CloseServiceHandle(service);
            if ok == 0 {
                return None;
            }
            let status = status.assume_init();
            (status.dwCurrentState == SERVICE_RUNNING && status.dwProcessId != 0)
                .then_some(status.dwProcessId)
        }
    }
    pub(super) fn socket_pid(from: SocketAddrV4, to: SocketAddrV4) -> Option<u32> {
        let mut bytes = 0_u32;
        let r = unsafe {
            GetExtendedTcpTable(
                std::ptr::null_mut(),
                &mut bytes,
                0,
                AF_INET.into(),
                TCP_TABLE_OWNER_PID_CONNECTIONS,
                0,
            )
        };
        if r != ERROR_INSUFFICIENT_BUFFER || bytes < 4 || bytes as usize > TABLE_CAP {
            return None;
        }
        // The table has a DWORD count followed by DWORD-aligned records.
        let mut table = vec![0_u32; (bytes as usize).div_ceil(4)];
        let r = unsafe {
            GetExtendedTcpTable(
                table.as_mut_ptr().cast(),
                &mut bytes,
                0,
                AF_INET.into(),
                TCP_TABLE_OWNER_PID_CONNECTIONS,
                0,
            )
        };
        if r != NO_ERROR || bytes < 4 || bytes as usize > table.len() * 4 {
            return None;
        }
        let rows = table[0] as usize;
        if rows > (bytes as usize - 4) / size_of::<MIB_TCPROW_OWNER_PID>() {
            return None;
        }
        let rows = unsafe {
            std::slice::from_raw_parts(table.as_ptr().add(1).cast::<MIB_TCPROW_OWNER_PID>(), rows)
        };
        let address = |a: u32| Ipv4Addr::from(a.to_ne_bytes());
        let port = |p: u32| u16::from_be(p as u16);
        // The CONNECTOR side of the tuple, not our own accepted TCP row.
        let mut matching = rows.iter().filter(|row| {
            row.dwState == MIB_TCP_STATE_ESTAB as u32
                && address(row.dwLocalAddr) == *from.ip()
                && address(row.dwRemoteAddr) == *to.ip()
                && port(row.dwLocalPort) == from.port()
                && port(row.dwRemotePort) == to.port()
        });
        let pid = matching.next()?.dwOwningPid;
        (pid != 0 && matching.next().is_none()).then_some(pid)
    }
    #[cfg(test)]
    #[test]
    fn real_loopback_owner_is_the_client_not_an_identity_header() {
        use std::net::{SocketAddr, TcpListener, TcpStream};
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (server, peer) = listener.accept().unwrap();
        let (SocketAddr::V4(local), SocketAddr::V4(peer)) = (server.local_addr().unwrap(), peer)
        else {
            panic!()
        };
        assert_eq!(socket_pid(peer, local), Some(std::process::id()));
        assert!(tailscale_owns(local, peer).is_none());
        drop(client);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hyper::http::Request;
    const HOST: &str = "host.user-network.ts.net";
    const STATUS: &[u8] =
        br#"{"BackendState":"Running","Self":{"DNSName":"host.user-network.ts.net."}}"#;
    const SERVE:&[u8]=br#"{"TCP":{"443":{"HTTPS":true}},"Web":{"host.user-network.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:44000"}}}}}"#;
    fn route() -> PrivateRoute {
        PrivateRoute::from_native_status(
            STATUS,
            SERVE,
            "owner@example.test".into(),
            "127.0.0.1:44000".parse().unwrap(),
        )
        .unwrap()
    }
    fn request(path: &str) -> Parts {
        Request::get(path)
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .header("x-forwarded-host", HOST)
            .header("x-forwarded-for", "100.65.1.2")
            .header("tailscale-user-login", "owner@example.test")
            .body(())
            .unwrap()
            .into_parts()
            .0
    }
    #[test]
    fn native_status_rejects_wrong_https_hostname_target_and_funnel() {
        assert_eq!(
            route().https_url(),
            format!("https://{HOST}/desktop-project")
        );
        let a = "127.0.0.1:44000".parse().unwrap();
        for s in [
            r#"{"TCP":{"443":{"HTTPS":true}},"AllowFunnel":{"host.user-network.ts.net:443":true},"Web":{"host.user-network.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:44000"}}}}}"#,
            r#"{"TCP":{"443":{"HTTPS":true}},"Web":{"other.user-network.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:44000"}}}}}"#,
            r#"{"TCP":{"443":{"HTTPS":true}},"Web":{"host.user-network.ts.net:443":{"Handlers":{"/":{"Proxy":"http://192.168.0.10:44000"}}}}}"#,
            r#"{"TCP":{"443":{"HTTPS":false}},"Web":{"host.user-network.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:44000"}}}}}"#,
        ] {
            assert!(
                PrivateRoute::from_native_status(STATUS, s.as_bytes(), "user".into(), a).is_none()
            );
        }
    }
    #[test]
    fn rejects_shadowed_foreground_service_and_unknown_nested_authority() {
        let listen = "127.0.0.1:44000".parse().unwrap();
        let check = |v: serde_json::Value| {
            PrivateRoute::from_native_status(
                STATUS,
                &serde_json::to_vec(&v).unwrap(),
                "owner@example.test".into(),
                listen,
            )
        };
        for (key, value) in [
            (
                "Foreground",
                serde_json::json!({"session":{"AllowFunnel":{"host.user-network.ts.net:443":true}}}),
            ),
            ("Services", serde_json::json!({"svc:alternate":{"Web":{}}})),
            ("Unknown", serde_json::json!({})),
            ("AllowFunnel", serde_json::Value::Null),
            ("Foreground", serde_json::Value::Null),
        ] {
            let mut v: serde_json::Value = serde_json::from_slice(SERVE).unwrap();
            v[key] = value;
            assert!(check(v).is_none(), "{key}");
        }
        let mut v: serde_json::Value = serde_json::from_slice(SERVE).unwrap();
        v["Web"]["host.user-network.ts.net:443"]["Handlers"]["/"]["Redirect"] =
            serde_json::json!("https://other.example");
        assert!(check(v).is_none());
        let mut v: serde_json::Value = serde_json::from_slice(SERVE).unwrap();
        v["AllowFunnel"] = serde_json::json!({"host.user-network.ts.net:443":false});
        assert!(check(v).is_some());
        assert!(check(serde_json::from_slice(SERVE).unwrap()).is_some());
    }

    #[test]
    fn never_grants_data_and_only_routes_the_project_surface() {
        let route = route();
        assert_eq!(
            route.check(
                &request("/api/desktop-project"),
                Proof::TailscaleService(42)
            ),
            Some(RouteKind::ProtectedProject)
        );
        for p in [
            "/app/",
            "/mcp",
            "/api/secret",
            "/api/desktop-project/../../secret",
        ] {
            assert!(route
                .check(&request(p), Proof::TailscaleService(42))
                .is_none());
        }
    }
    #[test]
    fn strict_identity_origin_duplicates_plaintext_and_funnel() {
        let route = route();
        for (header, wrong) in [
            ("x-forwarded-proto", "http"),
            ("x-forwarded-host", "other.user-network.ts.net"),
            ("x-forwarded-for", "192.168.1.1"),
            ("tailscale-user-login", "other@example.test"),
            ("origin", "https://evil.example"),
            ("tailscale-funnel-request", "?1"),
            ("forwarded", "proto=https"),
            ("sec-fetch-site", "cross-site"),
        ] {
            let mut req = request("/api/desktop-project/rows");
            req.headers.insert(
                hyper::http::header::HeaderName::from_bytes(header.as_bytes()).unwrap(),
                hyper::http::HeaderValue::from_static(wrong),
            );
            assert!(
                route.check(&req, Proof::TailscaleService(42)).is_none(),
                "{header}"
            );
        }
        let mut req = request("/api/desktop-project");
        req.headers.append(
            "tailscale-user-login",
            hyper::http::HeaderValue::from_static("owner@example.test"),
        );
        assert!(route.check(&req, Proof::TailscaleService(42)).is_none());
        let mut pair = request("/api/pair");
        pair.method = Method::POST;
        assert!(route.check(&pair, Proof::TailscaleService(42)).is_none());
        pair.headers.insert(
            "origin",
            hyper::http::HeaderValue::from_static("https://host.user-network.ts.net"),
        );
        assert_eq!(
            route.check(&pair, Proof::TailscaleService(42)),
            Some(RouteKind::PairRequest)
        );
    }
}

#[cfg(test)]
pub(crate) fn classify_fixture(parts:&Parts)->Option<RouteKind>{
    let route=PrivateRoute::for_verified_serve("fixture.private-tail.ts.net".into(),
        "fixture@example.test".into(),"127.0.0.1:44000".parse().unwrap()).unwrap();
    route.check(parts,Proof::TailscaleService(1))
}
