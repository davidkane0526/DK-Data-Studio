//! Shared exact current native project document/mount identity.
use serde::{Deserialize,Serialize};
pub(crate) const MAX_SAFE:u64=9_007_199_254_740_991;
pub(crate) fn id(s:&str)->bool{!s.is_empty()&&s.len()<=160&&!s.chars().any(char::is_control)}
#[derive(Debug,Clone,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct ParentScope{
    project_id:String,tab_id:String,mount:u64,
}
impl ParentScope{
    pub(crate) fn checked(project_id:String,tab_id:String,mount:u64)->Option<Self>{
        let row=Self{project_id,tab_id,mount};row.valid().then_some(row)
    }
    pub(crate) fn valid(&self)->bool{id(&self.project_id)&&id(&self.tab_id)&&(1..=MAX_SAFE).contains(&self.mount)}
    pub(crate) fn project_id(&self)->&str{&self.project_id}
}
