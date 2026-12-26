'use strict';
// Disposable synthetic peer only. No filesystem path/session/credentials,
// no native signer or real instrument. Actual Node child pipes exercise the
// production parent's fixed LE frame and exact child lifecycle.
const mode=process.argv[2]||'normal';
const nonce=Array(32).fill(37),created='0123456789abcdef';
const hello={nonce,parent_pid:process.ppid,parent_created:created,helper_pid:process.pid};
if(mode==='bad-witness')hello.parent_pid++;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function frame(value){const body=Buffer.from(typeof value==='string'?value:JSON.stringify(value),'utf8'),head=Buffer.alloc(4);head.writeUInt32LE(body.length);return Buffer.concat([head,body]);}
function reply(value,seq){
 const message={nonce,seq,result:{kind:'ok',value}};
 if(mode==='bad-nonce')message.nonce=Array(32).fill(99);
 if(mode==='bad-seq')message.seq++;
 if(mode==='oversize'){const b=Buffer.alloc(4);b.writeUInt32LE(34*1024*1024+1);process.stdout.write(b);return;}
 if(mode==='duplicate'){process.stdout.write(frame('{"nonce":'+JSON.stringify(nonce)+',"seq":'+seq+',"seq":'+seq+',"result":{"kind":"ok","value":null}}'));return;}
 const bytes=frame(message);
 if(mode==='pipeline'){process.stdout.write(Buffer.concat([bytes,bytes]));return;}
 if(mode==='unsolicited'){process.stdout.write(bytes,()=>setTimeout(()=>process.stdout.write(bytes),20));return;}
 // Force a real fragmented header and body across inherited OS pipes.
 process.stdout.write(bytes.subarray(0,2));setTimeout(()=>{process.stdout.write(bytes.subarray(2,7));setTimeout(()=>process.stdout.write(bytes.subarray(7)),1);},1);
}
let incoming=Buffer.alloc(0),echo=false,seq=0,picks=0,scope=null;
process.stdin.on('data',chunk=>{
 incoming=Buffer.concat([incoming,chunk]);
 while(incoming.length>=4){
  const n=incoming.readUInt32LE(0);if(n===0||n>256*1024)process.exit(2);
  if(incoming.length<n+4)return;
  const row=JSON.parse(incoming.subarray(4,4+n).toString('utf8'));incoming=incoming.subarray(n+4);
  if(!echo){if(!same(row.witness,hello)||row.window!==1234)process.exit(3);echo=true;continue;}
  if(!same(row.nonce,nonce)||row.seq!==++seq)process.exit(4);
  const cmd=row.command;
  if(cmd.action==='pick'){
   if(Object.keys(cmd).join()!=='action')process.exit(5);
   if(mode==='stall'){process.stderr.write('synthetic-pick-received\n');continue;} // exact child only
   picks++;
   if(picks===2){reply(null,seq);continue;}
   scope=Array(32).fill(picks+10);
   const value={scope,identity:{server:'NAS',share:'Data',folder:picks===1?'实验':'New'},picked_kind:picks===1?'mapped_drive':'direct_unc'};
   if(mode==='late'){setTimeout(()=>reply(value,seq),500);continue;}
   reply(value,seq);continue;
  }
  if(cmd.action==='close'){reply(null,seq);setTimeout(()=>process.exit(0),80);continue;}
  if(!same(cmd.scope,scope))process.exit(6);
  if(cmd.action==='list'){
   if(mode==='bad-list'){reply([{path:'../outside.csv',name:'outside.csv',directory:false,size:4}],seq);continue;}
   reply(cmd.relative==='Sub'?[{path:'Sub/read.txt',name:'read.txt',directory:false,size:4}]:
    [{path:'Sub',name:'Sub',directory:true,size:0},{path:'sample.csv',name:'sample.csv',directory:false,size:4}],seq);
  }else if(cmd.action==='read'){
   if(mode==='bad-read'){reply([{name:'different.csv',base64:'YWJjZA=='}],seq);continue;}
   reply(cmd.paths.map(name=>({name,base64:'YWJjZA=='})),seq);
  }else if(cmd.action==='revoke'){scope=null;reply(null,seq);}
  else process.exit(7);
 }
});
process.stdin.on('end',()=>{if(mode!=='stall')process.exit(0);});
process.stdout.on('error',()=>{if(mode!=='stall')process.exit(0);});
if(mode==='stall')setInterval(()=>{},1000);
process.stdout.write(frame(hello));
