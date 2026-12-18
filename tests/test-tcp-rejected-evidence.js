'use strict';
// Loopback bytes only. The test never contacts an instrument or a nonlocal host.
const {test}=require('node:test'),assert=require('node:assert/strict'),net=require('node:net');
const {createTcpRuntime}=require('../desktop/main-modules/tcp-runtime');
test('only the opted-in framed request receives the rejected prefix, after its own socket is closed',async()=>{
 const tcp=createTcpRuntime(),sockets=new Set();
 const server=net.createServer(socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  socket.on('data',raw=>{
   const command=raw.toString('ascii');
   if(command==='ok\0')socket.write('ACK\0');
   else if(command==='trail\0')socket.write(Buffer.from([65,0,255,66]));
   else if(command==='short\0'){socket.write('BROKEN');socket.end();}
   else if(command==='large\0')socket.write(Buffer.from('0123456789ABCDEFGHIJKLMNOP'));
   else if(command==='timeout\0')socket.write('partial');
   else if(command==='plain')socket.write('ordinary');
  });
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const open=()=>tcp.open({host:'127.0.0.1',port:server.address().port});
 const exchange=(s,command,optIn=true,maxBytes=8192,framed=true)=>tcp.exchange({
  sessionId:s.sessionId,base64:Buffer.from(command).toString('base64'),readTimeoutMs:250,idleTimeoutMs:25,maxBytes,
  ...(framed?{responseTerminator:'nul'}:{}),...(optIn?{captureRejectedFrame:'rejected-prefix-v1'}:{})});
 try{
  const a=await open(),b=await open();
  const expected=Buffer.from([65,0,255,66]);
  const rejected=await exchange(a,'trail\0');
  assert.equal(rejected.base64,undefined);
  assert.equal(rejected.rejectedFrame.kind,'dkds.tcp.rejected-frame.v1');
  assert.deepEqual(Buffer.from(rejected.rejectedFrame.base64,'base64'),expected);
  assert.equal(rejected.rejectedFrame.bytesRead,4);assert.equal(rejected.rejectedFrame.truncated,false);
  await assert.rejects(()=>exchange(a,'ok\0'),/session/i);
  const success=await exchange(b,'ok\0');assert.equal(Buffer.from(success.base64,'base64').toString('ascii'),'ACK\0');
  assert.equal(success.rejectedFrame,undefined);
  await assert.rejects(()=>exchange(b,'trail\0',false),/extra bytes/);
  for(const [name,n,raw,pattern,truncated] of [
   ['short',8192,'BROKEN',/closed/,false],['large',9,'012345678',/exceeded/,true],['timeout',8192,'partial',/timeout/,false]
  ]){
   const s=await open(),{rejectedFrame:r}=await exchange(s,name+'\0',true,n);
   assert.equal(Buffer.from(r.base64,'base64').toString(),raw);assert.match(r.error,pattern);
   assert.equal(r.wrote,true);assert.equal(r.truncated,truncated);
   await assert.rejects(()=>exchange(s,'ok\0'),/session/i);
  }
  const plain=await exchange(await open(),'plain',true,8192,false);
  assert.equal(Buffer.from(plain.base64,'base64').toString(),'ordinary');
  assert.equal(plain.rejectedFrame,undefined);
 }finally{tcp.closeAll();for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve));}
});
