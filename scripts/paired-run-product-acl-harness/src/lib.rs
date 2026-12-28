#![cfg(test)]
use std::io;
type Result<T>=std::result::Result<T,Box<dyn std::error::Error+Send+Sync>>;
fn reject()->io::Error{io::Error::new(io::ErrorKind::PermissionDenied,"product actor fixture")}
fn fail<T>()->Result<T>{Err(reject().into())}
#[path="../../../src-tauri/src/mcp_peer_run_control_ledger.rs"]mod run_control_ledger;
#[path="../../../src-tauri/src/mcp_peer_run_control_codec.rs"]mod codec;
#[path="../../../src-tauri/src/mcp_peer_run_control_ticket_broker.rs"]mod broker;
#[path="../../../src-tauri/src/mcp_peer_run_product_journal.rs"]mod journal;
#[path="../../../src-tauri/src/mcp_peer_run_control_journal.rs"]mod run_control_journal;
#[path="../../../src-tauri/src/mcp_peer_run_product_private_fs.rs"]mod private_fs;
#[path="../../../src-tauri/src/mcp_peer_run_product_manager.rs"]mod manager;
#[path="../../../src-tauri/src/mcp_peer_run_control_product_actor.rs"]mod actor;

#[path="../../../src-tauri/src/mcp_peer_run_control_native_actor.rs"]mod native_actor;
