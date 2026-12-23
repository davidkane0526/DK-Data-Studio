'use strict';
// Windows named-pipe listener used only as a scoped OS-backed selector lock.
// No traffic is parsed, acted on, or answered. The OS releases the pipe on
// process exit; no PID-age or stale-file inference is used.
const net=require('node:net'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
function canonical(userData){
 if(process.platform!=='win32'||typeof userData!=='string'||!path.isAbsolute(userData))return null;
 try{const stat=fs.lstatSync(userData);if(!stat.isDirectory()||stat.isSymbolicLink())return null;return fs.realpathSync.native(userData).toLowerCase();}catch{return null;}
}
async function acquire(userData){
 const root=canonical(userData);if(!root)return null;
 const key=crypto.createHash('sha256').update(root,'utf8').digest('hex'),name='\\\\.\\pipe\\dkds-official-selector-'+key;
 const server=net.createServer({pauseOnConnect:true},socket=>{socket.on('error',()=>{});socket.destroy();});
 let valid=false;
 const opened=await new Promise(resolve=>{
  let settled=false;const finish=value=>{if(settled)return;settled=true;resolve(value);};
  server.on('error',()=>{valid=false;finish(false);});server.on('close',()=>{valid=false;});
  try{server.listen({path:name,exclusive:true},()=>{valid=true;finish(true);});}catch{finish(false);}
 });
 if(!opened){try{server.close();}catch{}return null;}
 server.unref();
 const held=()=>valid&&server.listening===true&&canonical(userData)===root;
 return Object.freeze({held,close:()=>{valid=false;return new Promise(resolve=>server.close(()=>resolve()));}});
}
module.exports=Object.freeze({acquire});