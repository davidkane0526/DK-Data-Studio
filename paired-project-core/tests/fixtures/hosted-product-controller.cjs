'use strict';
// Exact hosted detached controller only. Two genuine sealed packaged main
// processes, each with dedicated inherited fd3/fd4 control. Physical click
// validates exact owned HWND/process and foreground; no network except test loopback.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net');
const {spawn,execFileSync}=require('node:child_process'),{once}=require('node:events');
const root=fs.realpathSync.native(process.env.DKDS_HOSTED_PRODUCT_ROOT),temp=fs.realpathSync.native(process.env.RUNNER_TEMP);
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||path.dirname(root)!==temp||!/^dkds-native-product-proof-[a-f0-9]{32}$/i.test(path.basename(root)))throw Error('Exact hosted product fixture only');
const cap=512*1024,wait=ms=>new Promise(r=>setTimeout(r,ms));
const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
const clickScript=path.join(__dirname,'hosted-product-click.ps1');
function frameReader(stream){
 const iterator=stream[Symbol.asyncIterator]();let buffer=Buffer.alloc(0);
 return async()=>{for(;;){if(buffer.length>=4){const n=buffer.readUInt32BE(0);if(!n||n>cap)throw Error('frame cap');if(buffer.length>=n+4){const result=JSON.parse(buffer.subarray(4,n+4).toString('utf8'));buffer=buffer.subarray(n+4);return result;}}
 const row=await iterator.next();if(row.done)throw Error('fixture EOF');if(!Buffer.isBuffer(row.value)||buffer.length+row.value.length>cap+65536)throw Error('frame cap');buffer=Buffer.concat([buffer,row.value]);}};
}
async function send(stream,value){const b=Buffer.from(JSON.stringify(value)),h=Buffer.alloc(4);assert.ok(b.length>0&&b.length<=cap);h.writeUInt32BE(b.length);await new Promise((r,j)=>stream.write(Buffer.concat([h,b]),e=>e?j(e):r()));}
async function bounded(p,label,ms=40000){let timer;try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms)})]);}finally{clearTimeout(timer);}}
const children=[];
async function launch(role){
 const exe=path.join(root,role,'DK Data Studio.exe');assert.ok(fs.existsSync(exe));
 const child=spawn(exe,[],{cwd:path.dirname(exe),stdio:['ignore',process.stderr,process.stderr,'pipe','pipe'],windowsHide:false,shell:false,detached:false});
 children.push(child);child.stdio[3].on('error',()=>{});
 const exit=once(child,'exit');void exit.catch(()=>{});
 const read=frameReader(child.stdio[4]),write=value=>send(child.stdio[3],value);
 const ready=await bounded(read(),role+' ready');assert.equal(ready.kind,'ready');assert.equal(ready.role,role);assert.equal(ready.count,1);
 function click(target){
  assert.ok(['main-action','modal-approve','modal-cancel'].includes(target.target));assert.match(target.hwnd,/^[0-9a-f]{16}$/);assert.ok(Number.isInteger(target.x)&&Number.isInteger(target.y));
  execFileSync(ps,['-NoProfile','-NonInteractive','-File',clickScript,'-OwnerPid',String(child.pid),'-Hwnd',target.hwnd,'-X',String(target.x),'-Y',String(target.y),'-ExpectedExe',exe],{timeout:8000,windowsHide:true,stdio:'inherit'});
 }
 async function request(domain,request,{gesture=false,decision='none',modals=0,ok=true}={}){
  await write({kind:'request',domain,request,gesture,decision});let result;
  for(;;){result=await bounded(read(),role+' '+request.action);if(result.kind==='target'){click(result);continue}break;}
  assert.equal(result.kind,'result');assert.equal(result.ok,ok,role+' '+request.action+' outcome');assert.equal(result.modals,modals,role+' '+request.action+' modal count');return result.value;
 }
 async function scenario(action){await write({kind:'scenario',action});const result=await bounded(read(),role+' scenario');assert.equal(result.kind,'scenario-result');return result.value;}
 async function end(){await write({kind:'end'});const result=await bounded(read(),role+' end');assert.equal(result.kind,'ended');const [code]=await bounded(exit,role+' exit',10000);assert.equal(code,0);}
 return {role,request,scenario,end,child};
}
async function port(){
 const listener=net.createServer();await new Promise((r,j)=>listener.listen(0,'127.0.0.1',r).on('error',j));const p=listener.address().port;await new Promise(r=>listener.close(r));assert.ok(p>=1024&&p!==8766);return p;
}
async function refused(port){
 const end=Date.now()+15000;
 while(Date.now()<end){
  const result=await new Promise(resolve=>{const socket=net.createConnection({host:'127.0.0.1',port});let done=false;const finish=v=>{if(done)return;done=true;socket.destroy();resolve(v);};socket.on('connect',()=>finish('connected'));socket.on('error',e=>finish(e.code));socket.setTimeout(6000,()=>finish('timeout'));});
  if(result==='ECONNREFUSED')return;
  if(result!=='connected')throw Error('Unexpected closed listener result '+result);
  await wait(250);
 }
 throw Error('Exact scoped listener remained active');
}
async function main(){
 const server=await launch('server'),client=await launch('client');
 for(const host of [server,client]){const status=await host.request('peer',{action:'status'});assert.equal(status.initialized,false);assert.equal(status.revision,0);}
 const si=await server.request('peer',{action:'initialize'},{gesture:true}),ci=await client.request('peer',{action:'initialize'},{gesture:true});
 assert.equal(si.initialized,true);assert.equal(ci.initialized,true);
 const canceled=await server.request('peer',{action:'pair',card:ci.ownCard},{gesture:true,decision:'cancel',modals:1});assert.equal(canceled.revision,0);
 const sp=await server.request('peer',{action:'pair',card:ci.ownCard},{gesture:true,decision:'approve',modals:1});
 const cp=await client.request('peer',{action:'pair',card:si.ownCard},{gesture:true,decision:'approve',modals:1});
 assert.equal(sp.revision,1);assert.equal(cp.revision,1);assert.equal(sp.peers.length,1);assert.equal(cp.peers.length,1);
 const p=await port();
 const share={action:'share',peer:sp.peers[0].id,fingerprint:sp.peers[0].fingerprint,revision:sp.revision,index:0,address:'127.0.0.1',port:p};
 const denied=await server.request('project',share,{gesture:true,decision:'cancel',modals:1});assert.equal(denied.sharing,null);await refused(p);
 const sharing=await server.request('project',share,{gesture:true,decision:'approve',modals:1});assert.equal(sharing.sharing.address,'127.0.0.1:'+p);
 const same=await server.request('project',share,{gesture:true,decision:'none',modals:0});assert.equal(same.sharing.address,sharing.sharing.address);
 const receive={action:'receive',peer:cp.peers[0].id,fingerprint:cp.peers[0].fingerprint,revision:cp.revision,index:0,address:'127.0.0.1',target:'127.0.0.1',port:p};
 const view=await client.request('project',receive,{gesture:true,decision:'approve',modals:1});assert.equal(view.view.address,'127.0.0.1:'+p);
 const index=await client.request('project',{action:'read_index',offset:0});assert.equal(index.projectId,'server-current-project');assert.equal(index.tables.length,1);
 assert.equal(index.tables[0].classification,'dkts-committed');assert.deepEqual(index.tables[0].columns.map(c=>c.id),['vd']);assert.ok(!JSON.stringify(index).includes('PRIVATE_CAPTURED_LABEL'));
 const workflows=await client.request('project',{action:'read_workflows',offset:0});assert.equal(workflows.projectId,'server-current-project');assert.equal(workflows.rows[0].test.name,'Fixture test');
 const table=index.tables[0];await client.request('project',{action:'select_table',artifact_id:table.id,lifetime:table.lifetime,revision:table.revision});
 const rows=await client.request('project',{action:'read_rows',start:0,limit:2});assert.deepEqual(rows.values,[[111111],[222222]]);assert.ok(!JSON.stringify(rows).includes('888888'));
 const sameView=await client.request('project',receive,{gesture:true,decision:'none',modals:0});assert.equal(sameView.view.address,view.view.address);
 await server.scenario('append');await server.scenario('rename');
 const changed=await client.request('project',{action:'read_index',offset:0});assert.equal(changed.projectId,'server-current-project');assert.equal(changed.tables.length,2);
 const renamed=await client.request('project',{action:'read_workflows',offset:0});assert.equal(renamed.rows[0].test.name,'Renamed current test');
 const added=changed.tables.find(t=>t.id==='new-result');assert.ok(added);await client.request('project',{action:'select_table',artifact_id:added.id,lifetime:added.lifetime,revision:added.revision});
 const more=await client.request('project',{action:'read_rows',start:0,limit:2});assert.deepEqual(more.values,[[333333],[444444]]);
 await server.scenario('change');await refused(p);
 await client.request('project',{action:'read_index',offset:0},{ok:false});
 assert.equal(await server.scenario('count'),2);assert.equal(await client.scenario('count'),1);
 await server.end();await client.end();
 console.log('PASS actual packaged Electron trusted physical pair/share/receive Cancel/Approve, same-route no-repeat, native TLS typed current project/index/workflows/rows live rename/new result, scope revoke and own Store preserved.');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{for(const child of children){if(child.exitCode===null&&child.signalCode===null){try{child.kill()}catch{}}}});
