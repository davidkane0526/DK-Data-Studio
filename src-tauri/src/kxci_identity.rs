// KXCI over Ethernet: only the instrument identity query. No remote-mode,
// reset, measurement, output, terminal, raw TCP or discovery capability.
use crate::device_transport::FramedTcp;
use serde::Serialize;
use std::{net::{Ipv4Addr,SocketAddr,SocketAddrV4},time::Duration};

const QUERY:&[u8]=b"*IDN?\0";
const DEFAULT_PORT:u16=1225;
const MAX_RESPONSE_LINE:usize=256;

#[derive(Debug,Serialize,PartialEq,Eq)]
pub struct Identity{
    pub manufacturer:&'static str,
    pub model:&'static str,
    pub serial:String,
    pub firmware:String,
}

pub fn parse_target(input:&str)->Result<SocketAddrV4,String>{
    let input=input.trim();
    if input.len()>32 {return Err("请输入设备 IPv4 地址，可附加端口。".into());}
    let (ip,port)=match input.split_once(':'){
        Some((ip,p))=>(ip,p.parse::<u16>().ok().filter(|n|*n>0).ok_or("设备端口必须为 1 到 65535。")?),
        None=>(input,DEFAULT_PORT),
    };
    let ip=ip.parse::<Ipv4Addr>().map_err(|_|"请输入设备 IPv4 地址，不使用域名或 URL。".to_owned())?;
    if ip.is_unspecified(){return Err("不能使用未指定的 IP。".into());}
    Ok(SocketAddrV4::new(ip,port))
}

pub fn allowed_target(ip:Ipv4Addr)->bool{
    let [a,b,c,d]=ip.octets();
    if d==0||d==255{return false;}
    ip.is_private()||(ip.is_link_local()&&(1..=254).contains(&c))||(a==100&&(64..=127).contains(&b))
}

fn valid_field(text:&str)->bool{
    (1..=64).contains(&text.len())&&text.bytes().all(|b|
        b.is_ascii_alphanumeric()||matches!(b,b' '|b'.'|b'-'|b'_'|b'+'|b'/'|b'(' |b')'))
}

fn valid_model(text:&str)->bool{
    matches!(text,"KI4200A"|"MODEL 4200A"|"MODEL 4200A-SCS")
}

pub fn parse_response(input:&str)->Result<Identity,String>{
    let input=input.trim_matches(['\r','\n',' ']);
    if input.len()>MAX_RESPONSE_LINE||!input.is_ascii(){
        return Err("设备身份响应格式异常。".into());
    }
    let fields=input.split(',').map(|v|v.trim_matches(' ')).collect::<Vec<_>>();
    let (serial,firmware)=match fields.as_slice(){
        ["KEITHLEY INSTRUMENTS",model,serial] if valid_model(model)=>(*serial,""),
        ["KEITHLEY INSTRUMENTS",model,serial,firmware] if valid_model(model)=>(*serial,*firmware),
        ["KI4200A",serial]=>(*serial,""),
        ["KI4200A",serial,firmware]=>(*serial,*firmware),
        _=>return Err("对端未返回可识别的 Keithley 4200A 身份。".into()),
    };
    if !valid_field(serial)||(!firmware.is_empty()&&!valid_field(firmware)){
        return Err("设备序列号或固件字段不符合身份响应格式。".into());
    }
    Ok(Identity{manufacturer:"Keithley Instruments",model:"4200A-SCS",serial:serial.into(),firmware:firmware.into()})
}

pub fn query(target:SocketAddrV4)->Result<Identity,String>{
    let mut transport=FramedTcp::connect_with_budget(SocketAddr::V4(target),Duration::from_secs(3))
        .map_err(|e|format!("无法连接 KXCI：{e}"))?;
    let response=transport.call(QUERY).map_err(|e|format!("未收到完整的设备身份：{e}"))?;
    parse_response(&response)
}

#[cfg(test)]
mod tests{
    use super::*;
    use std::{io::{Read,Write},net::TcpListener,thread};

    #[test]
    fn endpoints_accept_explicit_lab_networks_not_public_or_unicast_invalid() {
        for ip in ["192.168.1.44","10.1.2.4","172.31.1.4","169.254.43.12","100.64.2.9"]{
            let address=parse_target(ip).unwrap();
            assert_eq!(address.port(),1225);assert!(allowed_target(*address.ip()));
        }
        for ip in ["1.1.1.1","127.0.0.1","192.168.2.255","169.254.0.1","224.0.0.1","172.32.1.1"] {
            assert!(!allowed_target(*parse_target(ip).unwrap().ip()));
        }
        for bad in ["https://10.0.0.2","device.local","::1","0.0.0.0","10.0.0.2:0","10.0.0.2:65536","10.0.0.2:12:3"] {
            assert!(parse_target(bad).is_err());
        }
        assert_eq!(parse_target("192.168.2.4:3030").unwrap().port(),3030);
    }

    #[test]
    fn accepts_documented_model_tokens_and_does_not_report_other_models_or_injected_text(){
        for reply in ["KI4200A,1498377,V1.14\r\n","KEITHLEY INSTRUMENTS, KI4200A, 1498377, V1.14",
            "KEITHLEY INSTRUMENTS,MODEL 4200A-SCS,1498377,V1.14","KEITHLEY INSTRUMENTS,MODEL 4200A,1498377,V1.14"] {
            let id=parse_response(reply).unwrap();assert_eq!(id.model,"4200A-SCS");
            assert_eq!(id.serial,"1498377");assert_eq!(id.firmware,"V1.14");
        }
        for invalid in ["ACK","READY","KI4200,1498377,V1.14","KI4200A,,V1.14","KI4200A,X\nY,V1.14",
            "OTHER,MODEL 4200A-SCS,1498377,V1.14","KI4200A,../bad!","KI4200A,1,V,extra"]{
            assert!(parse_response(invalid).is_err(),"accepted {invalid:?}");
        }
    }

    #[test]
    fn explicit_one_shot_connection_sends_only_documented_identity_frame(){
        let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).unwrap();
        let SocketAddr::V4(address)=listener.local_addr().unwrap() else {panic!("fixture port")};
        let peer=thread::spawn(move||{
            let (mut socket,_)=listener.accept().unwrap();
            let mut received=[0;6];
            socket.read_exact(&mut received).unwrap();assert_eq!(&received,QUERY);
            socket.write_all(b"KI4200A,TEST1498,V1.14\r\n\0").unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
            assert_eq!(socket.read(&mut received).unwrap(),0,"no follow-up command after identity");
        });
        let result=query(address).unwrap();
        assert_eq!(result.serial,"TEST1498");
        peer.join().unwrap();
    }
}
