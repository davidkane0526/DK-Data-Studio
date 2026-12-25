//! No binding or OS changes. Validates a local Windows IPv4 interface selection
//! for a future guarded private host. The overlay/destination is never identity.
use std::net::Ipv4Addr;

pub(super) fn private_address(ip: Ipv4Addr) -> bool {
    // IPv4 RFC1918 only. No loopback, link-local, shared CGNAT, wildcard,
    // multicast or Internet/public address in this companion LAN mode.
    ip.is_private()
}
pub(super) fn usable_host(ip: Ipv4Addr, prefix: u8) -> bool {
    // Initially ordinary subnets only. Don't silently treat /31 or /32
    // overlay settings as a private Ethernet/Wi-Fi network.
    if !private_address(ip) || !(8..=30).contains(&prefix) {
        return false;
    }
    let mask = u32::MAX << (32 - prefix);
    let value = u32::from(ip);
    let network = Ipv4Addr::from(value & mask);
    let broadcast = Ipv4Addr::from(value | !mask);
    private_address(network) && private_address(broadcast) && ip != network && ip != broadcast
}

pub(super) fn same_subnet(left: Ipv4Addr, right: Ipv4Addr, prefix: u8) -> bool {
    if left == right || !usable_host(left, prefix) || !usable_host(right, prefix) {
        return false;
    }
    let mask = u32::MAX << (32 - prefix);
    (u32::from(left) & mask) == (u32::from(right) & mask)
}

#[cfg(windows)]
mod native {
    use super::*;
    use windows_sys::Win32::{
        NetworkManagement::{
            IpHelper::{
                GetIfEntry2, GetIpInterfaceEntry, GetUnicastIpAddressEntry, GetUnicastIpAddressTable, FreeMibTable, MIB_IF_ROW2,
                MIB_IPINTERFACE_ROW, MIB_UNICASTIPADDRESS_ROW, MIB_UNICASTIPADDRESS_TABLE,
            },
            Ndis::{IfOperStatusUp, NET_LUID_LH},
        },
        Networking::WinSock::{
            IpDadStatePreferred, AF_INET, IN_ADDR, IN_ADDR_0, SOCKADDR_IN, SOCKADDR_INET,
        },
    };

    #[derive(serde::Serialize,Debug,PartialEq,Eq)]
    pub(crate) struct PrivateInterfaceRow{pub(crate) index:u32,pub(crate) address:String,pub(crate) name:String}
    struct UnicastTable(*mut MIB_UNICASTIPADDRESS_TABLE);
    impl Drop for UnicastTable{
        fn drop(&mut self){if !self.0.is_null(){unsafe{FreeMibTable(self.0.cast());}}}
    }
    // Display candidates only, not authority. Every row is independently
    // checked using the same exact existing selected-interface validator.
    pub(crate) fn list_private_interfaces()->Vec<PrivateInterfaceRow>{
        let mut raw=std::ptr::null_mut();
        if unsafe{GetUnicastIpAddressTable(AF_INET,&mut raw)}!=0||raw.is_null(){return Vec::new()}
        let table=UnicastTable(raw);
        let count=unsafe{(*table.0).NumEntries} as usize;
        if count>4096{return Vec::new()}
        let rows=unsafe{std::slice::from_raw_parts(std::ptr::addr_of!((*table.0).Table).cast::<MIB_UNICASTIPADDRESS_ROW>(),count)};
        let mut output=Vec::new();
        for row in rows{
            if output.len()>=64{break}
            if unsafe{row.Address.si_family}!=AF_INET{continue}
            let ip=Ipv4Addr::from(unsafe{row.Address.Ipv4.sin_addr.S_un.S_addr}.to_ne_bytes());
            if SelectedPrivateInterface::checked(row.InterfaceIndex,ip).is_none(){continue}
            if output.iter().any(|old:&PrivateInterfaceRow|old.index==row.InterfaceIndex&&old.address==ip.to_string()){continue}
            let mut iface=MIB_IF_ROW2{InterfaceIndex:row.InterfaceIndex,..Default::default()};
            if unsafe{GetIfEntry2(&mut iface)}!=0{continue}
            let len=iface.Alias.iter().position(|v|*v==0).unwrap_or(iface.Alias.len());
            let name:String=String::from_utf16_lossy(&iface.Alias[..len]).chars().filter(|c|!c.is_control()).take(96).collect();
            output.push(PrivateInterfaceRow{index:row.InterfaceIndex,address:ip.to_string(),name});
        }
        output
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub(crate) struct SelectedPrivateInterface {
        address: Ipv4Addr,
        index: u32,
        luid: u64,
        prefix: u8,
    }
    impl SelectedPrivateInterface {
        // Native UI chooses an interface index/address pair before this read;
        // a display name or renderer-supplied MAC/address is not evidence.
        pub(crate) fn checked(index: u32, address: Ipv4Addr) -> Option<Self> {
            if index == 0 || !private_address(address) {
                return None;
            }
            let mut interface = MIB_IF_ROW2 {
                InterfaceIndex: index,
                ..Default::default()
            };
            if unsafe { GetIfEntry2(&mut interface) } != 0
                || interface.InterfaceIndex != index
                || interface.OperStatus != IfOperStatusUp
            {
                return None;
            }
            let luid = unsafe { interface.InterfaceLuid.Value };
            if luid == 0 {
                return None;
            }
            let local = NET_LUID_LH { Value: luid };
            let mut ip_interface = MIB_IPINTERFACE_ROW {
                Family: AF_INET,
                InterfaceLuid: local,
                ..Default::default()
            };
            if unsafe { GetIpInterfaceEntry(&mut ip_interface) } != 0
                || ip_interface.InterfaceIndex != index
                || unsafe { ip_interface.InterfaceLuid.Value } != luid
                || !ip_interface.Connected
                || ip_interface.WeakHostReceive
                || ip_interface.WeakHostSend
            {
                return None;
            }
            let expected = SOCKADDR_IN {
                sin_family: AF_INET,
                sin_addr: IN_ADDR {
                    S_un: IN_ADDR_0 {
                        S_addr: u32::from_ne_bytes(address.octets()),
                    },
                },
                ..Default::default()
            };
            let mut row = MIB_UNICASTIPADDRESS_ROW {
                Address: SOCKADDR_INET { Ipv4: expected },
                InterfaceLuid: local,
                ..Default::default()
            };
            if unsafe { GetUnicastIpAddressEntry(&mut row) } != 0
                || row.InterfaceIndex != index
                || unsafe { row.InterfaceLuid.Value } != luid
                || unsafe { row.Address.si_family } != AF_INET
                || unsafe { row.Address.Ipv4.sin_addr.S_un.S_addr }
                    != u32::from_ne_bytes(address.octets())
                || row.DadState != IpDadStatePreferred
                || row.SkipAsSource
                || row.ValidLifetime == 0
                || row.PreferredLifetime == 0
                || !usable_host(address, row.OnLinkPrefixLength)
            {
                return None;
            }
            Some(Self {
                address,
                index,
                luid,
                prefix: row.OnLinkPrefixLength,
            })
        }
        pub(crate) fn current(&self) -> bool {
            Self::checked(self.index, self.address) == Some(*self)
        }
        // Supplemental exposure control for the planned listener, not
        // cryptographic authentication or proof of ingress physical origin.
        pub(crate) fn current_on_link_peer(&self, peer: Ipv4Addr) -> bool {
            same_subnet(self.address, peer, self.prefix) && self.current()
        }
        pub(crate) fn address(&self) -> Ipv4Addr {
            self.address
        }
    }
}
#[cfg(windows)]
pub(crate) use native::{SelectedPrivateInterface,list_private_interfaces};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_ordinary_rfc1918_unicast_host_subnets() {
        for value in ["10.1.1.3", "172.16.5.19", "192.168.1.12"] {
            assert!(usable_host(value.parse().unwrap(), 24))
        }
        for value in [
            "0.0.0.0",
            "8.8.8.8",
            "100.64.1.1",
            "169.254.1.1",
            "127.0.0.1",
            "172.32.0.1",
            "224.0.0.1",
            "192.168.1.0",
            "192.168.1.255",
        ] {
            assert!(!usable_host(value.parse().unwrap(), 24))
        }
        assert!(!usable_host("192.168.1.4".parse().unwrap(), 7));
        assert!(!usable_host("192.168.1.4".parse().unwrap(), 31));
    }
    #[cfg(windows)]
    #[test]
    fn actual_list_reuses_exact_private_selection_never_loopback_or_generic_interface(){
        let rows=list_private_interfaces();
        assert!(rows.len()<=64);
        for row in rows{
            assert!(row.index>0);assert!(row.name.chars().count()<=96);assert!(!row.name.chars().any(char::is_control));
            let ip:Ipv4Addr=row.address.parse().unwrap();assert!(private_address(ip));
            assert!(SelectedPrivateInterface::checked(row.index,ip).is_some());
        }
    }
    #[test]
    fn future_listener_admission_checks_only_distinct_selected_subnet_hosts() {
        let local = "192.168.12.13".parse().unwrap();
        assert!(same_subnet(local, "192.168.12.14".parse().unwrap(), 24));
        assert!(!same_subnet(local, "192.168.13.14".parse().unwrap(), 24));
        assert!(!same_subnet(local, "192.168.12.0".parse().unwrap(), 24));
        assert!(!same_subnet(local, local, 24));
    }
}
