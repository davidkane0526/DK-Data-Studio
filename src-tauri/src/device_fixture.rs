// Test-only emulator. The listener binds an ephemeral 127.0.0.1 port and the
// document cannot set the destination or command bytes.
use serde::Deserialize;
use serde_json::Value;
use tauri::WebviewWindow;

#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Request { action:Action, project_tab_id:Option<String>, generation:Option<u64> }

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
enum Action { Open, State, Identify, Read, DropLink, Close, IdentityEndpoint, IdentityStats }

#[tauri::command]
pub async fn device_fixture(window:WebviewWindow,request:Request)->Result<Value,String>{
    #[cfg(any(feature="top-ci",feature="dkts-shadow-ci"))]
    { native::command(window,request).await }
    #[cfg(not(any(feature="top-ci",feature="dkts-shadow-ci")))]
    {
        let _=(window,request.action,request.project_tab_id,request.generation);
        Err("Simulated device is not included in this build.".into())
    }
}

#[cfg(any(feature="top-ci",feature="dkts-shadow-ci"))]
pub use native::Fixture;

#[cfg(any(feature="top-ci",feature="dkts-shadow-ci"))]
mod native {
    use super::*;
    use serde_json::json;
    #[cfg(feature="top-ci")]
    use crate::device_transport::DeviceTransport;
    use std::{io::{Read,Write},net::{Ipv4Addr,SocketAddr,TcpListener},sync::{Arc,atomic::{AtomicU64,Ordering}},thread,time::Duration};
    use tauri::Manager;

    // Fixed, read-only KXCI inventory transcript. No measurement/output
    // command is accepted; module data is synthetic and deterministic.
    const INVENTORY: &[(&[u8], &[u8])] = &[
        (b"*OPT?",b"SMUPA1,\"\",PMU1RPM1\0"),
        (b"SP",b"0\0"),
        (b"UL",b"ACK\0"),
        (b"EX SystemUtil instrumentinfo(,4096,)",b"slotno:1,name:SMU1,model:KI4201,serialno:SMU0001,caldate:Jan 01, 2025,caldue:Jan 01, 2026,\r\nslotno:3,name:PMU1,model:KIPMU4225,serialno:PMU0001,\0"),
        (b"EX SystemUtil remotemoduleinfo(,4096,)",b"slotno:1,name:PA1,model:KI4200,serialno:PA0001,\r\nslotno:3,name:RPM1-1,model:KIRPM4225,serialno:RPM0001\0"),
        (b"EX SystemUtil systeminfo(,2048,)",b"serialno:TEST1498,swver:4200A-852-1.0,platformver:4200A-300-1,clariusver:V1.14\0"),
        (b"SP",b"0\0"),
        (b"DE",b"ACK\0"),
        (b"SP",b"0\0"),
        (b":ERROR:LAST:GET",b"ACK\0"),
    ];

    #[derive(Default)]
    struct IdentityStats { queries:AtomicU64, rejected:AtomicU64, inventories:AtomicU64 }

    pub struct Fixture {
        peer:SocketAddr,
        #[cfg(feature="top-ci")]
        device:DeviceTransport,
        stats:Arc<IdentityStats>,
    }
    impl Fixture {
        pub fn peer(&self)->SocketAddr{self.peer}
        pub fn start(shadow:bool)->Result<Self,Box<dyn std::error::Error>>{
            let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0))?;
            let peer=listener.local_addr()?;
            let stats=Arc::new(IdentityStats::default());
            let server_stats=Arc::clone(&stats);
            thread::Builder::new().name("dkds-device-simulator".into()).spawn(move||{
                for accepted in listener.incoming(){
                    let Ok(mut socket)=accepted else {continue;};
                    let stats=Arc::clone(&server_stats);
                    thread::spawn(move||{
                    let _=socket.set_read_timeout(Some(Duration::from_secs(30)));
                    let _=socket.set_write_timeout(Some(Duration::from_millis(650)));
                    let _=socket.set_nodelay(true);
                    let mut command=Vec::new();
                    let mut step=0; let mut identified=false;
                    let mut byte=[0];
                    while socket.read_exact(&mut byte).is_ok() {
                        if byte[0]!=0 {
                            if command.len()>=(if shadow {64} else {16}) {stats.rejected.fetch_add(1,Ordering::Relaxed);break;}
                            command.push(byte[0]);continue;
                        }
                        let reply:&[u8]=if shadow && command.as_slice()!=b"*IDN?" {
                            let (expected,response)=INVENTORY[step];
                            if !identified || command.as_slice()!=expected {
                                stats.rejected.fetch_add(1,Ordering::Relaxed);
                                break;
                            }
                            step+=1;
                            if step==INVENTORY.len(){step=0;stats.inventories.fetch_add(1,Ordering::Relaxed);}
                            response
                        } else {match command.as_slice(){
                            #[cfg(feature="top-ci")]
                            b"IDENTIFY"=>b"DKDS-SIM\0",
                            b"*IDN?"=>{
                                if shadow&&step!=0 {stats.rejected.fetch_add(1,Ordering::Relaxed);break;}
                                identified=true;
                                stats.queries.fetch_add(1,Ordering::Relaxed);
                                b"KEITHLEY INSTRUMENTS,MODEL 4200A-SCS,TEST1498,V1.14\r\n\0"
                            },
                            #[cfg(feature="top-ci")]
                            b"READ"=>b"41\0",
                            #[cfg(feature="top-ci")]
                            b"PLAIN"=>b"plain fixture reply",
                            #[cfg(feature="top-ci")]
                            b"DIRTY"=>b"41\0extra",
                            #[cfg(feature="top-ci")]
                            b"DROP"=>{let _=socket.write_all(b"partial");break;},
                            _=>break,
                        }};

                        command.clear();
                        if socket.write_all(reply).is_err(){break;}
                    }
                    });
                }
            })?;
            Ok(Self{
                peer,
                #[cfg(feature="top-ci")]
                device:DeviceTransport::default(),
                stats,
            })
        }
    }

    pub async fn command(window:WebviewWindow,request:Request)->Result<Value,String>{
        #[cfg(feature="dkts-shadow-ci")]
        if window.app_handle().config().identifier!="studio.dk.test.tauripreview"
            || !matches!(request.action,Action::IdentityEndpoint|Action::IdentityStats) {
            return Err("The DKTS shadow device fixture permits read-only identification only.".into());
        }
        let owner=if window.label()=="main"{
            crate::local_main(&window)?;
            request.project_tab_id.ok_or("simulator requires an explicit owner project")?
        }else{
            #[cfg(feature="top-ci")]
            {
                if request.project_tab_id.is_some(){return Err("child cannot choose a simulator project".into());}
                if matches!(request.action,Action::Open|Action::Close|Action::DropLink|Action::Identify|Action::IdentityEndpoint|Action::IdentityStats) {
                    return Err("child can only read from an already-connected simulated device".into());
                }
                crate::activity_windows::fixture_device_owner(&window)?
            }
            #[cfg(not(feature="top-ci"))]
            return Err("Only the main window may query the DKTS simulator fixture.".into());
        };
        #[cfg(not(feature="top-ci"))]
        let _=(owner,request.generation);
        let app=window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move||{
            let f=app.state::<Fixture>();
            #[cfg(feature="top-ci")]
            let d=&f.device;
            #[cfg(feature="top-ci")]
            let generation=||request.generation.ok_or("device session generation is required");
            match request.action {
                Action::IdentityEndpoint=>Ok(json!({"endpoint":f.peer.to_string()})),
                Action::IdentityStats=>Ok(json!({"queries":f.stats.queries.load(Ordering::Relaxed),"rejected":f.stats.rejected.load(Ordering::Relaxed),"inventories":f.stats.inventories.load(Ordering::Relaxed)})),
                #[cfg(feature="top-ci")]
                Action::Open=>Ok(json!({"generation":d.open(&owner,f.peer)?})),
                #[cfg(feature="top-ci")]
                Action::State=>Ok(json!({"generation":d.current(&owner)?})),
                #[cfg(feature="top-ci")]
                Action::Identify=>Ok(json!({"identity":d.exchange(&owner,generation()?,b"IDENTIFY\0")?})),
                #[cfg(feature="top-ci")]
                Action::Read=>{
                    let value=d.exchange(&owner,generation()?,b"READ\0")?.parse::<i32>().map_err(|_|"invalid simulator sample")?;
                    Ok(json!({"value":value}))
                }
                #[cfg(feature="top-ci")]
                Action::DropLink=>Ok(json!({"unexpected":d.exchange(&owner,generation()?,b"DROP\0")?})),
                #[cfg(feature="top-ci")]
                Action::Close=>Ok(json!({"closed":d.close(&owner,generation()?)?})),
                #[cfg(not(feature="top-ci"))]
                _=>Err("The DKTS shadow has no general simulator operations.".into()),
            }
        }).await.map_err(|_|"simulator worker failed".to_owned())?
    }
}
