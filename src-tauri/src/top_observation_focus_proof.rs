// Hosted top-ci only. No SetForegroundWindow, coordinates from IPC, arbitrary
// script, process information outside this fixture, or production focus change.
#[path = "top_observation_focus_policy.rs"]
mod focus_policy;

use serde::Deserialize;
use serde_json::{json, Value};
use std::{mem::size_of, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow};
use webview2_com::{CoTaskMemPWSTR, ExecuteScriptCompletedHandler};
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::ClientToScreen,
        UI::{
            HiDpi::{
                GetDpiForWindow, SetThreadDpiAwarenessContext,
                DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
            },
            Input::KeyboardAndMouse::{
                SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
                MOUSEINPUT,
            },
            WindowsAndMessaging::{
                GetAncestor, GetClientRect, GetForegroundWindow, GetWindowThreadProcessId,
                IsIconic, IsWindow, IsWindowVisible, SetCursorPos, WindowFromPoint, GA_ROOT,
            },
        },
    },
};

const MAIN: &str = "http://tauri.localhost/src/index.html";
const CHILD: &str = "http://tauri.localhost/src/plugin-window/index.html";
const CAPTION: &str = r#"(() => {
  if(window!==window.top)return null;
  const main=location.href==='http://tauri.localhost/src/index.html'||location.href==='http://tauri.localhost/src/index.html?dkdsNativeOwner=1';
  if(!main&&location.href!=='http://tauri.localhost/src/plugin-window/index.html')return null;
  if(document.visibilityState!=='visible')return null;
  const caption=document.querySelector(main?'.topbar-primary':'#pluginWindowTitlebar');
  const selectors=main?['.brand-mark','.brand-full']:['#pluginWindowDragSpacer','#pluginWindowTitle'];
  const interactive='button,a,input,select,textarea,label,[tabindex],[contenteditable],[role="button"],[role="menuitem"],.window-commandbar,.menu-anchor';
  const points=[];
  for(const key of selectors){
   const all=document.querySelectorAll(key);
   if(all.length!==1)continue;
   const node=all[0];
   if(!caption?.contains(node)||node.closest(interactive))continue;
   const b=node.getBoundingClientRect();
   if(b.width<8||b.height<8)continue;
   for(const fraction of [.5,.25,.75]){
    const x=b.x+b.width*fraction,y=b.y+b.height*.5;
    if(x<2||y<2||x>innerWidth-2||y>innerHeight-2)continue;
    const item=document.elementFromPoint(x,y);
    if(item===node&&!item.closest(interactive))points.push({x,y});
   }
  }
  const vv=window.visualViewport;
  if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return null;
  return {points,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,focus:document.hasFocus()};
})()"#;

// Fixed hosted-only Pulse Parameters button, not a general control selector.
// It must be the unique exposed titlebar projection and currently closed.
const PULSE_PARAMETERS: &str = r#"(() => {
  if(window!==window.top||location.href!=='http://tauri.localhost/src/plugin-window/index.html'||
     document.visibilityState!=='visible'||window.DKDSPlugins?.activities?.active?.()!=='pulse-sampler-tool')return null;
  const rows=document.querySelectorAll('#pluginWindowWorkspaceNav button[data-action-id="workspace-prime:parameters"][data-dkds-presentation-surface-id="parameters"][data-dkds-window-action-kind="core-prime"]');
  if(rows.length!==1)return null;
  const button=rows[0];
  if(button.disabled||button.getAttribute('aria-pressed')==='true'||button.closest('[hidden],[inert],[aria-hidden="true"]'))return null;
  const b=button.getBoundingClientRect(),points=[];
  if(b.width<8||b.height<8)return null;
  for(const fraction of [.5,.25,.75]){
    const x=b.x+b.width*fraction,y=b.y+b.height*.5;
    if(x<2||y<2||x>innerWidth-2||y>innerHeight-2)continue;
    const hit=document.elementFromPoint(x,y);
    if(hit&&(hit===button||button.contains(hit)))points.push({x,y});
  }
  const vv=window.visualViewport;
  if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return null;
  return {points,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,focus:document.hasFocus()};
})()"#;

// Exact hosted signed Pulse synthetic extraction/copy targets. The copy
// button is clickable only after the real result table holds the fixture's
// two rows. No selector, source data or text comes from IPC.
macro_rules! pulse_unit_witness {
    ($id:literal,$copy:literal) => {concat!(r#"(() => {
      const action='"#,$id,r#"',copy="#,$copy,r#";
      if(window!==window.top||location.href!=='http://tauri.localhost/src/plugin-window/index.html'||
        document.visibilityState!=='visible'||window.DKDSPlugins?.activities?.active?.()!=='pulse-sampler-tool')return null;
      const roots=document.querySelectorAll('#pulseSamplerToolPage');
      const rows=document.querySelectorAll('[data-action-id="'+action+'"]');
      if(roots.length!==1||rows.length!==1)return null;
      const root=roots[0],button=rows[0];
      if(!root.contains(button)||!button.matches('button[data-dkds-unit-template="action-v2"]')||
        button.disabled||button.closest('[hidden],[inert],[aria-hidden="true"]'))return null;
      if(copy){
        if(button.getAttribute('data-dkds-native-copy')!=='clipboard')return null;
        const expected='#\tRead Voltage (V)\tRead Current (A)\n1\t0\t2\n2\t0\t4';
        const tables=[...root.querySelectorAll('table[data-dkds-table-managed="1"]')].filter(table=>{
          const head=[...table.querySelectorAll('thead tr:first-child > th')];
          if(head.length!==3||head[1].textContent.trim()!=='Read Voltage (V)'||head[2].textContent.trim()!=='Read Current (A)')return false;
          const body=[...table.querySelectorAll('tbody > tr')];
          if(body.length!==2)return false;
          return [head.map(h=>h.textContent.replace(/[▲▼↕]/g,'').trim()).join('\t'),...body.map(row=>[...row.children].map(cell=>cell.textContent.trim()).join('\t'))].join('\n')===expected;
        });
        if(tables.length!==1)return null;
      }
      button.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      const b=button.getBoundingClientRect(),points=[];
      if(b.width<8||b.height<8)return null;
      for(const fraction of [.5,.25,.75]){
        const x=b.x+b.width*fraction,y=b.y+b.height*.5;
        if(x<2||y<2||x>innerWidth-2||y>innerHeight-2)continue;
        const hit=document.elementFromPoint(x,y);
        if(hit&&(hit===button||button.contains(hit)))points.push({x,y});
      }
      const vv=window.visualViewport;
      if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return null;
      return {points,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,focus:document.hasFocus()};
    })()"#)};
}
const PULSE_EXTRACT:&str=pulse_unit_witness!("extract","false");
const PULSE_COPY_RESULT:&str=pulse_unit_witness!("copyResult","true");

// Closed diagnostics only for the known synthetic signed-copy fixture.
// Never return any field value, result cell, DOM label, or status text.
const PULSE_COPY_DIAGNOSTIC:&str=r#"(() => {
  if(window!==window.top||location.href!=='http://tauri.localhost/src/plugin-window/index.html'||
      window.DKDSPlugins?.activities?.active?.()!=='pulse-sampler-tool')return null;
  const roots=document.querySelectorAll('#pulseSamplerToolPage');
  if(roots.length!==1)return null;
  const root=roots[0],field=(zh,en)=>{
    const rows=[...root.querySelectorAll('label.dkds-field-label')].filter(l=>l.textContent===zh||l.textContent===en);
    return rows.length===1?rows[0].control:null;
  };
  const tables=[...root.querySelectorAll('table[data-dkds-table-managed="1"]')].filter(table=>{
    const head=[...table.querySelectorAll('thead tr:first-child > th')];
    return head.map(h=>h.dataset.columnKey).join(',')==='index,x,y';
  });
  const table=tables.length===1?tables[0]:null;
  const clean=node=>node.textContent.replace(/[▲▼↕]/g,'').trim();
  const head=table?[...table.querySelectorAll('thead tr:first-child > th')].map(clean):[];
  const rows=table?[...table.querySelectorAll('tbody > tr')]:[];
  const status=document.querySelector('#statusBarMessage')?.textContent||'';
  let code='other';
  if(/提取完成|Done: matched/i.test(status))code='extracted';
  else if(/正在后台提取|Extracting/i.test(status))code='extracting';
  else if(/请先导入并分配|Import and assign/i.test(status))code='no-source';
  else if(/剔除点过多|trim.*many/i.test(status))code='trim';
  else if(/边界|boundary|pulse edges/i.test(status))code='boundary';
  else if(/Core Task Runner|task.*unavailable|not.*registered.*task/i.test(status))code='task-unavailable';
  else if(/任务|task|worker/i.test(status))code='task-error';
  else if(/已就绪|ready/i.test(status))code='ready';
  return {source:field('工程数据','Project data')?.value==='signed-pulse-copy-synthetic',
    time:field('Time 列','Time column')?.value==='t',current:field('Current 列','Current column')?.value==='I',
    trimLeft:field('前剔除点','Points cut in front')?.value==='0',trimRight:field('后剔除点','Points cut at end')?.value==='0',
    table:!!table,rows:Math.min(3,rows.length),header:head.join('\t')==='#\tRead Voltage (V)\tRead Current (A)',
    values:rows.length===2&&rows.map(row=>[...row.children].map(clean).join('\t')).join('\n')==='1\t0\t2\n2\t0\t4',status:code};
})()"#;

#[derive(Deserialize,serde::Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct PulseCopyDiagnostic {
    source:bool,time:bool,current:bool,trim_left:bool,trim_right:bool,table:bool,rows:u8,header:bool,values:bool,status:PulseCopyStatus,
}
#[derive(Deserialize,serde::Serialize)]
#[serde(rename_all="kebab-case")]
enum PulseCopyStatus { Extracted, Extracting, NoSource, Trim, Boundary, TaskUnavailable, TaskError, Ready, Other }
async fn pulse_copy_diagnostic(window:&WebviewWindow)->Result<Value,String>{
    if !route(window,"pulse-sampler-tool"){return Err("Pulse diagnostic owner changed".into());}
    let (tx,rx)=tokio::sync::oneshot::channel();
    window.with_webview(move|platform|{
        let Ok(core)=(unsafe{platform.controller().CoreWebView2()})else{return;};
        if !exact_source(&core,CHILD){return;}
        let current=core.clone();
        let handler=ExecuteScriptCompletedHandler::create(Box::new(move|status,text|{
            let value=if status.is_ok()&&exact_source(&current,CHILD)&&text.len()<=1024{
                serde_json::from_str::<PulseCopyDiagnostic>(&text).ok().filter(|row|row.rows<=3)
            }else{None};
            let _=tx.send(value);Ok(())
        }));
        let script=CoTaskMemPWSTR::from(PULSE_COPY_DIAGNOSTIC);
        unsafe{let _=core.ExecuteScript(*script.as_ref().as_pcwstr(),&handler);}
    }).map_err(|_|"Pulse diagnostic dispatch failed")?;
    let value=tokio::time::timeout(Duration::from_millis(900),rx).await.map_err(|_|"Pulse diagnostic timed out")?
        .map_err(|_|"Pulse diagnostic unavailable")?.ok_or("Pulse diagnostic invalid")?;
    serde_json::to_value(value).map_err(|_|"Pulse diagnostic invalid".into())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CssPoint {
    x: f64,
    y: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Caption {
    points: Vec<CssPoint>,
    width: f64,
    height: f64,
    dpr: f64,
    focus: bool,
}

fn is_own(hwnd: HWND) -> bool {
    if hwnd.is_invalid() {
        return false;
    }
    let mut pid = 0;
    // PID is compared locally; it is not included in logs or the reply.
    (unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) != 0 }) && pid == std::process::id()
}
fn owned_root(hwnd: HWND) -> bool {
    is_own(hwnd)
        && unsafe {
            IsWindow(Some(hwnd)).as_bool()
                && IsWindowVisible(hwnd).as_bool()
                && !IsIconic(hwnd).as_bool()
                && GetAncestor(hwnd, GA_ROOT) == hwnd
        }
}
fn main_route() -> &'static str {
    if crate::lan_project_native::presentation_fixture_selected() {
        crate::lan_project_native::TARGET
    } else { MAIN }
}
fn route(window: &WebviewWindow, role: &str) -> bool {
    window
        .url()
        .ok()
        .is_some_and(|url| url.as_str() == if role == "main" { main_route() } else { CHILD })
}
fn read_focus(app: &AppHandle, target: &WebviewWindow) -> Value {
    let foreground = unsafe { GetForegroundWindow() };
    let target_hwnd = target.hwnd().ok();
    let mut windows=app.webview_windows().into_iter().map(|(label,w)|{
        let hwnd=w.hwnd().ok();
        let role=if label=="main"{"main"}else if label==target.label(){"target-child"}else{"other-child"};
        json!({"role":role,"target":label==target.label(),"osForeground":hwnd==Some(foreground)&&!foreground.is_invalid(),
         "ownRoot":hwnd.is_some_and(owned_root),"tauriFocused":w.is_focused().ok(),"visible":w.is_visible().ok(),
         "minimized":w.is_minimized().ok()})
    }).collect::<Vec<_>>();
    windows.sort_by_key(|w| w["role"].as_str().unwrap_or_default().to_string());
    json!({"anyForeground":!foreground.is_invalid(),"foregroundOwned":is_own(foreground),
        "targetForeground":target_hwnd==Some(foreground)&&!foreground.is_invalid(),"windows":windows})
}
async fn caption(window: &WebviewWindow, role: &str) -> Option<Caption> {
    if !route(window, role) {
        return None;
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    let expected = if role == "main" { main_route() } else { CHILD };
    window
        .with_webview(move |platform| {
            let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
                return;
            };
            let mut raw = PWSTR::null();
            if unsafe { core.Source(&mut raw) }.is_err()
                || CoTaskMemPWSTR::from(raw).to_string() != expected
            {
                return;
            }
            let handler = ExecuteScriptCompletedHandler::create(Box::new(move |status, text| {
                let result = if status.is_ok() && text.len() <= 2048 {
                    serde_json::from_str::<Caption>(&text).ok()
                } else {
                    None
                };
                let _ = tx.send(result);
                Ok(())
            }));
            let script = CoTaskMemPWSTR::from(CAPTION);
            unsafe {
                let _ = core.ExecuteScript(*script.as_ref().as_pcwstr(), &handler);
            }
        })
        .ok()?;
    let result = tokio::time::timeout(Duration::from_millis(600), rx)
        .await
        .ok()?
        .ok()??;
    route(window, role).then_some(result)
}
struct DpiGuard(windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT);
impl Drop for DpiGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = SetThreadDpiAwarenessContext(self.0);
        }
    }
}
fn confirmed_hit(hwnd: HWND, pt: POINT) -> bool {
    owned_root(hwnd) && unsafe { GetAncestor(WindowFromPoint(pt), GA_ROOT) == hwnd }
}
fn click(hwnd: HWND, c: Caption) -> Result<(), String> {
    if !owned_root(hwnd)
        || !(0.8..=3.0).contains(&c.dpr)
        || !(320.0..=4000.0).contains(&c.width)
        || !(200.0..=4000.0).contains(&c.height)
        || c.points.is_empty()
        || c.points.len() > 6
    {
        return Err("invalid owned caption geometry".into());
    }
    let prior = unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    if prior.is_invalid() {
        return Err("physical DPI mapping unavailable".into());
    }
    let _dpi = DpiGuard(prior);
    let mut rect = RECT::default();
    unsafe {
        GetClientRect(hwnd, &mut rect).map_err(|_| "native client rectangle unavailable")?;
    }
    let dpi = unsafe { GetDpiForWindow(hwnd) } as f64 / 96.0;
    if (dpi - c.dpr).abs() > 0.02
        || (f64::from(rect.right - rect.left) - c.width * c.dpr).abs() >= 8.0
        || (f64::from(rect.bottom - rect.top) - c.height * c.dpr).abs() >= 8.0
    {
        return Err("DOM/Win32 client or DPI mismatch".into());
    }
    let pt = c
        .points
        .into_iter()
        .filter_map(|p| {
            if !(2.0..=(c.width - 2.0)).contains(&p.x) || !(2.0..=(c.height - 2.0)).contains(&p.y) {
                return None;
            }
            let mut pt = POINT {
                x: (p.x * c.dpr).round() as i32,
                y: (p.y * c.dpr).round() as i32,
            };
            (unsafe { ClientToScreen(hwnd, &mut pt).as_bool() } && confirmed_hit(hwnd, pt))
                .then_some(pt)
        })
        .next()
        .ok_or("verified neutral titlebar is not physically exposed")?;
    unsafe {
        SetCursorPos(pt.x, pt.y).map_err(|_| "cursor move failed")?;
    }
    if !confirmed_hit(hwnd, pt) {
        return Err("physical titlebar target moved before SendInput".into());
    }
    let inputs = [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP].map(|flag| INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dwFlags: flag,
                ..Default::default()
            },
        },
    });
    if unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) } != 2 {
        return Err("SendInput did not submit exactly the native click pair".into());
    }
    Ok(())
}

async fn click_current_caption(
    window: &WebviewWindow,
    role: &str,
    expected_handle: isize,
    script_source: &'static str,
) -> Result<(), String> {
    if !route(window, role) || window.hwnd().ok().map(|h| h.0 as isize) != Some(expected_handle) {
        return Err("Target document or HWND changed before native click".into());
    }
    let expected = if role == "main" { main_route() } else { CHILD };
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |platform| {
            if tx.is_closed() {
                return;
            }
            let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
                return;
            };
            if !exact_source(&core, expected) {
                return;
            }
            let current = core.clone();
            let handler = ExecuteScriptCompletedHandler::create(Box::new(move |status, text| {
                // Only the fixed compiled DOM proof, no caller-provided selector
                // or coordinate. Re-attest current native source on completion.
                if tx.is_closed() {
                    return Ok(());
                }
                let receipt = (|| {
                    if !status.is_ok() || !exact_source(&current, expected) || text.len() > 2048 {
                        return Err("Native document changed during caption proof".into());
                    }
                    let css = serde_json::from_str::<Caption>(&text)
                        .map_err(|_| "Fixed neutral caption unavailable")?;
                    click(HWND(expected_handle as _), css)
                })();
                let _ = tx.send(receipt);
                Ok(())
            }));
            let script = CoTaskMemPWSTR::from(script_source);
            unsafe {
                let _ = core.ExecuteScript(*script.as_ref().as_pcwstr(), &handler);
            }
        })
        .map_err(|_| "Dispatch exact WebView2 caption proof failed")?;
    tokio::time::timeout(Duration::from_millis(700), rx)
        .await
        .map_err(|_| "Native caption proof timed out")?
        .map_err(|_| "Exact caption was no longer available")?
}

fn exact_source(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    expected: &str,
) -> bool {
    let mut raw = PWSTR::null();
    (unsafe { core.Source(&mut raw) }).is_ok() && CoTaskMemPWSTR::from(raw).to_string() == expected
}

pub(crate) async fn run(app: &AppHandle, role: &str) -> Result<Value, String> {
    let phase = std::env::var("DKDS_TOP_QA_PHASE").ok();
    let presentation_selected = cfg!(feature = "experimental-top")
        && ((crate::lan_project_native::presentation_fixture_selected()
            && crate::lan_project_native::selected())
            || crate::activity_standard_owner::selected());
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("DKDS_TOP_FOCUS_RUNNER").as_deref() != Ok("github-hosted")
        || app.config().identifier != "com.dk.datastudio.tauripreview"
        || !focus_policy::allowed(phase.as_deref(), role, presentation_selected)
    {
        return Err("Hosted observation/presentation focus fixture only".into());
    }
    let pulse_action=matches!(role,"pulse-sampler-parameters"|"pulse-sampler-extract"|"pulse-sampler-copy-result"|"pulse-sampler-copy-diagnostic");
    let target_role=if pulse_action{"pulse-sampler-tool"}else{role};
    let script_source=match role{
        "pulse-sampler-parameters"=>PULSE_PARAMETERS,
        "pulse-sampler-extract"=>PULSE_EXTRACT,
        "pulse-sampler-copy-result"=>PULSE_COPY_RESULT,
        _=>CAPTION,
    };
    let target = crate::activity_windows::focus_fixture_window(app, target_role)
        .ok_or("No unique owned Ready caption target")?;
    if role=="pulse-sampler-copy-diagnostic"{return pulse_copy_diagnostic(&target).await;}
    let before = read_focus(app, &target);
    let css = caption(&target, target_role).await;
    eprintln!(
        "DKDS native focus witness {role} before {before}, documentFocus={:?}, verifiedCaption={}",
        css.as_ref().map(|c| c.focus),
        css.as_ref().map_or(0, |c| c.points.len())
    );
    let clicked_handle = {
        let hwnd = target.hwnd().map_err(|_| "owned HWND unavailable")?;
        let matches = app
            .webview_windows()
            .values()
            .filter(|w| w.hwnd().ok() == Some(hwnd))
            .count();
        if matches != 1 || !route(&target, role) {
            return Err("Target is no longer unique owned caption".into());
        }
        hwnd.0 as isize
    };
    let mut click_error = None;
    for attempt in 0..8 {
        let Some(current) = crate::activity_windows::focus_fixture_window(app, target_role) else {
            click_error = Some("No longer one Ready caption target".to_string());
            break;
        };
        if current.label() != target.label()
            || current.hwnd().ok().map(|h| h.0 as isize) != Some(clicked_handle)
        {
            click_error = Some("Native caption identity changed".to_string());
            break;
        }
        match click_current_caption(&current, target_role, clicked_handle,script_source).await {
            Ok(()) => {
                click_error = None;
                break;
            }
            Err(err) => {
                // Real supported open/reuse is asynchronous and z-order can
                // settle after Ready. Only retry known *pre-input* occlusion.
                let wait =
                    err == "verified neutral titlebar is not physically exposed" && attempt < 7;
                click_error = Some(err);
                if !wait {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(120)).await;
            }
        }
    }
    if let Some(error) = click_error {
        let after = read_focus(app, &target);
        return Err(format!(
            "Native click withheld for {role}: {error}; Win32/Tauri {after}"
        ));
    }
    for _ in 0..15 {
        tokio::time::sleep(Duration::from_millis(90)).await;
        let foreground_matches = {
            let hwnd = unsafe { GetForegroundWindow() };
            hwnd.0 as isize == clicked_handle && owned_root(hwnd)
        };
        if !foreground_matches {
            continue;
        }
        if caption(&target, target_role).await.is_some_and(|c| c.focus) {
            let after = read_focus(app, &target);
            if after["targetForeground"] != true {
                continue;
            }
            eprintln!("DKDS native focus witness {role} after {after}, documentFocus=true");
            // Do not turn the fixture witness into a substitute for the real
            // production observation predicate: JavaScript calls that next.
            return Ok(json!({"foreground":true,"documentFocus":true}));
        }
    }
    let after = read_focus(app, &target);
    Err(format!(
        "Native focus witness {role} did not acquire Win32 and DOM focus: {after}"
    ))
}
