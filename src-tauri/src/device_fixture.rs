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
enum Action { Open, State, Identify, Read, DropLink, Close, IdentityEndpoint }

#[tauri::command]
pub async fn device_fixture(window:WebviewWindow,request:Request)->Result<Value,String>{
    #[cfg(feature="top-ci")]
    { native::command(window,request).await }
    #[cfg(not(feature="top-ci"))]
    {
        let _=(window,request.action,request.project_tab_id,request.generation);
        Err("Simulated device is not included in this build.".into())
    }
}

#[cfg(feature="top-ci")]
pub use native::Fixture;

#[cfg(feature="top-ci")]
mod native {
    use super::*;
    use serde_json::json;
    use crate::{activity_windows, device_transport::DeviceTransport};
    use std::{io::{Read,Write},net::{Ipv4Addr,SocketAddr,TcpListener},thread,time::Duration};
    use tauri::Manager;

    pub struct Fixture {peer:SocketAddr,device:DeviceTransport}
    impl Fixture {
        pub fn peer(&self)->SocketAddr{self.peer}
        pub fn start()->Result<Self,Box<dyn std::error::Error>>{
            let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0))?;
            let peer=listener.local_addr()?;
            thread::Builder::new().name("dkds-device-simulator".into()).spawn(move||{
                for accepted in listener.incoming(){
                    let Ok(mut socket)=accepted else {continue;};
                    thread::spawn(move||{
                    let _=socket.set_read_timeout(Some(Duration::from_secs(30)));
                    let _=socket.set_write_timeout(Some(Duration::from_millis(650)));
                    let _=socket.set_nodelay(true);
                    let mut command=Vec::new();
                    let mut byte=[0];
                    while socket.read_exact(&mut byte).is_ok() {
                        if byte[0]!=0 {
                            if command.len()>=16 {break;}
                            command.push(byte[0]);continue;
                        }
                        let reply:&[u8]=match command.as_slice(){
                            b"IDENTIFY"=>b"DKDS-SIM\0",
                            b"*IDN?"=>b"KEITHLEY INSTRUMENTS,MODEL 4200A-SCS,TEST1498,V1.14\r\n\0",
                            b"READ"=>b"41\0",
                            b"PLAIN"=>b"plain fixture reply",
                            b"DIRTY"=>b"41\0extra",
                            b"DROP"=>{let _=socket.write_all(b"partial");break;},
                            _=>break,
                        };
                        command.clear();
                        if socket.write_all(reply).is_err(){break;}
                    }
                    });
                }
            })?;
            Ok(Self{peer,device:DeviceTransport::default()})
        }
    }

    pub async fn command(window:WebviewWindow,request:Request)->Result<Value,String>{
        let owner=if window.label()=="main"{
            crate::local_main(&window)?;
            request.project_tab_id.ok_or("simulator requires an explicit owner project")?
        }else{
            if request.project_tab_id.is_some(){return Err("child cannot choose a simulator project".into());}
            if matches!(request.action,Action::Open|Action::Close|Action::DropLink|Action::Identify|Action::IdentityEndpoint) {
                return Err("child can only read from an already-connected simulated device".into());
            }
            activity_windows::fixture_device_owner(&window)?
        };
        let app=window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move||{
            let f=app.state::<Fixture>();
            let d=&f.device;
            let generation=||request.generation.ok_or("device session generation is required");
            match request.action {
                Action::IdentityEndpoint=>Ok(json!({"endpoint":f.peer.to_string()})),
                Action::Open=>Ok(json!({"generation":d.open(&owner,f.peer)?})),
                Action::State=>Ok(json!({"generation":d.current(&owner)?})),
                Action::Identify=>Ok(json!({"identity":d.exchange(&owner,generation()?,b"IDENTIFY\0")?})),
                Action::Read=>{
                    let value=d.exchange(&owner,generation()?,b"READ\0")?.parse::<i32>().map_err(|_|"invalid simulator sample")?;
                    Ok(json!({"value":value}))
                }
                Action::DropLink=>Ok(json!({"unexpected":d.exchange(&owner,generation()?,b"DROP\0")?})),
                Action::Close=>Ok(json!({"closed":d.close(&owner,generation()?)?})),
            }
        }).await.map_err(|_|"simulator worker failed".to_owned())?
    }
}
