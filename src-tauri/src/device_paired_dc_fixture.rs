//! Compile into the exact hosted branded two-app proof only.
//! This finite emulator does not connect to, or forward commands to, a device.
//! Commands below are only the exact ordinary two-point synthetic DC and
//! native-fixed SMU system-time compiler transcripts. The extra RD/DO values
//! are fixed finite synthetic fixtures, not real measurements or a general
//! KXCI command grammar. No command is forwarded to any instrument.
use std::sync::atomic::{AtomicU64,Ordering};
#[derive(Default)]
pub(super) struct Stats {
    pub starts:AtomicU64,pub point_reads:AtomicU64,pub system_starts:AtomicU64,
    pub system_stops:AtomicU64,pub zero:AtomicU64,
    pub time_starts:AtomicU64,pub time_rd_rows:AtomicU64,pub time_do_tables:AtomicU64,pub time_stops:AtomicU64,
}
#[derive(Default)]
pub(super) struct Exchange {
    identified:bool,
    last_query:u8,
    system_busy:u8,
    time_setup:u8,time_run:bool,time_rd:u8,time_do:u8,
}
pub(super) struct Reply { pub bytes:&'static [u8], pub delay_ms:u64 }
impl Exchange {
    pub(super) fn reply(&mut self, cmd:&[u8], stats:&Stats)->Option<Reply>{
        if cmd==b"*IDN?" {self.identified=true;return Some(Reply{bytes:b"KI4200A,1498377,V1.14\0",delay_ms:0})}
        if !self.identified{return None}
        let (bytes,delay_ms):(&[u8],u64)=match cmd{
            b"*OPT?"=>(b"SMU1,SMU2\0",0),
            b"EX SystemUtil instrumentinfo(,4096,)"=>{self.last_query=1;(b"OK\0",0)},
            b"EX SystemUtil remotemoduleinfo(,4096,)"=>{self.last_query=2;(b"OK\0",0)},
            b"EX SystemUtil systeminfo(,2048,)"=>{self.last_query=3;(b"OK\0",0)},
            b"GN result"=>{let q=std::mem::take(&mut self.last_query);match q{
                1=>(b"slotno:1,name:SMU1,model:KISMU4200,serialno:SMU001,hwver:1.0,fwver:1.0,caldate:Jan 01, 2025,caldue:Jan 01, 2026,slotno:2,name:SMU2,model:KISMU4200,serialno:SMU002,hwver:1.0,fwver:1.0,caldate:Jan 01, 2025,caldue:Jan 01, 2026\0",0),
                2=>(b"\0",0),
                3=>(b"serialno:1498377,swver:4200A-852-1.0,platformver:4200A-300-1,clariusver:V1.14\0",0),
                _=>return None,
            }},
            b":ERROR:LAST:GET"=>(b"No error (0)\0",0),
            // A busy system sweep optionally probes the next timestamp.
            // Exact selected two-point fixture has not produced a live row;
            // 0 is the runner's documented ambiguous/unavailable preview.
            b"RD 'CH1T',1" if self.time_run&&self.system_busy>0&&self.time_rd==0=>{self.time_rd=1;(b"0.05\0",20)},
            b"RD 'V1',1" if self.time_run&&self.system_busy>0&&self.time_rd==1=>{self.time_rd=2;(b"N0.1\0",20)},
            b"RD 'I1',1" if self.time_run&&self.system_busy>0&&self.time_rd==2=>{self.time_rd=3;(b"N1E-9\0",20)},
            b"RD 'V2',1" if self.time_run&&self.system_busy>0&&self.time_rd==3=>{self.time_rd=4;(b"N0\0",20)},
            b"RD 'I2',1" if self.time_run&&self.system_busy>0&&self.time_rd==4=>{self.time_rd=5;stats.time_rd_rows.fetch_add(1,Ordering::AcqRel);(b"N0\0",20)},
            b"RD 'CH1T',2" if self.time_run&&self.system_busy>0&&self.time_rd==5=>(b"0\0",20),
            b"RD 'CH1T',1" if !self.time_run&&self.system_busy>0=>(b"0\0",20),
            b"SP"=>{match self.system_busy{
                0=>(b"0\0",0),
                1=>{self.system_busy=0;(b"1\0",60)},
                _=>{self.system_busy-=1;(b"16\0",60)},
            }},
            b"US"=>{stats.starts.fetch_add(1,Ordering::AcqRel);(b"ACK\0",45)},
            b"ME1"=>{
                if self.system_busy!=0||(self.time_setup!=0&&self.time_setup!=4){return None}
                stats.starts.fetch_add(1,Ordering::AcqRel);stats.system_starts.fetch_add(1,Ordering::AcqRel);
                self.time_run=self.time_setup==4;self.time_rd=0;self.time_do=0;
                if self.time_run{stats.time_starts.fetch_add(1,Ordering::AcqRel);self.system_busy=40;}
                else{self.system_busy=14;}
                (b"ACK\0",100)
            },
            b"ME4"=>{if self.time_run&&self.system_busy>0{stats.time_stops.fetch_add(1,Ordering::AcqRel);}self.system_busy=0;stats.system_stops.fetch_add(1,Ordering::AcqRel);(b"ACK\0",45)},
            b"TI1"=>{stats.point_reads.fetch_add(1,Ordering::AcqRel);(b"NAI+1.0000E-09\0",45)},
            b"DO 'V1'" if self.time_run&&self.system_busy==0&&self.time_do==0=>{self.time_do=1;(b"N0.1,N0.1\0",45)},
            b"DO 'I1'" if self.time_run&&self.system_busy==0&&self.time_do==1=>{self.time_do=2;(b"N1E-9,N2E-9\0",45)},
            b"DO 'V2'" if self.time_run&&self.system_busy==0&&self.time_do==2=>{self.time_do=3;(b"N0,N0\0",45)},
            b"DO 'I2'" if self.time_run&&self.system_busy==0&&self.time_do==3=>{self.time_do=4;(b"N0,N0\0",45)},
            b"DO 'CH1T'" if self.time_run&&self.system_busy==0&&self.time_do==4=>{self.time_do=5;stats.time_do_tables.fetch_add(1,Ordering::AcqRel);(b"0.05,0.17\0",45)},
            b"DO 'I1'" if !self.time_run&&self.system_busy==0=>(b"N1E-9,N2E-9\0",45),
            b"DO 'CH1T'" if !self.time_run&&self.system_busy==0=>(b"0,0.12\0",45),
            b"ZE"|b"DV1"|b"DV2"=>{self.system_busy=0;stats.zero.fetch_add(1,Ordering::AcqRel);(b"ACK\0",30)},
            b"DE"|b"BC"=>{self.time_setup=0;self.time_run=false;(b"ACK\0",25)},
            b"WT 0.05" if self.time_setup==0=>{self.time_setup=1;(b"ACK\0",25)},
            b"IN 0.1" if self.time_setup==1=>{self.time_setup=2;(b"ACK\0",25)},
            b"NR 2" if self.time_setup==2=>{self.time_setup=3;(b"ACK\0",25)},
            b"LI 'V1','I1','V2','I2'" if self.time_setup==3=>{self.time_setup=4;(b"ACK\0",25)},
            b"UL"|b":ERROR:LAST:CLEAR"|b"EM 1,0"|b"IT2"|b"IT1"|
            b"DV1,0,0,0.01"|b"DV2,0,0,0.01"|b"DV1,0,0.1,0.01"|b"RG 1,1E-7"|b"RG 2,1E-7"|
            b"CH1"|b"CH2"|b"CH1,'V1','I1',1,1"|b"CH1,'V1','I1',1,3"|b"CH2,'V2','I2',1,3"|b"SS"|b"ST 1,1"|b"ST 2,1"|
            b"VC1,0.1,0.01"|b"VC2,0,0.01"|b"DT 0"|b"HT 0"|b"VR1,0,0.1,0.1,0.01"|b"EC 1"|b"RS 7"|b"SM"|b"DM2"|b"LI 'I1'"|b"MD"=>(b"ACK\0",25),
            _=>return None,
        };
        Some(Reply{bytes,delay_ms})
    }
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn finite_exact_synthetic_transcript(){
  let st=Stats::default();let mut e=Exchange::default();
  assert!(e.reply(b"US",&st).is_none());
  for cmd in [b"*IDN?".as_slice(),b"*OPT?",b"SP",b"UL",b"EX SystemUtil instrumentinfo(,4096,)",b"GN result",b"EX SystemUtil remotemoduleinfo(,4096,)",b"GN result",b"EX SystemUtil systeminfo(,2048,)",b"GN result",b"DE",b":ERROR:LAST:GET",b":ERROR:LAST:CLEAR",b"EM 1,0",b"US",b"BC",b"IT2",b"DV1,0,0,0.01",b"RG 1,1E-7",b"DV2,0,0,0.01",b"RG 2,1E-7",b"TI1",b"DV1,0,0.1,0.01",b"TI1",b"DV2",b"DV1",b"BC",b"CH1",b"CH2",b"CH1,'V1','I1',1,1",b"CH2,'V2','I2',1,3",b"SS",b"ST 1,1",b"VC2,0,0.01",b"ST 2,1",b"DT 0",b"HT 0",b"VR1,0,0.1,0.1,0.01",b"EC 1",b"RS 7",b"SM",b"DM2",b"LI 'I1'",b"MD",b"ME1"]{assert!(e.reply(cmd,&st).is_some(),"{:?}",cmd);}
  assert!(e.reply(b"DO 'I1'",&st).is_none());assert!(e.reply(b"ME1",&st).is_none());assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"16\0");
  assert!(e.reply(b"ME4",&st).is_some());assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"0\0");assert!(e.reply(b"ZE",&st).is_some());
  for cmd in [b"EX DKTSsmu Smupulse()".as_slice(),b":PMU:EXECUTE",b"DV1,0,100,0.01",b"GN result",b"AB",b"US\n"]{assert!(e.reply(cmd,&st).is_none());}
  assert_eq!(st.starts.load(Ordering::Acquire),2);assert_eq!(st.point_reads.load(Ordering::Acquire),2);assert_eq!(st.system_starts.load(Ordering::Acquire),1);assert_eq!(st.system_stops.load(Ordering::Acquire),1);assert_eq!(st.zero.load(Ordering::Acquire),3);
 }
 fn time_setup(e:&mut Exchange,st:&Stats){
  for cmd in [b"EM 1,0".as_slice(),b"BC",b"DE",b"CH1",b"CH2",b"CH1,'V1','I1',1,3",b"CH2,'V2','I2',1,3",b"SS",b"VC1,0.1,0.01",b"ST 1,1",b"VC2,0,0.01",b"ST 2,1",b"RG 1,1E-7",b"RG 2,1E-7",b"EC 1",b"IT1",b"RS 7",b"SM",b"DM2",b"WT 0.05",b"IN 0.1",b"NR 2",b"LI 'V1','I1','V2','I2'",b"MD"]{assert!(e.reply(cmd,st).is_some(),"{:?}",cmd);}
 }
 #[test]fn fixed_time_finite_complete_and_real_partial_prefix_stop(){
  let st=Stats::default();let mut e=Exchange::default();e.reply(b"*IDN?",&st).unwrap();
  assert!(e.reply(b"NR 2",&st).is_none());time_setup(&mut e,&st);e.reply(b"ME1",&st).unwrap();
  assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"16\0");assert!(e.reply(b"RD 'I1',1",&st).is_none());
  for (cmd,out) in [(b"RD 'CH1T',1".as_slice(),b"0.05\0".as_slice()),(b"RD 'V1',1",b"N0.1\0"),(b"RD 'I1',1",b"N1E-9\0"),(b"RD 'V2',1",b"N0\0"),(b"RD 'I2',1",b"N0\0"),(b"RD 'CH1T',2",b"0\0")]{assert_eq!(e.reply(cmd,&st).unwrap().bytes,out);}
  assert!(e.reply(b"DO 'V1'",&st).is_none());for _ in 0..38 {assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"16\0");}
  assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"1\0");
  for (cmd,out) in [(b"DO 'V1'".as_slice(),b"N0.1,N0.1\0".as_slice()),(b"DO 'I1'",b"N1E-9,N2E-9\0"),(b"DO 'V2'",b"N0,N0\0"),(b"DO 'I2'",b"N0,N0\0"),(b"DO 'CH1T'",b"0.05,0.17\0")]{assert_eq!(e.reply(cmd,&st).unwrap().bytes,out);}
  e.reply(b"ZE",&st).unwrap();e.reply(b"DE",&st).unwrap();time_setup(&mut e,&st);e.reply(b"ME1",&st).unwrap();
  for cmd in [b"RD 'CH1T',1".as_slice(),b"RD 'V1',1",b"RD 'I1',1",b"RD 'V2',1",b"RD 'I2',1",b"RD 'CH1T',2"]{assert!(e.reply(cmd,&st).is_some());}
  e.reply(b"ME4",&st).unwrap();assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"0\0");e.reply(b"SS",&st).unwrap();e.reply(b"ZE",&st).unwrap();e.reply(b"DE",&st).unwrap();
  assert_eq!(st.time_starts.load(Ordering::Acquire),2);assert_eq!(st.time_rd_rows.load(Ordering::Acquire),2);assert_eq!(st.time_do_tables.load(Ordering::Acquire),1);assert_eq!(st.time_stops.load(Ordering::Acquire),1);
  for cmd in [b"WT 20".as_slice(),b"NR 3",b"IN 100",b"RD 'V3',1",b"EX any()"]{assert!(e.reply(cmd,&st).is_none());}
 }
 #[test]fn natural_system_completion_returns_two_fixed_samples(){
  let st=Stats::default();let mut e=Exchange::default();
  e.reply(b"*IDN?",&st).unwrap();e.reply(b"ME1",&st).unwrap();
  for _ in 0..13{assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"16\0");assert_eq!(e.reply(b"RD 'CH1T',1",&st).unwrap().bytes,b"0\0")}
  assert!(e.reply(b"RD 'I1',1",&st).is_none()); // no fabricated live sample
  assert_eq!(e.reply(b"SP",&st).unwrap().bytes,b"1\0");assert_eq!(e.reply(b"DO 'I1'",&st).unwrap().bytes,b"N1E-9,N2E-9\0");assert_eq!(e.reply(b"DO 'CH1T'",&st).unwrap().bytes,b"0,0.12\0");
 }
}
