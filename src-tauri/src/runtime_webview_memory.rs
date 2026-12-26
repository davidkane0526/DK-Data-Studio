// Read-only attribution to renderer processes whose entire active frame root set
// belongs to actual this-process Tauri webviews. WebView2 groups may be shared;
// browser, GPU, utility, spare renderers, and ambiguous/shared frames are not
// application-private and never enter the displayed subtotal. No profile changes,
// process enumeration, browser debug API, or renderer-supplied PID.
use std::{collections::{BTreeMap,BTreeSet},os::windows::io::{AsRawHandle,FromRawHandle,OwnedHandle},time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
use tauri::{AppHandle,Manager,WebviewWindow};
use tokio::sync::oneshot;
use webview2_com::{GetProcessExtendedInfosCompletedHandler,Microsoft::Web::WebView2::Win32::*};
use windows::core::{BOOL,Interface};
use windows_sys::Win32::{Foundation::FILETIME,System::Threading::{GetProcessId,GetProcessTimes,OpenProcess,QueryFullProcessImageNameW,WaitForSingleObject,PROCESS_QUERY_LIMITED_INFORMATION}};

const MAX_WINDOWS:usize=24;
const MAX_PROCESSES:u32=96;
const MAX_FRAMES:usize=96;
const NO_SIGNAL:u32=258;
const WAIT_ACCESS:u32=0x0010_0000; // SYNCHRONIZE, no write or process control access.

type OwnerMap=BTreeMap<String,(u32,u32)>; // browser process, actual main frame
type Group=BTreeMap<u32,BTreeSet<u32>>; // renderer PID -> primary frame roots
type Groups=BTreeMap<u32,Group>; // browser PID -> its current renderer snapshot
type Counters=serde_json::Value;
#[cfg(feature="owned-memory-proof")]
fn proof_mark(stage:&'static str){crate::startup_trace::mark(stage);}


#[derive(Default)]
pub(super) struct MemoryCadence(std::sync::Mutex<Option<Instant>>);
impl MemoryCadence{
    pub(super) fn permit(&self)->bool{
        let Ok(mut last)=self.0.lock() else{return false;};
        if last.is_some_and(|time|time.elapsed()<Duration::from_millis(1200)){return false;}
        *last=Some(Instant::now());true
    }
}

fn owner(platform:&tauri::webview::PlatformWebview)->Option<(u32,u32)>{
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-owner-core");
    let core=unsafe{platform.controller().CoreWebView2().ok()?};
    let mut browser=0;
    unsafe{core.BrowserProcessId(&mut browser).ok()?};
    let mut frame=0;
    unsafe{core.cast::<ICoreWebView2_20>().ok()?.FrameId(&mut frame).ok()?};
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-owner-frame");
    (browser!=0&&frame!=0).then_some((browser,frame))
}
async fn owners(app:&AppHandle)->Option<OwnerMap>{
    let windows=app.webview_windows();
    if windows.is_empty()||windows.len()>MAX_WINDOWS||!windows.contains_key("main"){return None;}
    let mut pending=Vec::with_capacity(windows.len());
    for (label,win) in windows{
        let (tx,rx)=oneshot::channel();
        win.with_webview(move|platform|{let _=tx.send(owner(&platform));}).ok()?;
        pending.push((label,rx));
    }
    let mut map=OwnerMap::new();let mut unique=BTreeSet::new();
    for (label,rx) in pending{
        let id=rx.await.ok()??;
        if !unique.insert(id){return None;}
        map.insert(label,id);
    }
    Some(map)
}
// Only known WebView frame kinds can lead to a primary frame. Zero IDs,
// missing parent, cycles and overlarge graphs are ineligible rather than guessed.
fn root_frame(mut frame:ICoreWebView2FrameInfo)->Option<u32>{
    let mut seen=BTreeSet::new();
    // Preserve each borrowed frame's COM owner while following parent info.
    let mut chain=Vec::new();
    for _ in 0..12{
        let info=frame.cast::<ICoreWebView2FrameInfo2>().ok()?;
        proof_mark("owned-memory-frame-cast-ok");
        let mut id=0;let mut kind=COREWEBVIEW2_FRAME_KIND::default();
        unsafe{info.FrameId(&mut id).ok()?;}
        proof_mark("owned-memory-frame-id-ok");
        unsafe{info.FrameKind(&mut kind).ok()?;}
        proof_mark("owned-memory-frame-kind-ok");
        if id==0||!seen.insert(id){return None;}
        if kind==COREWEBVIEW2_FRAME_KIND_MAIN_FRAME{return Some(id);}
        if !matches!(kind,COREWEBVIEW2_FRAME_KIND_IFRAME|COREWEBVIEW2_FRAME_KIND_EMBED|COREWEBVIEW2_FRAME_KIND_OBJECT){return None;}
        let parent=unsafe{info.ParentFrameInfo().ok()?};
        chain.push((frame,info));
        frame=parent;
    }
    None
}
fn read_group(rows:ICoreWebView2ProcessExtendedInfoCollection)->Option<Group>{
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-collection-count");
    let mut size=0;unsafe{rows.Count(&mut size).ok()?;}
    if size==0||size>MAX_PROCESSES{return None;}
    let mut group=Group::new();let mut pids=BTreeSet::new();
    for i in 0..size{
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-collection-row");
        let row=unsafe{rows.GetValueAtIndex(i).ok()?};
        let info=unsafe{row.ProcessInfo().ok()?};
        let mut kind=COREWEBVIEW2_PROCESS_KIND::default();let mut pid=0i32;
        unsafe{info.Kind(&mut kind).ok()?;info.ProcessId(&mut pid).ok()?;}
        let pid=u32::try_from(pid).ok()?;
        if pid==0||!pids.insert(pid){return None;}
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-collection-info");
        if kind!=COREWEBVIEW2_PROCESS_KIND_RENDERER{continue;}
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-collection-frame-start");
        // WebView2's native iterator may depend on its collection storage.
        // Keep the returned collection alive until after all iteration and
        // explicitly release the iterator first, rather than chaining a
        // temporary projected COM interface that is dropped immediately.
        let frame_infos=unsafe{row.AssociatedFrameInfos().ok()?};
        proof_mark("owned-memory-collection-associated-ok");
        let iter=unsafe{frame_infos.GetIterator().ok()?};
        proof_mark("owned-memory-collection-iterator-ok");
        let mut current=BOOL(0);unsafe{iter.HasCurrent(&mut current).ok()?;}
        proof_mark("owned-memory-collection-current-ok");
        let mut roots=BTreeSet::new();let mut count=0;
        while current.as_bool(){
            count+=1;if count>MAX_FRAMES{return None;}
            let frame=unsafe{iter.GetCurrent().ok()?};
            proof_mark("owned-memory-collection-get-frame-ok");
            roots.insert(root_frame(frame)?);
            proof_mark("owned-memory-collection-root-ok");
            unsafe{iter.MoveNext(&mut current).ok()?;}
            proof_mark("owned-memory-collection-next-ok");
        }
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-collection-frame-end");
        drop(iter);proof_mark("owned-memory-collection-iterator-drop-ok");
        drop(frame_infos);proof_mark("owned-memory-collection-release-ok");
        group.insert(pid,roots);
    }
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-collection-done");
    Some(group)
}
async fn snapshots(app:&AppHandle,owners:&OwnerMap)->Option<Groups>{
    let mut pending=Vec::new();let mut browsers=BTreeSet::new();
    for (label,&id) in owners{
        if !browsers.insert(id.0){continue;}
        let win=app.get_webview_window(label)?;
        let (tx,rx)=oneshot::channel();
        win.with_webview(move|platform|{
            if owner(&platform)!=Some(id){let _=tx.send(None);return;}
            let Ok(env)=platform.environment().cast::<ICoreWebView2Environment13>() else{let _=tx.send(None);return;};
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-snapshot-dispatch");
            let done=GetProcessExtendedInfosCompletedHandler::create(Box::new(move|status,rows|{
                let answer=if status.is_ok(){rows.and_then(read_group)}else{None};
                let _=tx.send(answer);Ok(())
            }));
            // Dropping the callback on a failed dispatch resolves the waiter;
            // the outer timeout also handles unsupported busy runtimes.
            let _=unsafe{env.GetProcessExtendedInfos(&done)};
        }).ok()?;
        pending.push((id.0,rx));
    }
    let mut result=Groups::new();
    for (browser,rx) in pending{result.insert(browser,rx.await.ok()??);}
    Some(result)
}
// Return only renderer processes with every active main-frame root owned by
// this native host and group. Shared same-UDF renderers, empty spare renderers,
// ambiguous PIDs and unknown groups never cause a native process query.
fn attributable(owners:&OwnerMap,groups:&Groups)->Option<BTreeSet<u32>>{
    let mut known:BTreeMap<u32,BTreeSet<u32>>=BTreeMap::new();
    for &(browser,root) in owners.values(){
        if browser==0||root==0||!known.entry(browser).or_default().insert(root){return None;}
    }
    if known.len()!=groups.len()||known.is_empty(){return None;}
    let mut candidates=BTreeSet::new();let mut pids=BTreeSet::new();
    for (&browser,roots) in &known{
        let mut witnessed=BTreeSet::new();
        for (&pid,frames) in groups.get(&browser)?{
            if pid==0||pid==std::process::id()||known.contains_key(&pid)||!pids.insert(pid)||pids.len()>MAX_PROCESSES as usize{return None;}
            witnessed.extend(frames.intersection(roots).copied());
            if !frames.is_empty()&&frames.is_subset(roots){candidates.insert(pid);}
        }
        if !roots.is_subset(&witnessed){return None;}
    }
    Some(candidates)
}
fn now_filetime()->Option<u64>{
    let since=SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
    116_444_736_000_000_000u64.checked_add(u64::try_from(since.as_nanos()/100).ok()?)
}
fn creation(handle:windows_sys::Win32::Foundation::HANDLE)->Option<u64>{
    let (mut start,mut exit,mut kernel,mut user):(FILETIME,FILETIME,FILETIME,FILETIME)=unsafe{std::mem::zeroed()};
    if unsafe{GetProcessTimes(handle,&mut start,&mut exit,&mut kernel,&mut user)}==0{return None;}
    Some(((start.dwHighDateTime as u64)<<32)|start.dwLowDateTime as u64)
}
struct ExactProcess{pid:u32,handle:OwnedHandle,created:u64}
impl ExactProcess{
    fn open(pid:u32,not_after:u64)->Option<Self>{
        let raw=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|WAIT_ACCESS,0,pid)};
        if raw.is_null(){return None;}
        let handle=unsafe{OwnedHandle::from_raw_handle(raw)};
        let created=creation(raw)?;
        if created>not_after||created==0{return None;}
        let mut name=[0u16;1024];let mut length=name.len() as u32;
        if unsafe{QueryFullProcessImageNameW(raw,0,name.as_mut_ptr(),&mut length)}==0{return None;}
        let name=String::from_utf16_lossy(name.get(..length as usize)?);
        if !name.rsplit(['\\','/']).next().is_some_and(|leaf|leaf.eq_ignore_ascii_case("msedgewebview2.exe")){return None;}
        let result=Self{pid,handle,created};
        result.live().then_some(result)
    }
    fn live(&self)->bool{
        let h=self.handle.as_raw_handle();
        (unsafe{GetProcessId(h)==self.pid&&WaitForSingleObject(h,0)==NO_SIGNAL})&&creation(h)==Some(self.created)
    }
    fn counters(&self)->Option<Counters>{
        if !self.live(){return None;}
        let row=super::memory_counters(self.handle.as_raw_handle()).ok()?;
        self.live().then_some(row)
    }
}
fn subset_result(mut host:Counters,rows:Vec<(u32,Counters)>)->Option<Counters>{
    if rows.is_empty(){return Some(host);}
    let mut private=host["memory"]["privateBytes"].as_u64()?;
    let mut working=host["memory"]["workingSetBytes"].as_u64()?;
    let components=host["components"].as_array_mut()?;
    for (pid,memory) in rows{
        private=private.checked_add(memory["privateBytes"].as_u64()?)?;
        working=working.checked_add(memory["workingSetBytes"].as_u64()?)?;
        components.push(serde_json::json!({
            "id":format!("tauri:renderer:{pid}"),"type":"renderer","pid":pid,"label":"WebView2 渲染进程",
            "privateBytes":memory["privateBytes"],"workingSetBytes":memory["workingSetBytes"],"peakWorkingSetBytes":memory["peakWorkingSetBytes"]
        }));
    }
    let count=components.len();host["memoryScope"]=serde_json::json!("owned-renderers");
    host["processCount"]=serde_json::json!(count);
    // Peaks occur at different times: do not sum them. Private bytes are
    // committed private bytes; working set can contain shared pages.
    host["memory"]=serde_json::json!({"privateBytes":private,"workingSetBytes":working});
    Some(host)
}
async fn sample(window:&WebviewWindow)->Option<Vec<(u32,Counters)>>{
    let app=window.app_handle();
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-sample-owner-start");
    let old_owners=owners(app).await?;
    let first_not_after=now_filetime()?;
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-sample-first-start");
    let first=snapshots(app,&old_owners).await?;
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-sample-attributable");
    let ids=attributable(&old_owners,&first)?;
    if ids.is_empty(){return None;}
    // Hold exact OS process handles across the second independent WebView
    // membership snapshot, rejecting a newly created/reused PID or any
    // process/frame changes. Native query is never driven by JS-supplied IDs.
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-sample-handles");
    let (opened,rows)=tauri::async_runtime::spawn_blocking(move||{
        let handles=ids.into_iter().map(|pid|ExactProcess::open(pid,first_not_after)).collect::<Option<Vec<_>>>()?;
        // The counter sample is bracketed by the two independent frame snapshots.
        let rows=handles.iter().map(|process|Some((process.pid,process.counters()?))).collect::<Option<Vec<_>>>()?;
        Some((handles,rows))
    }).await.ok()??;
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-sample-second-owner");
    let new_owners=owners(app).await?;
    if new_owners!=old_owners{return None;}
    #[cfg(feature="owned-memory-proof")] proof_mark("owned-memory-sample-second-snapshot");
    let second=snapshots(app,&new_owners).await?;
    if second!=first||owners(app).await?!=new_owners{return None;}
    crate::local_main(window).ok()?;
    tauri::async_runtime::spawn_blocking(move||opened.iter().all(ExactProcess::live).then_some(rows)).await.ok()?
}
pub(super) async fn owned_or_host(window:&WebviewWindow,host:Counters)->Counters{
    let Some(rows)=tokio::time::timeout(Duration::from_millis(900),sample(window)).await.ok().flatten() else{return host;};
    subset_result(host.clone(),rows).unwrap_or(host)
}
#[cfg(test)]
mod tests{
    use super::*;
    fn owners()->OwnerMap{BTreeMap::from([("main".into(),(900,101)),("child".into(),(900,102)),("other".into(),(901,201))])}
    fn frames(values:&[u32])->BTreeSet<u32>{values.iter().copied().collect()}
    #[test]
    fn only_exact_own_root_sets_and_never_shared_or_empty_renderer_are_attributed(){
        let own=owners();
        let g=Groups::from([
            (900,Group::from([(902,frames(&[101])),(903,frames(&[102,999])),(904,frames(&[])),(905,frames(&[999]))])),
            (901,Group::from([(906,frames(&[201])),(907,frames(&[555]))])),
        ]);
        assert_eq!(attributable(&own,&g),Some(BTreeSet::from([902,906])));
        let mut foreign=g.clone();foreign.get_mut(&901).unwrap().insert(902,frames(&[555]));
        assert_eq!(attributable(&own,&foreign),None);
        let mut missing=g.clone();missing.get_mut(&900).unwrap().remove(&902);
        assert_eq!(attributable(&own,&missing),None);
        let mut mixed=g.clone();mixed.get_mut(&900).unwrap().get_mut(&902).unwrap().insert(999);
        assert_eq!(attributable(&own,&mixed),Some(BTreeSet::from([906])));
    }
    #[test]
    fn scope_is_subtotal_only_and_aggregate_peak_is_not_faked(){
        let host=super::super::own_process().unwrap();let bytes=host["memory"]["privateBytes"].as_u64().unwrap();
        let next=subset_result(host,vec![(44,serde_json::json!({"privateBytes":123,"workingSetBytes":99,"peakWorkingSetBytes":999}))]).unwrap();
        assert_eq!(next["memoryScope"],"owned-renderers");
        assert_eq!(next["processCount"],2);assert_eq!(next["memory"]["privateBytes"],bytes+123);
        assert!(next["memory"].get("peakWorkingSetBytes").is_none());
    }
    #[test]
    fn poll_cadence_admits_only_one_sample_in_interval(){
        let cadence=MemoryCadence::default();assert!(cadence.permit());assert!(!cadence.permit());
    }
}

#[cfg(feature="owned-memory-proof")]
pub(super) async fn proof_frame_group(window:&WebviewWindow)->Option<serde_json::Value>{
    let app=window.app_handle();let owned=owners(app).await?;let all=snapshots(app,&owned).await?;
    let ids=attributable(&owned,&all)?;
    let mut frames=0;let mut mixed=0;let mut shared_candidates=BTreeSet::new();
    for (&browser,rows) in &all{
        let local:BTreeSet<_>=owned.values().filter(|(b,_)|*b==browser).map(|(_,f)|*f).collect();
        for (&pid,roots) in rows{
            frames+=roots.difference(&local).count();
            if !roots.is_disjoint(&local)&&!roots.is_subset(&local){mixed+=1;shared_candidates.insert(pid);}
        }
    }
    let own_browser=owned.get("main")?.0;
    Some(serde_json::json!({"browser":own_browser,"foreignFrames":frames,"mixedRenderers":mixed,
        "attributed":ids,"mixed":shared_candidates}))
}
