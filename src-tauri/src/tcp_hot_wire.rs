//! Exact private native target/provider TCP adoption wire types. No socket operations or public IPC.
use crate::main_hot_transaction::MainOwner;
use serde::{Deserialize,Serialize};
use serde_json::Value;
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct NativeGrant{pub token:String,pub session_id:String,pub claimed_plugin_id:String}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Witness{
 pub schema:u32,pub owner:MainOwner,pub lease_id:String,pub native_grant:NativeGrant,pub state:Value,pub runtime_state:Value,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Receipt{
 pub schema:u32,pub ticket:String,pub owner:MainOwner,pub previous_owner:MainOwner,pub checkpoint_receipt:String,pub lease_id:String,
 #[serde(skip_serializing_if="Option::is_none")] pub rollback_of_ticket:Option<String>,
 pub native_grant:NativeGrant,pub state:Value,pub runtime_state:Value,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProviderWitness{
 pub provider_owner:MainOwner,pub target_owner:MainOwner,pub lease_id:String,pub session:Value,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProviderReceipt{
 pub schema:u32,pub ticket:String,pub owner:MainOwner,pub previous_owner:MainOwner,pub checkpoint_receipt:String,
 pub provider:ProviderIdentity,pub lease_id:String,pub connection_lease_id:String,
 pub native_grant:NativeGrant,pub session:Value,
 #[serde(skip_serializing_if="Option::is_none")]pub rollback_of_ticket:Option<String>,
}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProviderIdentity{pub plugin_id:String,pub version:String}
