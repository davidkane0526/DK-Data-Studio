//! Fixed independent SMB picker wire. There is no arbitrary path grant, command,
//! credential, shell or file write. Each pick result is a real OS selection.
use crate::{smb_files::Share,smb_selection::{self,Chosen},native_dialog,owner::{Owner,Witness,Echo,random}};
use serde::{Deserialize,Serialize,de::DeserializeOwned};
use serde_json::Value;
#[cfg(test)] use serde_json::json;
use std::io::{self,Read,Write};
pub(super) const COMMAND_CAP:usize=256*1024;
pub(super) const REPLY_CAP:usize=34*1024*1024;
const HELLO_CAP:usize=1024;
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Request{pub nonce:[u8;32],pub seq:u64,pub command:Command}
#[derive(Debug,Serialize,Deserialize)]
#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub(super) enum Command{
    Pick{}, List{scope:[u8;32],relative:String}, Read{scope:[u8;32],paths:Vec<String>},
    Revoke{scope:[u8;32]}, Close{},
}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Reply{pub nonce:[u8;32],pub seq:u64,pub result:Outcome}
#[derive(Debug,Serialize,Deserialize)]
#[serde(tag="kind",rename_all="snake_case",deny_unknown_fields)]
pub(super) enum Outcome{Ok{value:Value},Error{message:String}}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Selection{pub scope:[u8;32],pub identity:Chosen,pub picked_kind:PickedKind}
#[derive(Clone,Copy,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="snake_case")]
pub(super) enum PickedKind{MappedDrive,DirectUnc}
impl PickedKind{pub(super) fn label(self)->&'static str{match self{Self::MappedDrive=>"mapped-drive",Self::DirectUnc=>"direct-unc"}}}
struct Grant{selection:Selection,share:Share,_root:std::fs::File}
impl Grant{
    fn exact(&self,scope:&[u8;32])->bool{self.selection.scope==*scope}
}
pub(super) fn write_frame<T:Serialize>(out:&mut impl Write,value:&T,cap:usize)->Option<()>{
    let bytes=serde_json::to_vec(value).ok()?;
    if bytes.is_empty()||bytes.len()>cap{return None}
    let n=u32::try_from(bytes.len()).ok()?;
    out.write_all(&n.to_le_bytes()).ok()?;
    out.write_all(&bytes).ok()?;
    out.flush().ok()
}
pub(super) fn read_frame<T:DeserializeOwned>(input:&mut impl Read,cap:usize)->Option<T>{
    let mut prefix=[0;4];input.read_exact(&mut prefix).ok()?;
    let n=u32::from_le_bytes(prefix) as usize;
    if n==0||n>cap{return None}
    let mut bytes=vec![0;n];input.read_exact(&mut bytes).ok()?;
    serde_json::from_slice(&bytes).ok()
}
fn select(owner:&Owner)->Result<Option<Grant>,String>{
    let window=owner.picker_owner().ok_or("The exact picker owner is not in the foreground.")?;
    let selected=native_dialog::pick(window)?;
    if !owner.current(){return Err("The native picker owner changed.".into())}
    let Some(path)=selected else{return Ok(None)};
    // Evidence comes from the actual IShellItem result, not what the fixture
    // typed: the Windows Shell may return an already translated UNC.
    use std::path::{Component,Prefix};
    let picked_kind=match path.components().next(){
        Some(Component::Prefix(prefix))=>match prefix.kind(){
            Prefix::Disk(..)|Prefix::VerbatimDisk(..)=>PickedKind::MappedDrive,
            Prefix::UNC(..)|Prefix::VerbatimUNC(..)=>PickedKind::DirectUnc,
            _=>return Err("Select an ordinary mapped or UNC SMB directory.".into()),
        },_=>return Err("Select an ordinary mapped or UNC SMB directory.".into()),
    };
    let (share,identity)=smb_selection::open_picked(&path)?;
    let handle=share.hold_selected_root()?;
    if !owner.current(){return Err("The native picker owner changed.".into())}
    Ok(Some(Grant{selection:Selection{scope:random().ok_or("Cannot issue a native selection token.")?,identity,picked_kind},share,_root:handle}))
}
fn request(current:&mut Option<Grant>,owner:&Owner,command:Command)->Result<Value,String>{
    match command{
        Command::Pick{}=>{
            let Some(grant)=select(owner)? else{return Ok(Value::Null)};
            let value=serde_json::to_value(&grant.selection).map_err(|_|"Cannot encode native selection.")?;
            *current=Some(grant);Ok(value)
        }
        Command::List{scope,relative}=>{
            let grant=current.as_ref().filter(|g|g.exact(&scope)).ok_or("No current native SMB folder selection.")?;
            serde_json::to_value(grant.share.list(&relative)?).map_err(|_|"Cannot encode directory entries.".into())
        }
        Command::Read{scope,paths}=>{
            let grant=current.as_ref().filter(|g|g.exact(&scope)).ok_or("No current native SMB folder selection.")?;
            serde_json::to_value(grant.share.read(paths)?).map_err(|_|"Cannot encode selected files.".into())
        }
        Command::Revoke{scope}=>{
            if !current.as_ref().is_some_and(|g|g.exact(&scope)){return Err("No current native SMB folder selection.".into())}
            *current=None;Ok(Value::Null)
        }
        Command::Close{}=>{*current=None;Ok(Value::Null)}
    }
}
pub(super) fn helper()->bool{
    let Some(mut owner)=Owner::capture() else{return false};
    let mut input=io::stdin().lock();let mut output=io::stdout().lock();
    if write_frame(&mut output,&owner.witness,HELLO_CAP).is_none(){return false}
    let Some(echo)=read_frame::<Echo>(&mut input,HELLO_CAP) else{return false};
    if !owner.accept(echo){return false}
    let mut current=None;let mut seq=0u64;
    loop{
        if !owner.current(){return false}
        let Some(cmd)=read_frame::<Request>(&mut input,COMMAND_CAP) else{return false};
        if cmd.nonce!=owner.witness.nonce||seq.checked_add(1)!=Some(cmd.seq)||!owner.current(){return false}
        seq=cmd.seq;
        let exit=matches!(&cmd.command,Command::Close{});
        let result=match request(&mut current,&owner,cmd.command){
            Ok(value)=>Outcome::Ok{value},Err(message)=>Outcome::Error{message},
        };
        if !owner.current(){return false}
        let response=Reply{nonce:owner.witness.nonce,seq,result};
        if write_frame(&mut output,&response,REPLY_CAP).is_none(){return false}
        if exit{return true}
    }
}
#[cfg(feature="hosted-picker-fixture")]
pub(super) fn read_witness(input:&mut impl Read)->Option<Witness>{read_frame(input,HELLO_CAP)}
#[cfg(feature="hosted-picker-fixture")]
pub(super) fn echo(output:&mut impl Write,echo:&Echo)->Option<()>{write_frame(output,echo,HELLO_CAP)}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn fixed_no_path_or_credential_pick_and_strict_fields(){
        for bad in [
            r#"{"action":"pick","path":"Z:\\outside"}"#,
            r#"{"action":"pick","server":"nas"}"#,
            r#"{"action":"pick","user":"admin","password":"secret"}"#,
            r#"{"action":"pick","action":"close"}"#,
            r#"{"action":"open","path":"C:\\local"}"#,
            r#"{"action":"close","path":"."}"#,
        ]{
            assert!(serde_json::from_str::<Command>(bad).is_err(),"{bad}");
        }
        assert!(matches!(serde_json::from_str::<Command>(r#"{"action":"pick"}"#).unwrap(),Command::Pick{}));
        let scope=[7u8;32];
        let valid=json!({"action":"list","scope":scope,"relative":"folder/x"});
        assert!(matches!(serde_json::from_value::<Command>(valid).unwrap(),Command::List{..}));
        let bad=json!({"action":"list","scope":scope,"relative":"folder","path":"C:"});
        assert!(serde_json::from_value::<Command>(bad).is_err());
    }
    #[test]
    fn framed_input_caps_and_duplicate_identity(){
        let cap=64;
        let mut bad=(65u32).to_le_bytes().to_vec();bad.extend_from_slice(&[0;65]);
        assert!(read_frame::<Value>(&mut bad.as_slice(),cap).is_none());
        let truncated=[7u32.to_le_bytes().as_slice(),b"{}"].concat();
        assert!(read_frame::<Value>(&mut truncated.as_slice(),cap).is_none());
        let raw=format!(r#"{{"nonce":{},"seq":1,"seq":2,"command":{{"action":"pick"}}}}"#,serde_json::to_string(&[1u8;32]).unwrap());
        assert!(serde_json::from_str::<Request>(&raw).is_err());
    }
}
