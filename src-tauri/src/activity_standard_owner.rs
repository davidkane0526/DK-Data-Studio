// Narrow Standard main-window attestation for a single presentation action.
// No LAN server, sharing grant, plugin IPC, project data or renderer-owned authority.
use serde::Deserialize;

pub(crate) const TARGET: &str = "http://tauri.localhost/src/index.html";

// The released Windows preview already builds with experimental-top to
// support dedicated windows. Standard presentation needs no launch-time
// opt-in after native attestation; it is unavailable in builds without TOP,
// and the independently selected LAN route keeps its separate opt-in.
#[cfg(any(windows, test))]
fn standard_selected(top_enabled: bool, lan_selected: bool) -> bool {
    top_enabled && !lan_selected
}

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Document {
    navigation: u64,
    token: [u8; 16],
}
#[derive(Default)]
pub(crate) struct Navigation {
    pending: Option<u64>,
    document: Option<Document>,
    last_mount: Option<CoreMount>,
}
impl Navigation {
    fn clear(&mut self) { *self=Self::default(); }
    fn start(&mut self,id:u64,exact:bool) {
        self.clear();
        self.pending=(exact&&id!=0).then_some(id);
    }
    fn finish(&mut self,id:u64,exact:bool,success:bool,token:Option<[u8;16]>)->bool {
        if self.pending!=Some(id){return false;}
        self.clear();
        if !exact||!success{return false;}
        self.document=token.map(|token|Document{navigation:id,token});
        self.document.is_some()
    }
    fn scope(&mut self,document:&Document,mount:CoreMount)->Option<ObservationOwner>{
        if self.document.as_ref()!=Some(document)|| self.last_mount.as_ref().is_some_and(|prior|
            prior.mount>mount.mount||(prior.mount==mount.mount&&prior!=&mount)) {return None;}
        self.last_mount=Some(mount.clone());
        Some(ObservationOwner(document.clone(),mount))
    }
}

#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct CoreMount {
    project_id: String,
    tab_id: String,
    mount: u64,
}
impl CoreMount {
    fn matches(&self,project:&str,tab:&str)->bool{
        self.mount>0 && self.project_id==project && self.tab_id==tab
            && [project,tab].iter().all(|v|!v.is_empty()&&v.len()<=128&&!v.chars().any(char::is_control))
    }
}
#[derive(Clone,PartialEq,Eq)]
pub(crate) struct ObservationOwner(Document,CoreMount);
impl ObservationOwner {
    pub(crate) fn presentation_generation(&self)->(String,u64){
        let token=self.0.token.iter().map(|b|format!("{b:02x}")).collect();
        (token,self.1.mount)
    }
}

#[cfg(windows)]
pub(crate) use native::{Owner,read,retire,selected,start};

#[cfg(windows)]
mod native {
    use super::*;
    use std::{cell::RefCell,sync::{Arc,Mutex},time::Duration};
    use tauri::{AppHandle,Manager,WebviewWindow};
    use webview2_com::{
        AddScriptToExecuteOnDocumentCreatedCompletedHandler, CoTaskMemPWSTR, ExecuteScriptCompletedHandler,
        NavigationCompletedEventHandler,NavigationStartingEventHandler,
        Microsoft::Web::WebView2::Win32::ICoreWebView2,
    };
    use windows::core::{BOOL, PWSTR};

    const MARK: &str = r#"(()=>{if(window===window.top&&location.href==='http://tauri.localhost/src/index.html')Object.defineProperty(window,'__DKDSStandardPresentationMount',{value:true});})()"#;
    const READ: &str = "window.__DKDSReadStandardPresentationMount?.()??null";
    #[derive(Default)]
    pub(crate) struct Owner(Arc<Mutex<Navigation>>);
    struct Observer{core:ICoreWebView2,start:i64,finish:i64}
    impl Drop for Observer {
        fn drop(&mut self){
            unsafe{
                let _=self.core.remove_NavigationStarting(self.start);
                let _=self.core.remove_NavigationCompleted(self.finish);
            }
        }
    }
    thread_local!{static OBSERVER:RefCell<Option<Observer>>=const{RefCell::new(None)};}

    pub(crate) fn selected()->bool {
        standard_selected(cfg!(feature="experimental-top"), crate::lan_project_native::selected())
    }
    fn clear(nav:&Arc<Mutex<Navigation>>){
        if let Ok(mut slot)=nav.lock(){slot.clear();}
    }
    fn navigate(core:&ICoreWebView2)->windows::core::Result<()> {
        let url=CoTaskMemPWSTR::from(TARGET);
        unsafe{core.Navigate(*url.as_ref().as_pcwstr())}
    }
    pub(crate) fn start(app:&AppHandle)->tauri::Result<()>{
        let main=app.get_webview_window("main").ok_or(tauri::Error::WindowNotFound)?;
        let nav=app.state::<Owner>().0.clone();
        main.with_webview(move|platform|{
            let result=(||->windows::core::Result<()>{
                let core=unsafe{platform.controller().CoreWebView2()?};
                let mut raw=PWSTR::null();
                unsafe{core.Source(&mut raw)?;}
                if !matches!(CoTaskMemPWSTR::from(raw).to_string().as_str(),""|"about:blank"){
                    return Err(windows::core::Error::from_hresult(windows::core::HRESULT(0x80004005u32 as i32)));
                }
                let starting=nav.clone();
                let on_start=NavigationStartingEventHandler::create(Box::new(move|_,args|{
                    clear(&starting); // Metadata error must revoke the old generation.
                    let Some(args)=args else{return Ok(());};
                    let (mut id,mut uri)=(0,PWSTR::null());
                    unsafe{args.NavigationId(&mut id)?;args.Uri(&mut uri)?;}
                    if let Ok(mut slot)=starting.lock(){slot.start(id,CoTaskMemPWSTR::from(uri).to_string()==TARGET);}
                    Ok(())
                }));
                let completing=nav.clone();
                let on_finish=NavigationCompletedEventHandler::create(Box::new(move|sender,args|{
                    let (Some(sender),Some(args))=(sender,args) else{clear(&completing);return Ok(());};
                    let (mut id,mut success,mut raw)=(0,BOOL(0),PWSTR::null());
                    let meta=(||->windows::core::Result<()>{
                        unsafe{args.NavigationId(&mut id)?;args.IsSuccess(&mut success)?;sender.Source(&mut raw)?;}
                        Ok(())
                    })();
                    if let Err(error)=meta{clear(&completing);return Err(error);}
                    let exact=CoTaskMemPWSTR::from(raw).to_string()==TARGET;
                    let mut token=[0u8;16];
                    let nonce=(exact&&success.as_bool()&&getrandom::fill(&mut token).is_ok()).then_some(token);
                    if let Ok(mut slot)=completing.lock(){
                        if slot.finish(id,exact,success.as_bool(),nonce){
                            crate::startup_trace::mark("standard-presentation-document-attested");
                        }
                    }
                    Ok(())
                }));
                let (mut start,mut finish)=(0,0);
                unsafe{core.add_NavigationStarting(&on_start,&mut start)?;}
                if let Err(error)=unsafe{core.add_NavigationCompleted(&on_finish,&mut finish)}{
                    unsafe{let _=core.remove_NavigationStarting(start);}
                    return Err(error);
                }
                OBSERVER.with(|slot|slot.replace(Some(Observer{core:core.clone(),start,finish})));
                let next=core.clone();
                let done=AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move|_,_|navigate(&next)));
                let script=CoTaskMemPWSTR::from(MARK);
                unsafe{core.AddScriptToExecuteOnDocumentCreated(*script.as_ref().as_pcwstr(),&done)}
            })();
            if result.is_err(){
                clear(&nav);
                OBSERVER.with(|slot|drop(slot.take()));
                // Startup recovers without any presentation capability.
                if let Ok(core)=unsafe{platform.controller().CoreWebView2()} {let _=navigate(&core);}
            }
        })
    }
    pub(crate) fn retire(app:&AppHandle){
        clear(&app.state::<Owner>().0);
        OBSERVER.with(|slot|drop(slot.take()));
    }
    pub(crate) async fn read(main:&WebviewWindow,project:&str,tab:&str)->Option<ObservationOwner>{
        if !selected()||main.label()!="main"||main.url().ok()?.as_str()!=TARGET{return None;}
        let nav=main.app_handle().state::<Owner>().0.clone();
        let initial=nav.lock().ok()?.document.clone()?;
        let expected=initial.clone();let before=nav.clone();
        let (send,receive)=tokio::sync::oneshot::channel();
        main.with_webview(move|platform|{
            if !before.lock().is_ok_and(|slot|slot.document.as_ref()==Some(&expected)){return;}
            let Ok(core)=(unsafe{platform.controller().CoreWebView2()}) else{return;};
            let mut raw=PWSTR::null();
            if unsafe{core.Source(&mut raw)}.is_err()||CoTaskMemPWSTR::from(raw).to_string()!=TARGET{return;}
            let script=CoTaskMemPWSTR::from(READ);
            let completion=core.clone();
            let done=ExecuteScriptCompletedHandler::create(Box::new(move|status,json|{
                let mut source=PWSTR::null();
                let exact=unsafe{completion.Source(&mut source)}.is_ok()
                    && CoTaskMemPWSTR::from(source).to_string()==TARGET;
                let _=send.send(if exact&&status.is_ok()&&json.len()<1024{
                    serde_json::from_str::<CoreMount>(&json).ok()
                }else{None});
                Ok(())
            }));
            unsafe{let _=core.ExecuteScript(*script.as_ref().as_pcwstr(),&done);}
        }).ok()?;
        let scope=tokio::time::timeout(Duration::from_millis(350),receive).await.ok()?.ok().flatten()?;
        if main.url().ok()?.as_str()!=TARGET||!scope.matches(project,tab){return None;}
        let mut state=nav.lock().ok()?;
        state.scope(&initial,scope)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normal_top_build_uses_standard_owner_without_broadening_other_routes(){
        assert!(standard_selected(true,false));
        assert!(!standard_selected(true,true));
        assert!(!standard_selected(false,false));
        assert!(!standard_selected(false,true));
    }
    #[test]
    fn later_navigation_cannot_take_an_older_completion_or_generation(){
        let mut nav=Navigation::default();
        nav.start(1,true);nav.start(2,true);
        assert!(!nav.finish(1,true,true,Some([1;16])));
        assert!(nav.finish(2,true,true,Some([2;16])));
        nav.start(3,false);
        assert!(nav.document.is_none());
        assert!(!nav.finish(3,true,true,Some([3;16])));
    }
    #[test]
    fn bad_success_source_rng_or_mount_never_attests(){
        for (exact,success,token) in [(false,true,Some([1;16])),(true,false,Some([1;16])),(true,true,None)]{
            let mut nav=Navigation::default();nav.start(1,true);
            assert!(!nav.finish(1,exact,success,token));assert!(nav.document.is_none());
        }
        let valid=CoreMount{project_id:"a".into(),tab_id:"b".into(),mount:1};
        assert!(valid.matches("a","b")&&!valid.matches("a","sibling"));
        let remounted=CoreMount{mount:3,..valid.clone()};
        assert_ne!(valid.mount,remounted.mount);
        let mut nav=Navigation::default();nav.start(4,true);assert!(nav.finish(4,true,true,Some([4;16])));
        let doc=nav.document.clone().unwrap();
        assert!(nav.scope(&doc,remounted.clone()).is_some());
        assert!(nav.scope(&doc,valid.clone()).is_none());
        assert!(nav.scope(&doc,CoreMount{project_id:"other".into(),..remounted}).is_none());
        nav.clear();assert!(nav.scope(&doc,valid.clone()).is_none());
        assert!(!CoreMount{mount:0,..valid}.matches("a","b"));
    }
}
