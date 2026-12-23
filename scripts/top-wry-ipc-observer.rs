// Hosted diagnostic only; copied into src-tauri/src by a disposable workflow.
// Observe exactly six already-existing Wry IPC routes. No request mutation,
// extra filters, payload/header inspection, remote data, or raw URI logging.
use std::{cell::RefCell,collections::BTreeMap,sync::{Mutex,atomic::{AtomicU64,Ordering}}};
use tracing::{Event,Metadata,Subscriber,field::{Field,Visit},span::{Attributes,Id,Record}};
const HANDLE:&str="wry::custom_protocol::handle";
const CALL:&str="wry::custom_protocol::call_handler";
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Route { Appearance,State,Bootstrap,Ready,MainChrome,MainMode }
impl Route {
 fn from_uri(value:&str)->Option<Self>{
   match value {
    "http://ipc.localhost/appearance_get"=>Some(Self::Appearance),
    "http://ipc.localhost/activity_window_control"=>Some(Self::State),
    "http://ipc.localhost/activity_window_bootstrap"=>Some(Self::Bootstrap),
    "http://ipc.localhost/activity_window_ready"=>Some(Self::Ready),
    "http://ipc.localhost/main_window_chrome"=>Some(Self::MainChrome),
    "http://ipc.localhost/top_benchmark_mode"=>Some(Self::MainMode),_=>None
   }
 }
 fn idx(self)->usize{match self{Self::Appearance=>0,Self::State=>1,Self::Bootstrap=>2,Self::Ready=>3,Self::MainChrome=>4,Self::MainMode=>5}}
 fn event(self)->&'static str{match self{Self::Appearance=>"top-wry-appearance-event",Self::State=>"top-wry-state-event",Self::Bootstrap=>"top-wry-bootstrap-event",Self::Ready=>"top-wry-ready-event",Self::MainChrome=>"top-wry-main-chrome-event",Self::MainMode=>"top-wry-main-mode-event"}}
 fn prepared(self)->&'static str{match self{Self::Appearance=>"top-wry-appearance-prepared",Self::State=>"top-wry-state-prepared",Self::Bootstrap=>"top-wry-bootstrap-prepared",Self::Ready=>"top-wry-ready-prepared",Self::MainChrome=>"top-wry-main-chrome-prepared",Self::MainMode=>"top-wry-main-mode-prepared"}}
 fn returned(self)->&'static str{match self{Self::Appearance=>"top-wry-appearance-return",Self::State=>"top-wry-state-return",Self::Bootstrap=>"top-wry-bootstrap-return",Self::Ready=>"top-wry-ready-return",Self::MainChrome=>"top-wry-main-chrome-return",Self::MainMode=>"top-wry-main-mode-return"}}
}
#[derive(Default)]
struct OnlyRoute(Option<Route>);
impl Visit for OnlyRoute{
 fn record_str(&mut self,field:&Field,value:&str){if field.name()=="uri"{self.0=Route::from_uri(value);}}
 fn record_debug(&mut self,_:&Field,_:&dyn std::fmt::Debug){} // Never format unknown values.
}
#[derive(Clone,Copy,PartialEq,Eq)]
enum Kind { Handle,Call }
struct SpanState { kind:Kind, entered:Option<u64>, route:Option<Route>, emitted:bool, prepared:bool, returned:bool, refs:usize }
#[derive(Default)]
struct State { spans:BTreeMap<u64,SpanState>, admitted:[u8;6] }
struct Observer { state:Mutex<State>, seq:AtomicU64 }
impl Default for Observer{fn default()->Self{Self{state:Mutex::new(State::default()),seq:AtomicU64::new(1)}}}
thread_local!{static ACTIVE:RefCell<Vec<u64>>=const{RefCell::new(Vec::new())};}
fn enabled_name(meta:&Metadata<'_>)->Option<Kind>{
 if !meta.is_span()||meta.target()!="wry::webview2"{return None;}
 match meta.name(){HANDLE=>Some(Kind::Handle),CALL=>Some(Kind::Call),_=>None}
}
impl Observer{
 fn admit(&self,id:u64){
   let mut out=None;
   if let Ok(mut state)=self.state.lock(){
     let candidate=state.spans.get(&id).and_then(|s|if s.kind==Kind::Handle&&!s.emitted{Some((s.route?,s.entered?))}else{None});
     if let Some((route,ms))=candidate{
       let limit=if route==Route::MainChrome{64}else{16};
       if state.admitted[route.idx()]<limit{
         state.admitted[route.idx()]+=1;
         if let Some(s)=state.spans.get_mut(&id){s.emitted=true;}
         out=Some((route,ms));
       }
     }
   }
   if let Some((route,ms))=out{crate::startup_trace::fixture_mark_at(route.event(),ms);}
 }
}
impl Subscriber for Observer{
 fn enabled(&self,meta:&Metadata<'_>)->bool{enabled_name(meta).is_some()}
 fn new_span(&self,attrs:&Attributes<'_>)->Id{
   let raw=self.seq.fetch_add(1,Ordering::Relaxed);
   let id=Id::from_u64(raw);
   if let Some(kind)=enabled_name(attrs.metadata()){
     let mut visitor=OnlyRoute::default();
     if kind==Kind::Handle{attrs.record(&mut visitor);}
     if let Ok(mut state)=self.state.lock(){
       if state.spans.len()<256{state.spans.insert(raw,SpanState{kind,entered:None,route:visitor.0,emitted:false,prepared:false,returned:false,refs:1});}
     }
   }
   id
 }
 fn record(&self,id:&Id,values:&Record<'_>){
   let raw=id.clone().into_u64();let mut visitor=OnlyRoute::default();values.record(&mut visitor);
   if let Some(route)=visitor.0{
     if let Ok(mut state)=self.state.lock(){if let Some(s)=state.spans.get_mut(&raw){if s.kind==Kind::Handle&&!s.emitted{s.route=Some(route);}}}
     self.admit(raw);
   }
 }
 fn record_follows_from(&self,_:&Id,_:&Id){}
 fn event(&self,_:&Event<'_>){}
 fn enter(&self,id:&Id){
   let raw=id.clone().into_u64();
   let parent=ACTIVE.with(|active|{let mut stack=active.borrow_mut();let p=stack.last().copied();if stack.len()<128{stack.push(raw);}p});
   let mut route=None;let mut handle=false;
   if let Ok(mut state)=self.state.lock(){
     if let Some(s)=state.spans.get_mut(&raw){if s.kind==Kind::Handle{if s.entered.is_none(){s.entered=crate::startup_trace::fixture_now_ms();}handle=true;}}
     if !handle&&state.spans.get(&raw).is_some_and(|s|s.kind==Kind::Call){
       if let Some(p)=parent.and_then(|id|state.spans.get_mut(&id)){
         if p.kind==Kind::Handle&&p.emitted&&!p.prepared{p.prepared=true;route=p.route;}
       }
     }
   }
   if handle{self.admit(raw);}
   if let Some(route)=route{crate::startup_trace::mark(route.prepared());}
 }
 fn exit(&self,id:&Id){
   let raw=id.clone().into_u64();
   ACTIVE.with(|active|{let mut stack=active.borrow_mut();if let Some(i)=stack.iter().rposition(|v|*v==raw){stack.remove(i);}});
   let mut route=None;
   if let Ok(mut state)=self.state.lock(){
     if let Some(s)=state.spans.get_mut(&raw){if s.kind==Kind::Handle&&s.emitted&&!s.returned{s.returned=true;route=s.route;}}
   }
   if let Some(route)=route{crate::startup_trace::mark(route.returned());}
 }
 fn clone_span(&self,id:&Id)->Id{
   if let Ok(mut state)=self.state.lock(){if let Some(s)=state.spans.get_mut(&id.clone().into_u64()){s.refs=s.refs.saturating_add(1);}}
   id.clone()
 }
 fn try_close(&self,id:Id)->bool{
   let raw=id.into_u64();
   if let Ok(mut state)=self.state.lock(){
     if let Some(s)=state.spans.get_mut(&raw){if s.refs>1{s.refs-=1;return false;}}
     state.spans.remove(&raw);
   }
   true
 }
}
pub(crate) fn install(){
 tracing::subscriber::set_global_default(Observer::default()).expect("Hosted Wry IPC observer subscriber");
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn exact_route_allowlist(){
   assert_eq!(Route::from_uri("http://ipc.localhost/appearance_get"),Some(Route::Appearance));
   assert_eq!(Route::from_uri("http://ipc.localhost/activity_window_control"),Some(Route::State));
   assert_eq!(Route::from_uri("http://ipc.localhost/main_window_chrome"),Some(Route::MainChrome));
   assert_eq!(Route::from_uri("http://ipc.localhost/top_benchmark_mode"),Some(Route::MainMode));
   for s in ["http://ipc.localhost/appearance_get?private=x","https://ipc.localhost/appearance_get","http://ipc.localhost/other","http://ipc.localhost.evil.test/appearance_get","http://user@ipc.localhost/appearance_get"]{assert!(Route::from_uri(s).is_none());}
 }
}
