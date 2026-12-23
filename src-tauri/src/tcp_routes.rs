// Rust port of desktop/main-modules/tcp-runtime.js route candidate selection.
use network_interface::{Addr,NetworkInterface,NetworkInterfaceConfig};
use serde::Deserialize;
use socket2::{Domain,Protocol,Socket,Type};
use std::{net::{Ipv4Addr,SocketAddr,TcpStream,ToSocketAddrs},time::{Duration,Instant}};

#[derive(Clone,Debug,PartialEq,Eq,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Open {
    pub host:String,
    pub port:u16,
    pub connect_timeout_ms:Option<u64>,
    pub network_mode:Option<String>,
    pub interface_name:Option<String>,
    pub local_address:Option<String>,
    #[serde(default)]
    pub prefer_link_local_ethernet:bool,
}

#[derive(Clone)]
pub struct Binding {pub address:Option<Ipv4Addr>,pub name:String,pub mode:String,pub strategy:&'static str}
pub struct Route {address:Ipv4Addr,name:String}
fn wifi(text:&str)->bool{
    let n=text.to_lowercase();
    n=="en0"||["wifi","wi-fi","wireless","wlan","wlp","无线","無線","airport","802.11"].iter().any(|s|n.contains(s))
}
fn ethernet(text:&str)->bool{
    let n=text.to_lowercase();
    ["ether","以太网","乙太網","有线","本地连接","usb"].iter().any(|s|n.contains(s))
        ||["eth","enp","enx"].iter().any(|s|n.starts_with(s))
        ||(n.len()==3&&n.starts_with("en")&&matches!(n.as_bytes()[2],b'1'..=b'9'))
}
fn system()->Binding{Binding{address:None,name:String::new(),mode:"auto".into(),strategy:"system-routing"}}
fn candidates(input:&Open,routes:&[Route])->Result<Vec<Binding>,String>{
    if let Some(explicit)=input.local_address.as_deref().map(str::trim).filter(|v|!v.is_empty()){
        let address=explicit.parse::<Ipv4Addr>().map_err(|_|"Explicit TCP localAddress must be an IPv4 address.")?;
        return Ok(vec![Binding{address:Some(address),name:String::new(),mode:"address".into(),strategy:"explicit-local-address"}]);
    }
    let mode=input.network_mode.as_deref().unwrap_or("auto").trim().to_lowercase();
    let name=input.interface_name.as_deref().unwrap_or("").trim().to_lowercase();
    if !matches!(mode.as_str(),"auto"|"wifi"|"ethernet"|"interface") {return Err("Unsupported TCP network mode.".into());}
    if mode=="interface"&&name.is_empty(){return Err("TCP interfaceName is required in interface mode.".into());}
    let target_link_local=input.host.trim().parse::<Ipv4Addr>().is_ok_and(|v|v.is_link_local());
    let mut rows=routes.iter().filter(|r|match mode.as_str(){
        "wifi"=>wifi(&r.name),"ethernet"=>ethernet(&r.name),"interface"=>r.name.to_lowercase()==name,_=>true
    }).collect::<Vec<_>>();
    rows.sort_by_key(|r|(!r.address.is_link_local(),!ethernet(&r.name),!wifi(&r.name)));
    let mut result=rows.into_iter().take(16).map(|r|Binding{address:Some(r.address),name:r.name.clone(),mode:mode.clone(),
        strategy:if target_link_local&&!r.address.is_link_local()&&wifi(&r.name){"wifi-route-required"}else{"local-address-bound"}}).collect::<Vec<_>>();
    if mode=="auto"{
        if !target_link_local&&!input.prefer_link_local_ethernet{result.insert(0,system());}
        else{result.push(system());}
    }
    if result.is_empty(){return Err("No IPv4 address found for the selected TCP interface.".into());}
    Ok(result)
}

pub fn open(input:&Open,fixture:Option<SocketAddr>)->Result<(TcpStream,Binding),String>{
    let host=input.host.trim();
    if host.is_empty()||host.len()>253||input.port==0||host.chars().any(|c|c.is_whitespace()||c.is_control()) {
        return Err("TCP host and valid port are required.".into());
    }
    // A test build can dial only its one in-process loopback device.
    if let Some(fixture)=fixture{
        if host.parse::<std::net::IpAddr>().ok()!=Some(fixture.ip())||input.port!=fixture.port(){
            return Err("The test binary can only connect to its simulator.".into());
        }
    }
    let routes=NetworkInterface::show().unwrap_or_default().into_iter().flat_map(|iface|{
        let name=iface.name;
        iface.addr.into_iter().filter_map(move |addr|match addr{
            Addr::V4(addr) if !addr.ip.is_loopback()&&!addr.ip.is_unspecified()=>Some(Route{address:addr.ip,name:name.clone()}),
            _=>None,
        })
    }).collect::<Vec<_>>();
    let routes=candidates(input,&routes)?;
    let mut peers=(host,input.port).to_socket_addrs().map_err(|e|format!("TCP address resolution failed: {e}"))?;
    let peers=peers.by_ref().take(8).collect::<Vec<_>>();
    if peers.is_empty(){return Err("TCP target did not resolve to an address.".into());}
    let timeout=input.connect_timeout_ms.unwrap_or(5000).clamp(250,120000);
    let deadline=Instant::now()+Duration::from_millis(timeout);
    let timeout=Duration::from_millis(timeout.div_ceil(routes.len() as u64).clamp(300,1200));
    let mut last=None;
    for binding in routes{
        for peer in &peers {
            if binding.address.is_some()&&!peer.is_ipv4(){continue;}
            let available=deadline.saturating_duration_since(Instant::now());
            if available.is_zero(){return Err("TCP connect timeout.".into());}
            let connect=(||{
                let socket=Socket::new(Domain::for_address(*peer),Type::STREAM,Some(Protocol::TCP))?;
                if let Some(addr)=binding.address{socket.bind(&SocketAddr::from((addr,0)).into())?;}
                socket.connect_timeout(&(*peer).into(),timeout.min(available))?;
                let stream:TcpStream=socket.into();
                stream.set_nodelay(true)?;
                Ok::<_,std::io::Error>(stream)
            })();
            match connect{Ok(socket)=>return Ok((socket,binding)),Err(error)=>last=Some(error)}
        }
    }
    Err(format!("TCP connection failed using the configured route: {}",last.map(|e|e.to_string()).unwrap_or_default()))
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn electron_candidate_order_for_routed_and_link_local_targets(){
        let mut input:Open=serde_json::from_value(serde_json::json!({"host":"169.254.1.20","port":1225,"preferLinkLocalEthernet":true})).unwrap();
        let routes=[Route{address:"192.168.0.5".parse().unwrap(),name:"Wi-Fi".into()},Route{address:"169.254.2.3".parse().unwrap(),name:"Ethernet".into()}];
        let expected=|route:&Binding|route.address.map(|v|v.to_string()).unwrap_or_default();
        assert_eq!(candidates(&input,&routes).unwrap().iter().map(expected).collect::<Vec<_>>(),["169.254.2.3","192.168.0.5",""]);
        input.host="10.3.0.5".into();input.prefer_link_local_ethernet=false;
        assert_eq!(candidates(&input,&routes).unwrap().iter().map(expected).collect::<Vec<_>>(),["","169.254.2.3","192.168.0.5"]);
        input.network_mode=Some("interface".into());input.interface_name=Some("wi-FI".into());
        assert_eq!(candidates(&input,&routes).unwrap()[0].name,"Wi-Fi");
        input.local_address=Some("10.1.2.3".into());
        assert_eq!(candidates(&input,&routes).unwrap()[0].strategy,"explicit-local-address");
    }
}
