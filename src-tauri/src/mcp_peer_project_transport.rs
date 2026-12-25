//! Shared paired project transport composition and fixed provider adapters.
//! Host-specific consent and native ownership are compiled in a separate child.
use super::{reject,Result,Scope};
use crate::lan_project_companion::ProjectReadLease;
use crate::lan_project_projection::Projection;
use std::{net::{SocketAddrV4,SocketAddr,Ipv4Addr},sync::Arc,time::Duration};
use tokio::time::Instant;
#[cfg(test)]
use super::super::{client_config,lookup,Book,Card,DeviceKey,Identity,NAME};
#[cfg(test)]
use tokio::{net::TcpStream,io::{AsyncReadExt,AsyncWriteExt}};
#[cfg(test)]
use tokio_rustls::TlsConnector;
#[path="mcp_peer_project_wire.rs"]
mod wire;
#[allow(dead_code)]
#[path="mcp_peer_project_parent.rs"]
mod parent;
pub(crate) use wire::ProjectPeer;
use wire::{Instance,serve_one,read_one};
#[cfg(test)]
use wire::{BEGIN,query_cap};
impl wire::NetworkScope for Scope {
    fn ip(&self)->Ipv4Addr{Scope::ip(self)}
    fn current(&self)->bool{Scope::current(self)}
    fn admits(&self,local:SocketAddrV4,peer:SocketAddr)->bool{Scope::admits(self,local,peer)}
    fn allows_port(&self,port:u16)->bool{Scope::allows_port(self,port)}
}
impl wire::ReadLease for ProjectReadLease{
    fn current(&self)->bool{ProjectReadLease::current(self)}
    fn retired(&self)->tokio::sync::watch::Receiver<bool>{ProjectReadLease::retired(self)}
    fn confirmed(&self,deadline:Instant)->impl std::future::Future<Output=bool>+Send{ProjectReadLease::confirmed(self,deadline)}
    fn read(&self,request:Projection,deadline:Instant)->impl std::future::Future<Output=Option<Vec<u8>>>+Send{ProjectReadLease::read_projection(self,request,deadline)}
}

#[path="mcp_peer_project_actor.rs"]
mod actor;
#[path="mcp_peer_project_receiver.rs"]
mod receiver;
#[cfg(not(dkds_tauri_host))]
#[cfg(all(windows,feature="electron-native-host"))]
#[path="mcp_peer_project_standalone.rs"]
pub(crate) mod standalone;
use actor::Current;
pub(crate) use actor::ProjectEndpoint;
type BoundProject=actor::BoundProject<Scope>;


#[cfg(all(windows,feature="paired-peer",dkds_tauri_host))]
#[path="mcp_peer_project_native_adapter.rs"]
mod native_adapter;
#[cfg(all(windows,feature="paired-peer",dkds_tauri_host))]
pub(crate) use native_adapter::{start_native,ProjectReceiver};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_project_projection::{ProjectOutput, ProjectProvider};
    use crate::lan_project_snapshot::{Page,ProjectIndexPage,WorkflowIndex};
    use ring::{rand::SystemRandom,signature::Ed25519KeyPair};
    use std::{net::Ipv4Addr, sync::atomic::{AtomicUsize,Ordering}};
    use tokio::{net::TcpListener,sync::{watch,Notify}};
    #[cfg(all(windows,dkds_tauri_host))]
    #[test]
    fn native_tauri_product_adapter_remains_in_paired_build(){
        let _ = start_native;
        let _ = ProjectReceiver::open;
        let _ = ProjectReceiver::select_table;
        let _ = ProjectReceiver::read;
        let _ = ProjectReceiver::active;
    }
    const GET: &[u8] = Q_INDEX;
    const INDEX: &[u8] = br#"{"projectId":"project","revision":2,"total":1,"offset":0,"nextOffset":null,"omittedTableCount":0,"legacyTableCount":0,"tables":[{"id":"iv","name":"Sampling","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}]}"#;
    const WORKFLOWS: &[u8] = br#"{"projectId":"project","revision":2,"total":1,"offset":0,"omitted":0,"nextOffset":null,"rows":[{"workflowId":"flow","workflowName":"Test flow","test":{"id":"test","name":"Sweep","testType":"dc"}}]}"#;
    const ROW_PAGE: &[u8] = br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5]]}"#;
    const Q_INDEX: &[u8] = b"/api/desktop-project/index?offset=0";
    const Q_WORKFLOWS: &[u8] = b"/api/desktop-project/workflows?offset=0";
    const Q_ROWS: &[u8] = b"/api/desktop-project/rows?id=iv&lifetime=1&revision=2&start=0&limit=1";
    fn key() -> Arc<DeviceKey> {
        let value=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        Arc::new(DeviceKey::from_pkcs8(value.as_ref()).unwrap())
    }
    fn identity(name:&str)->Identity { Identity {stable_peer:name.into(),user:7} }
    fn pair(owner:&DeviceKey,remote:&Identity,key:&DeviceKey)->Book {
        let book=Book::empty(owner.public_key()).unwrap();
        let card=Card::own(remote.clone(),key).unwrap();
        book.approve(book.plan(card).unwrap().unwrap(),true).unwrap().unwrap()
    }
    fn peer(book:&Book,key:Arc<DeviceKey>,remote:Identity)->ProjectPeer {
        let fp=lookup(book,&key,&remote).unwrap().fingerprint().unwrap();
        ProjectPeer::checked(book,key,remote,book.revision,fp).unwrap()
    }
    fn lease(wait:Option<Arc<Notify>>)->(watch::Sender<bool>,ProjectReadLease,Arc<AtomicUsize>,Arc<Notify>) {
        let count=Arc::new(AtomicUsize::new(0));let hits=count.clone();
        let entered=Arc::new(Notify::new());let ready=entered.clone();
        let provider=ProjectProvider{live:Arc::new(||true),read:Arc::new(move |request|{
            let hits=hits.clone();let ready=ready.clone();let wait=wait.clone();
            Box::pin(async move {
                hits.fetch_add(1,Ordering::SeqCst);ready.notify_one();
                if let Some(wait)=wait { wait.notified().await; }
                match request {
                    Projection::Index{offset,revision}=>ProjectIndexPage::checked(INDEX,"project",offset,revision).map(ProjectOutput::Index),
                    Projection::Workflows{offset,revision}=>WorkflowIndex::checked(WORKFLOWS,"project",offset,revision).map(ProjectOutput::Workflows),
                    Projection::Rows{artifact_id,lifetime:Some(1),revision:2,start:0,limit:1} if artifact_id=="iv"=>
                        serde_json::from_slice::<Page>(ROW_PAGE).ok().map(ProjectOutput::Rows),
                    _=>None,
                }
            })
        })};
        let (retire,rx)=watch::channel(false);
        (retire,ProjectReadLease::from_native(provider,rx),count,entered)
    }
    async fn listener()->(TcpListener,SocketAddrV4){
        let l=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await.unwrap();
        let SocketAddr::V4(addr)=l.local_addr().unwrap() else { panic!() };
        (l,addr)
    }
    // A bound-but-unlistening Windows socket can take longer than 2s
    // to report the explicit refusal. A timeout is still a failed witness.
    async fn refused(addr:SocketAddrV4) {
        match tokio::time::timeout(Duration::from_secs(6),TcpStream::connect(addr)).await {
            Ok(Err(e)) if e.kind()==std::io::ErrorKind::ConnectionRefused=>{},
            Ok(Err(e))=>panic!("Unexpected refusal probe error {:?}, OS {:?}.",e.kind(),e.raw_os_error()),
            Ok(Ok(_))=>panic!("Refusal probe connected to a listener."),
            Err(_)=>panic!("Refusal probe timed out before explicit connection refusal."),
        }
    }
    #[tokio::test]
    async fn shared_receiver_real_tls_typed_index_workflows_rows_and_owner_retire(){
        use std::sync::atomic::AtomicBool;
        use crate::lan_project_snapshot::remote_receiver::RemoteRead;
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
        let client=Arc::new(peer(&pair(&kb,&a,&ka),kb,a));
        let (_retire,lease,hits,_)=lease(None);
        let (listener,addr)=listener().await;
        let task=tokio::spawn(async move {
            for _ in 0..3{
                let (tcp,_)=listener.accept().await.unwrap();
                serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[9;32],||true).await.unwrap();
            }
        });
        let owner=Arc::new(AtomicBool::new(true));let witness=owner.clone();
        let native:receiver::OwnerCurrent=Arc::new(move||{let current=witness.clone();Box::pin(async move{current.load(Ordering::Acquire)})});
        let receiver=receiver::ProjectReceiverCore::from_approved(Scope::Loopback,addr,client,Arc::new(||true),native).await.unwrap();
        let index=receiver.read(RemoteRead::Index{offset:0,revision:None}).await.unwrap();
        assert!(matches!(index,ProjectOutput::Index(_)));
        let workflows=receiver.read(RemoteRead::Workflows{offset:0,revision:None}).await.unwrap();
        assert!(matches!(workflows,ProjectOutput::Workflows(_)));
        receiver.select_table("iv",1,2).await.unwrap();
        let rows=receiver.read(RemoteRead::Rows{start:0,limit:1}).await.unwrap();
        assert!(matches!(rows,ProjectOutput::Rows(_)));
        assert!(receiver.connected());assert_eq!(hits.load(Ordering::SeqCst),3);
        task.await.unwrap();
        owner.store(false,Ordering::Release);
        assert!(!receiver.active().await);
        assert!(receiver.read(RemoteRead::Index{offset:0,revision:None}).await.is_err());
        assert_eq!(hits.load(Ordering::SeqCst),3);
    }
    #[tokio::test]
    async fn shared_receiver_native_owner_or_explicit_retire_during_rpc_releases_no_data(){
        use std::sync::atomic::AtomicBool;
        use crate::lan_project_snapshot::remote_receiver::RemoteRead;
        for explicit in [false,true]{
            let a=identity("server");let b=identity("client");let ka=key();let kb=key();
            let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
            let client=Arc::new(peer(&pair(&kb,&a,&ka),kb,a));
            let release=Arc::new(Notify::new());
            let (_retire,lease,_,entered)=lease(Some(release.clone()));
            let (listener,addr)=listener().await;
            let server_task=tokio::spawn(async move{
                let (tcp,_)=listener.accept().await.unwrap();
                let _=serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[8;32],||true).await;
            });
            let owner=Arc::new(AtomicBool::new(true));let witness=owner.clone();
            let native:receiver::OwnerCurrent=Arc::new(move||{let current=witness.clone();Box::pin(async move{current.load(Ordering::Acquire)})});
            let receiver=Arc::new(receiver::ProjectReceiverCore::from_approved(Scope::Loopback,addr,client,Arc::new(||true),native).await.unwrap());
            let read=receiver.clone();let pending=tokio::spawn(async move{read.read(RemoteRead::Index{offset:0,revision:None}).await});
            tokio::time::timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
            if explicit{receiver.retire();}else{owner.store(false,Ordering::Release);}
            release.notify_one();
            assert!(tokio::time::timeout(Duration::from_secs(5),pending).await.unwrap().unwrap().is_err());
            assert!(!receiver.active().await);assert!(!receiver.connected());
            server_task.await.unwrap();
        }
    }
    #[tokio::test]
    async fn real_paired_project_tls_fixed_read_and_fresh_card_revision() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let sb=pair(&ka,&b,&kb);let cb=pair(&kb,&a,&ka);
        let server=peer(&sb,ka.clone(),b.clone());let client=peer(&cb,kb,a.clone());
        assert!(server.matches_book(&sb));
        assert!(ProjectPeer::checked(&sb,ka.clone(),b.clone(),sb.revision+1,server.fingerprint).is_err());
        assert!(ProjectPeer::checked(&sb,ka.clone(),b.clone(),sb.revision,[0;32]).is_err());
        assert!(!server.matches_book(&Book::empty(ka.public_key()).unwrap()));
        let (_retire,lease,hits,_)=lease(None);
        let (listener,addr)=listener().await;
        let task=tokio::spawn(async move {
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||true).await
        });
        let frame=read_one(&Scope::Loopback,addr,&client,GET,None,||true).await.unwrap();
        assert_eq!(frame.instance,[1;32]);
        assert!(ProjectIndexPage::checked(&frame.bytes,"project",0,None).is_some());
        assert_eq!(hits.load(Ordering::SeqCst),1);
        task.await.unwrap().unwrap();
        for bad in [b"/mcp".as_slice(),b"PUT /api/desktop-project",b"https://other/api/desktop-project",b"/api/desktop-project?secret=1",b"/api/desktop-project",b"/api/desktop-project/rows?id=iv&revision=2&start=0&limit=1"] {
            assert!(query_cap(bad).is_none());
        }
    }
    #[tokio::test]
    async fn status_protocol_and_wrong_key_never_reach_project_provider() {
        for wrong_client in [false,true] {
            let a=identity("server");let b=identity("client");let ka=key();let kb=key();
            let sb=pair(&ka,&b,&kb);
            let server=peer(&sb,ka.clone(),b);
            let (_retire,lease,hits,_)=lease(None);
            let (listener,addr)=listener().await;
            let task=tokio::spawn(async move {
                let (tcp,_)=listener.accept().await.unwrap();
                serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||true).await
            });
            let tcp=TcpStream::connect(addr).await.unwrap();
            let config=if wrong_client {
                let rogue=key();let book=pair(&rogue,&a,&ka);
                peer(&book,rogue,a.clone()).client_tls().unwrap()
            } else { client_config(kb,ka.public_key()).unwrap() };
            let connected=TlsConnector::from(config).connect(rustls::pki_types::ServerName::try_from(NAME).unwrap(),tcp).await;
            if let Ok(mut tls)=connected {
                // TLS1.3 may complete on the client before the server reports
                // a rejected client certificate; still no project bytes.
                let mut header=[0;33];header[0]=BEGIN;
                let _=tls.write_all(&header).await;
                let _=tls.write_u16(GET.len() as u16).await;
                let _=tls.write_all(GET).await;
                assert!(tokio::time::timeout(Duration::from_secs(3),tls.read_u8()).await.unwrap().is_err());
            }
            assert!(task.await.unwrap().is_err());
            assert_eq!(hits.load(Ordering::SeqCst),0);
        }
    }
    #[tokio::test]
    async fn paired_client_malformed_projection_and_unapproved_owner_release_nothing() {
        for approved in [true,false] {
            let a=identity("server");let b=identity("client");let ka=key();let kb=key();
            let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
            let client=peer(&pair(&kb,&a,&ka),kb,a);
            let (_retire,lease,hits,_)=lease(None);
            let (listener,addr)=listener().await;
            let task=tokio::spawn(async move {
                let (tcp,_)=listener.accept().await.unwrap();
                serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||approved).await
            });
            if approved {
                let tcp=TcpStream::connect(addr).await.unwrap();
                let mut tls=TlsConnector::from(client.client_tls().unwrap())
                    .connect(rustls::pki_types::ServerName::try_from(NAME).unwrap(),tcp).await.unwrap();
                let bad=b"/mcp";
                let mut header=[0;33];header[0]=BEGIN;
                tls.write_all(&header).await.unwrap();
                tls.write_u16(bad.len() as u16).await.unwrap();
                tls.write_all(bad).await.unwrap();
                assert!(tokio::time::timeout(Duration::from_secs(3),tls.read_u8()).await.unwrap().is_err());
            } else {
                assert!(read_one(&Scope::Loopback,addr,&client,GET,None,||true).await.is_err());
            }
            assert!(task.await.unwrap().is_err());
            assert_eq!(hits.load(Ordering::SeqCst),0);
        }
    }
    #[tokio::test]
    async fn exact_reserved_endpoint_opens_only_after_lease_and_closes_on_local_revocation() {
        use std::sync::atomic::AtomicBool;
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=Arc::new(peer(&pair(&ka,&b,&kb),ka.clone(),b));
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let route=Arc::new(AtomicBool::new(true));let current=route.clone();
        let bound=BoundProject::reserve(Scope::Loopback,0,server,Arc::new(move||current.load(Ordering::Acquire))).unwrap();
        let addr=bound.addr;
        refused(addr).await;
        let (_retire,lease,hits,_)=lease(None);
        let endpoint=bound.activate(lease,Instant::now()+Duration::from_secs(20),()).unwrap();
        assert_eq!(endpoint.addr(),addr);assert!(endpoint.running());
        // The shipping whole-project owner actually serves paginated Index,
        // Workflows and lifetime-bound Rows, not the legacy Catalog route.
        assert!(read_one(&Scope::Loopback,addr,&client,Q_ROWS,None,||true).await.is_err());
        assert_eq!(hits.load(Ordering::SeqCst),0);
        let index=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert!(ProjectIndexPage::checked(&index.bytes,"project",0,None).is_some());
        let pinned=Some(index.instance);
        let flows=read_one(&Scope::Loopback,addr,&client,Q_WORKFLOWS,pinned,||true).await.unwrap();
        assert_eq!(flows.instance,index.instance);
        assert!(WorkflowIndex::checked(&flows.bytes,"project",0,None).is_some());
        let rows=read_one(&Scope::Loopback,addr,&client,Q_ROWS,pinned,||true).await.unwrap();
        assert_eq!(rows.instance,index.instance);
        assert_eq!(serde_json::from_slice::<serde_json::Value>(&rows.bytes).unwrap(),serde_json::from_slice::<serde_json::Value>(ROW_PAGE).unwrap());
        // Stale revision never becomes a valid numerical page.
        assert!(read_one(&Scope::Loopback,addr,&client,b"/api/desktop-project/rows?id=iv&lifetime=1&revision=3&start=0&limit=1",pinned,||true).await.is_err());
        route.store(false,Ordering::Release);
        tokio::time::timeout(Duration::from_secs(3),async {
            while endpoint.running(){tokio::time::sleep(Duration::from_millis(20)).await}
        }).await.unwrap();
        endpoint.stop().await;
        refused(addr).await;
        assert_eq!(hits.load(Ordering::SeqCst),4);
    }
    #[tokio::test]
    async fn same_address_peer_replacement_lease_requires_fresh_initial_view() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let (_old_retire,old_lease,old_hits,_)=lease(None);
        let (_new_retire,new_lease,new_hits,_)=lease(None);
        let (listener,addr)=listener().await;
        // Exact same TCP address and mutually pinned key pair. The second
        // native share instance represents a replaced lease on that address;
        // OS TIME_WAIT does not obscure this protocol-level distinction.
        let task=tokio::spawn(async move {
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&old_lease,[1;32],||true).await.unwrap();
            let (tcp,_)=listener.accept().await.unwrap();
            assert!(serve_one(tcp,&Scope::Loopback,addr,&server,&new_lease,[2;32],||true).await.is_err());
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&new_lease,[2;32],||true).await.unwrap();
        });
        let first=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert_eq!(first.instance,[1;32]);
        assert_eq!(old_hits.load(Ordering::SeqCst),1);
        _old_retire.send_replace(true);
        assert!(read_one(&Scope::Loopback,addr,&client,Q_WORKFLOWS,Some(first.instance),||true).await.is_err());
        assert_eq!(new_hits.load(Ordering::SeqCst),0,"Stale lease must be rejected before provider dispatch");
        // Only a fresh view opening may omit the pin. ProjectReceiver never
        // clears its stored pin on failure; the native UI must open anew.
        let fresh=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert_eq!(fresh.instance,[2;32]);
        assert!(ProjectIndexPage::checked(&fresh.bytes,"project",0,None).is_some());
        assert_eq!(new_hits.load(Ordering::SeqCst),1);
        task.await.unwrap();
    }
    // This lease deliberately has no Tauri ProjectReadLease or native
    // document. It models a future Electron helper's owner-bound channel;
    // dropping its retirement sender (owner EOF) must cancel even an
    // adapter read that itself never resolves.
    #[derive(Clone)]
    struct ForeignLease {
        retired:watch::Receiver<bool>,
        entered:Arc<Notify>,
    }
    impl wire::ReadLease for ForeignLease {
        fn current(&self)->bool{self.retired.has_changed().is_ok()&&!*self.retired.borrow()}
        fn retired(&self)->watch::Receiver<bool>{self.retired.clone()}
        fn confirmed(&self,_:Instant)->impl std::future::Future<Output=bool>+Send{
            async move{wire::ReadLease::current(self)}
        }
        fn read(&self,request:Projection,_:Instant)->impl std::future::Future<Output=Option<Vec<u8>>>+Send{
            async move{match request{
                Projection::Index{offset:0,revision:None}=>Some(INDEX.to_vec()),
                Projection::Rows{artifact_id,lifetime:Some(1),revision:2,start:0,limit:1} if artifact_id=="iv"=>{
                    self.entered.notify_one();
                    std::future::pending::<Option<Vec<u8>>>().await
                },
                _=>None,
            }}
        }
    }
    #[tokio::test]
    async fn host_independent_typed_wire_releases_index_but_owner_eof_cancels_pending_rows() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let (retire,retired)=watch::channel(false);
        let entered=Arc::new(Notify::new());
        let lease=ForeignLease{retired,entered:entered.clone()};
        let (listener,addr)=listener().await;
        let task=tokio::spawn(async move{
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[5;32],||true).await.unwrap();
            let (tcp,_)=listener.accept().await.unwrap();
            assert!(serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[5;32],||true).await.is_err());
        });
        let first=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
        assert_eq!(first.instance,[5;32]);
        assert!(ProjectIndexPage::checked(&first.bytes,"project",0,None).is_some());
        let pending=tokio::spawn(async move{read_one(&Scope::Loopback,addr,&client,Q_ROWS,Some(first.instance),||true).await});
        tokio::time::timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
        drop(retire);
        assert!(tokio::time::timeout(Duration::from_secs(3),pending).await.unwrap().unwrap().is_err());
        tokio::time::timeout(Duration::from_secs(3),task).await.unwrap().unwrap();
    }


    struct LifetimeGuard(Arc<AtomicUsize>);
    impl Drop for LifetimeGuard{fn drop(&mut self){self.0.fetch_add(1,Ordering::SeqCst);}}
    #[tokio::test]
    async fn shared_actor_owns_non_tauri_guard_and_retires_pending_rows_on_eof_or_stop(){
        for eof in [false,true]{
            let a=identity("server");let b=identity("client");let ka=key();let kb=key();
            let server=Arc::new(peer(&pair(&ka,&b,&kb),ka.clone(),b));
            let client=peer(&pair(&kb,&a,&ka),kb,a);
            let (retire,retired)=watch::channel(false);
            let entered=Arc::new(Notify::new());
            let lease=ForeignLease{retired,entered:entered.clone()};
            let dropped=Arc::new(AtomicUsize::new(0));
            let bound=BoundProject::reserve(Scope::Loopback,0,server,Arc::new(||true)).unwrap();
            let addr=bound.addr;
            let endpoint=bound.activate(lease,Instant::now()+Duration::from_secs(20),LifetimeGuard(dropped.clone())).unwrap();
            assert!(endpoint.running());assert_eq!(dropped.load(Ordering::SeqCst),0);
            let index=read_one(&Scope::Loopback,addr,&client,Q_INDEX,None,||true).await.unwrap();
            assert!(ProjectIndexPage::checked(&index.bytes,"project",0,None).is_some());
            let pending=tokio::spawn(async move{read_one(&Scope::Loopback,addr,&client,Q_ROWS,Some(index.instance),||true).await});
            tokio::time::timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
            if eof{
                drop(retire);
                tokio::time::timeout(Duration::from_secs(3),async{
                    while endpoint.running(){tokio::time::sleep(Duration::from_millis(20)).await}
                }).await.unwrap();
                endpoint.stop().await;
            }else{
                endpoint.stop().await;
                drop(retire);
            }
            assert!(tokio::time::timeout(Duration::from_secs(3),pending).await.unwrap().unwrap().is_err());
            assert_eq!(dropped.load(Ordering::SeqCst),1);
            refused(addr).await;
        }
    }
    #[tokio::test]
    async fn revoke_during_read_returns_no_project_bytes() {
        let a=identity("server");let b=identity("client");let ka=key();let kb=key();
        let server=peer(&pair(&ka,&b,&kb),ka.clone(),b);
        let client=peer(&pair(&kb,&a,&ka),kb,a);
        let wait=Arc::new(Notify::new());
        let (retire,lease,hits,entered)=lease(Some(wait));
        let (listener,addr)=listener().await;
        let task=tokio::spawn(async move {
            let (tcp,_)=listener.accept().await.unwrap();
            serve_one(tcp,&Scope::Loopback,addr,&server,&lease,[1;32],||true).await
        });
        let request=tokio::spawn(async move { read_one(&Scope::Loopback,addr,&client,GET,None,||true).await });
        tokio::time::timeout(Duration::from_secs(3),entered.notified()).await.unwrap();
        retire.send_replace(true);
        assert!(request.await.unwrap().is_err());
        assert!(task.await.unwrap().is_err());
        assert_eq!(hits.load(Ordering::SeqCst),1);
    }
}
