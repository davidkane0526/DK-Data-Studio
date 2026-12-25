// Copied into disposable hosted fixture only; never compiled by product workflows.
// A fixed, bounded local mailbox. No endpoints, renderer IPC, selectors or code from callers.
use serde::Deserialize;
use serde_json::Value;
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, atomic::{AtomicU8, Ordering}},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use webview2_com::{
    CoTaskMemPWSTR, ExecuteScriptCompletedHandler,
    Microsoft::Web::WebView2::Win32::ICoreWebView2Environment7,
};
use windows::core::{Interface, PWSTR};

const FIXTURE: &str = "com.dk.datastudio.lanfollowerproof";
const MAX_REQUESTS: u32 = 512;
const MAX_BYTES: usize = 4096;
const TARGET: &str = crate::lan_project_native::TARGET;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Control {
    Manage,
    LanPanel,
    Apply,
    SharePublic,
    StopCurrent,
    Rotate,
    PeerEntry,
    PeerInitialize,
    PeerPair,
    PeerShare,
    PeerReceive,
    PeerStopShare,
    PeerCloseView,
}
impl Control {
    fn id(self) -> &'static str {
        match self {
            Self::Manage => "manageMenuBtn",
            Self::LanPanel => "lanWebBtn",
            Self::Apply => "lanWebApplyBtn",
            Self::SharePublic => "lanWebSharePublicTablesBtn",
            Self::StopCurrent => "lanWebStopCurrentBtn",
            Self::Rotate => "lanWebNewKeyBtn",
            Self::PeerEntry=>"lanProjectPeerBtn",
            Self::PeerInitialize=>"pairedProjectInitialize",
            Self::PeerPair=>"pairedProjectPair",
            Self::PeerShare=>"pairedProjectShare",
            Self::PeerReceive=>"pairedProjectReceive",
            Self::PeerStopShare=>"pairedProjectStopShare",
            Self::PeerCloseView=>"pairedProjectCloseView",
        }
    }
}
#[derive(Clone, Deserialize)]
#[serde(tag = "operation", rename_all = "kebab-case", deny_unknown_fields)]
enum Request {
    Ready,
    Snapshot,
    PrepareSettings,
    PairCode,
    PairDiagnostic,
    SharingStopped,
    AdvanceSyntheticStore,
    PrepareSender,
    AdvanceSender,
    PeerAvailability,
    PublicCard,
    PrepareCard { card:String },
    PeerIdentity,
    PreparePeerSettings,
    PeerWitness,
    Geometry { control: Control },
}
impl Request {
    fn script(&self, port: u16) -> String {
        let body = match self {
            Self::Ready => "return !!window.__dkdsLanProofFixture&&document.readyState==='complete';".into(),
            Self::Snapshot => "return window.__dkdsLanProofFixture?.snapshot()??null;".into(),
            Self::PrepareSettings => format!("return window.__dkdsLanProofFixture?.settings({port})===true;"),
            Self::PairDiagnostic => "return window.__dkdsLanPairProbe?.read()??null;".into(),
            Self::PairCode => "const p=window.__dkdsLanPairProbe?.read();if(p?.apply!==\"bound\"||p.matched!==true)return null;const k=document.getElementById('lanWebKey')?.textContent?.trim();return /^\\d{4}$/.test(k)?k:null;".into(),
            Self::SharingStopped => "return document.getElementById('lanWebStopCurrentBtn')?.classList.contains('hidden')??null;".into(),
            Self::AdvanceSyntheticStore => "return window.__dkdsLanProofFixture?.advance()===true;".into(),
            Self::PrepareSender=>"return window.__dkdsLanProofFixture?.preparePeerSender()===true;".into(),
            Self::AdvanceSender=>"return window.__dkdsLanProofFixture?.advancePeerSender()===true;".into(),
            Self::PeerAvailability=>"return window.__dkdsPairedProjectProof?.availability()??null;".into(),
            Self::PublicCard=>"return window.__dkdsPairedProjectProof?.card()??null;".into(),
            Self::PrepareCard{card}=>format!("return window.__dkdsPairedProjectProof?.prepareCard({})===true;",serde_json::to_string(card).expect("validated fixture card")),
            Self::PeerIdentity=>"return window.__dkdsPairedProjectProof?.identity()??null;".into(),
            Self::PreparePeerSettings=>format!("return window.__dkdsPairedProjectProof?.configure({port})===true;"),
            Self::PeerWitness=>"return window.__dkdsPairedProjectProof?.witness()??null;".into(),
            Self::Geometry { control } => format!(
                "const e=document.getElementById('{}');if(!e||e.disabled||e.id===\"lanWebApplyBtn\"&&!window.__dkdsLanPairProbe?.read().prepared)return null;e.scrollIntoView({{block:'nearest',inline:'nearest'}});const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(r.width<10||r.height<10||!e.contains(document.elementFromPoint(x,y)))return null;return {{X:x,Y:y,Width:innerWidth,Height:innerHeight,Scale:devicePixelRatio}};",
                control.id()
            ),
        };
        format!("(()=>{{if(window!==window.top||location.href!=='{TARGET}')return null;{body}}})()")
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Snapshot {
    revision: u64,
    tables: Vec<Table>,
    last: i64,
    private_intact: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Table {
    id: String,
    revision: u64,
    lifetime: u64,
    count: usize,
    fingerprint: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "PascalCase", deny_unknown_fields)]
struct Geometry {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale: f64,
}
#[allow(dead_code)]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PairDiagnostic {
    panel: PanelState,
    loads: u8,
    ready: bool,
    prepared: bool,
    applies: u8,
    matched: bool,
    apply: ApplyState,
}
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum PanelState {
    Idle,
    Loading,
    Ready,
    Failed,
}
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum ApplyState {
    Idle,
    Pending,
    Failed,
    Stopped,
    WrongBinding,
    Bound,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FixtureCard{version:u16,stable_peer:String,user:u64,public_key:[u8;32]}
fn valid_card(card:&str)->bool{
    card.len()<=512 && serde_json::from_str::<FixtureCard>(card).ok().is_some_and(|c|
        c.version==1&&c.user==1&&c.public_key!=[0;32]&&c.stable_peer.len()==69&&c.stable_peer.starts_with("dkds-")&&
        c.stable_peer[5..].bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase()))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PeerIdentity {own:String,selected:String}
#[allow(dead_code)]
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct PeerAvailability {supported:bool,unsupported:bool,checking:bool,entry_hidden:bool,lan_visible:bool}
#[allow(dead_code)]
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct PeerWitness {sharing:bool,view_connected:bool,view_hidden:bool,initial_workflow:bool,
    updated_workflow:bool,initial_value:bool,updated_value:bool,private_absent:bool,cleared:bool}
fn valid_fingerprint(value:&str)->bool{value.is_empty()||value.len()==64&&value.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase())}
fn validate(request: &Request, json: &str) -> Option<Value> {
    if json.len() > MAX_BYTES {
        return None;
    }
    let value: Value = serde_json::from_str(json).ok()?;
    let valid = match request {
        Request::Ready | Request::PrepareSettings | Request::AdvanceSyntheticStore | Request::PrepareSender | Request::AdvanceSender | Request::PrepareCard{..} | Request::PreparePeerSettings => {
            value.is_boolean()
        }
        Request::SharingStopped => value.is_null() || value.is_boolean(),
        Request::PeerAvailability=>value.is_null()||serde_json::from_value::<PeerAvailability>(value.clone()).is_ok(),
        Request::PublicCard => value.is_null()||value.as_str().is_some_and(valid_card),
        Request::PeerIdentity=>value.is_null()||serde_json::from_value::<PeerIdentity>(value.clone()).is_ok_and(|v|valid_fingerprint(&v.own)&&valid_fingerprint(&v.selected)),
        Request::PeerWitness=>value.is_null()||serde_json::from_value::<PeerWitness>(value.clone()).is_ok(),
        Request::PairDiagnostic => {
            value.is_null()
                || serde_json::from_value::<PairDiagnostic>(value.clone())
                    .is_ok_and(|status| status.loads <= 32 && status.applies <= 32)
        }
        Request::PairCode => {
            value.is_null()
                || value
                    .as_str()
                    .is_some_and(|s| s.len() == 4 && s.bytes().all(|b| b.is_ascii_digit()))
        }
        Request::Geometry { .. } => {
            value.is_null()
                || serde_json::from_value::<Geometry>(value.clone()).is_ok_and(|g| {
                    (0.8..=3.0).contains(&g.scale)
                        && (1.0..=5000.0).contains(&g.width)
                        && (1.0..=5000.0).contains(&g.height)
                        && g.x >= 0.0
                        && g.x < g.width
                        && g.y >= 0.0
                        && g.y < g.height
                })
        }
        Request::Snapshot => {
            value.is_null()
                || serde_json::from_value::<Snapshot>(value.clone()).is_ok_and(|s| {
                    s.revision > 0
                        && (s.last == 8102 || s.last == 987654)
                        && s.private_intact
                        && (9..=10).contains(&s.tables.len())
                        && s.tables.iter().enumerate().all(|(i, t)| {
                            t.id == format!("proof-iv-{i}")
                                && t.count == 103
                                && (1..=t.revision).contains(&t.lifetime)
                                && t.revision <= s.revision
                                && (1..=12).contains(&t.fingerprint.len())
                                && t.fingerprint
                                    .bytes()
                                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                        })
                })
        }
    };
    valid.then_some(value)
}
type Document = crate::lan_project_transport::Document;
type Response = Result<(Value, Document), &'static str>;

fn execute(
    window: &WebviewWindow,
    profile: PathBuf,
    request: Request,
    port: u16,
    expected: Option<Document>,
) -> Response {
    let (tx, rx) = mpsc::channel();
    // Fixed diagnostic stages, no payload or owner identity in the failure.
    let phase = Arc::new(AtomicU8::new(0));
    let dispatched_phase = phase.clone();
    let owner_window = window.clone();
    window
        .with_webview(move |platform| {
            dispatched_phase.store(1,Ordering::Release);
            let Some(doc) =
                crate::lan_project_native::hosted_fixture_document(owner_window.app_handle())
            else {
                let _ = tx.send(Err("not-attested"));
                return;
            };
            if expected.as_ref().is_some_and(|expected| expected != &doc) {
                let _ = tx.send(Err("owner-replaced"));
                return;
            }
            dispatched_phase.store(2,Ordering::Release);
            let actual_profile = (|| {
                let env = platform
                    .environment()
                    .cast::<ICoreWebView2Environment7>()
                    .ok()?;
                let mut raw = PWSTR::null();
                unsafe {
                    env.UserDataFolder(&mut raw).ok()?;
                }
                fs::canonicalize(CoTaskMemPWSTR::from(raw).to_string()).ok()
            })();
            if actual_profile.as_ref() != Some(&profile) {
                let _ = tx.send(Err("profile-mismatch"));
                return;
            }
            let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
                let _ = tx.send(Err("no-core"));
                return;
            };
            let mut raw = PWSTR::null();
            if unsafe { core.Source(&mut raw) }.is_err()
                || CoTaskMemPWSTR::from(raw).to_string() != TARGET
            {
                let _ = tx.send(Err("wrong-source"));
                return;
            }
            dispatched_phase.store(3,Ordering::Release);
            let script = request.script(port);
            let completion_core = core.clone();
            let complete_tx = tx.clone();
            let completed_phase = dispatched_phase.clone();
            let done = ExecuteScriptCompletedHandler::create(Box::new(move |status, json| {
                completed_phase.store(5,Ordering::Release);
                let mut source = PWSTR::null();
                let same_document =
                    crate::lan_project_native::hosted_fixture_document(owner_window.app_handle())
                        .as_ref()
                        == Some(&doc);
                let same_source = unsafe { completion_core.Source(&mut source) }.is_ok()
                    && CoTaskMemPWSTR::from(source).to_string() == TARGET;
                let result = if !same_document || !same_source {
                    Err("stale-completion")
                } else if status.is_err() {
                    Err("script-failed")
                } else {
                    validate(&request, &json)
                        .map(|value| (value, doc))
                        .ok_or("invalid-result")
                };
                let _ = complete_tx.send(result);
                Ok(())
            }));
            let pw = CoTaskMemPWSTR::from(script.as_str());
            dispatched_phase.store(4,Ordering::Release);
            if unsafe { core.ExecuteScript(*pw.as_ref().as_pcwstr(), &done) }.is_err() {
                let _ = tx.send(Err("script-dispatch"));
            }
        })
        .map_err(|_| "webview-dispatch")?;
    rx.recv_timeout(Duration::from_secs(8)).map_err(|_| match phase.load(Ordering::Acquire) {
        0=>"timeout-dispatch", 1=>"timeout-owner-attestation", 2=>"timeout-profile-source",
        3=>"timeout-script-prepare", 4=>"timeout-script-completion", _=>"timeout-completion-attestation"
    })?
}

fn within(path: &Path, root: &Path, name: &str) -> std::io::Result<PathBuf> {
    let canonical = fs::canonicalize(path)?;
    if canonical == root
        || !canonical.starts_with(root)
        || canonical.file_name().and_then(|n| n.to_str()) != Some(name)
        || fs::symlink_metadata(path)?.file_attributes() & 0x400 != 0
        || !canonical.is_dir()
    {
        return Err(std::io::Error::other("invalid fixture directory"));
    }
    Ok(canonical)
}
fn read_request(request: &Path) -> Option<Request> {
    let info = fs::symlink_metadata(request).ok()?;
    if info.file_attributes() & 0x400 != 0 || !info.is_file() || info.len() > 1024 {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(request)
        .ok()?
        .take(1025)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 1024 {
        return None;
    }
    let request:Request=serde_json::from_slice(&bytes).ok()?;
    if matches!(&request,Request::PrepareCard{card} if !valid_card(card)){return None}
    Some(request)
}
fn serve(window: WebviewWindow, dir: PathBuf, profile: PathBuf, port: u16) {
    let start = Instant::now();
    let mut pinned_document = None;
    for sequence in 1..=MAX_REQUESTS {
        if start.elapsed() >= Duration::from_secs(600) {
            return;
        }
        let request = dir.join(format!("req-{sequence}.json"));
        while !request.exists() {
            if start.elapsed() >= Duration::from_secs(600) {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let next = read_request(&request);
        if fs::remove_file(&request).is_err() {
            return;
        }
        let reply = match next {
            Some(cmd) => execute(&window, profile.clone(), cmd, port, pinned_document.clone()),
            None => Err("invalid-request"),
        };
        if start.elapsed() >= Duration::from_secs(600) {
            return;
        }
        let envelope = match reply {
            Ok((value, doc)) => {
                pinned_document = Some(doc);
                serde_json::json!({"pid":std::process::id(),"sequence":sequence,"value":value})
            }
            Err(code) => {
                serde_json::json!({"pid":std::process::id(),"sequence":sequence,"error":code})
            }
        };
        let out = dir.join(format!("res-{sequence}.json"));
        let temp = dir.join(format!("res-{sequence}.json.new"));
        let bytes = envelope.to_string();
        let published = (|| -> std::io::Result<()> {
            if out.exists() || bytes.len() > MAX_BYTES + 128 {
                return Err(std::io::Error::other("invalid response slot"));
            }
            let mut file = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&temp)?;
            file.write_all(bytes.as_bytes())?;
            drop(file);
            fs::rename(&temp, &out)
        })();
        if published.is_err() {
            return;
        }
    }
}
pub(crate) fn start(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if app.config().identifier != FIXTURE
        || std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted")
        || !crate::lan_project_native::project_wide_selected()
    {
        return Err("hosted native witness scope refused".into());
    }
    let get = |key| {
        std::env::var_os(key)
            .map(PathBuf::from)
            .ok_or_else(|| std::io::Error::other("fixture directory missing"))
    };
    let root = fs::canonicalize(get("RUNNER_TEMP")?)?;
    let dir = within(&get("DKDS_FIXTURE_NATIVE_MAILBOX")?, &root, "mailbox")?;
    let profile = within(&get("WEBVIEW2_USER_DATA_FOLDER")?, &root, "wv2")?;
    if dir.parent() != profile.parent() {
        return Err("fixture directories do not share ownership".into());
    }
    let port = std::env::var("DKDS_FIXTURE_LAN_PORT")?.parse::<u16>()?;
    if port < 49152 {
        return Err("invalid fixture port".into());
    }
    let window = app
        .get_webview_window("main")
        .ok_or("missing native fixture main")?;
    std::thread::Builder::new()
        .name("fixture-native-witness".into())
        .spawn(move || serve(window, dir, profile, port))?;
    Ok(())
}

#[cfg(test)]
mod pair_witness_tests {
    use super::*;

    #[test]
    fn pair_diagnostics_accept_only_bounded_redacted_known_states() {
        let ok = r#"{"panel":"ready","loads":0,"ready":true,"prepared":true,"applies":1,"matched":true,"apply":"bound"}"#;
        assert!(validate(&Request::PairDiagnostic, ok).is_some());
        for bad in [
            ok.replace("\"bound\"", "\"unexpected\""),
            ok.replace("\"loads\":0", "\"loads\":33"),
            ok.replace("\"apply\"", "\"secret\":\"0123\",\"apply\""),
        ] {
            assert!(validate(&Request::PairDiagnostic, &bad).is_none());
        }
        assert!(validate(&Request::PairCode, "\"0123\"").is_some());
        assert!(validate(&Request::PairCode, "\"wrong\"").is_none());
    }
}
