'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const code=fs.readFileSync(path.join(__dirname,'../src/core/host/io-runtime.js'),'utf8');
function harness(){
 let round=0,reads=0,opens=[],pages=[],released=[],closed=[];
 const entries=Array.from({length:70},(_,index)=>({index,name:'row-'+String(index).padStart(2,'0')+'.csv',size:8,sourceKey:String(index).padStart(64,'0')}));
 const api={
  pickDataFolder:async()=>({grant:String(++round).padStart(32,'0'),total:entries.length,skipped:3}),
  folderPage:async({offset,limit})=>{pages.push(offset);const end=Math.min(offset+limit,entries.length);return {offset,total:entries.length,rows:entries.slice(offset,end),nextOffset:end===entries.length?null:end};},
  folderReadOpen:async({grant,index})=>{opens.push({grant,index});return {token:String(opens.length),size:8,maxChunkBytes:256*1024};},
  folderReadChunk:async({offset,length})=>{reads++;const bytes=Buffer.from('x,y\n1,2\n').subarray(offset,offset+length);return {size:8,base64:bytes.toString('base64'),eof:offset+bytes.length>=8};},
  folderReadClose:async({token})=>closed.push(token),releaseDataFolder:async({grant})=>released.push(grant)
 };
 const window={crypto,electronAPI:api};vm.runInNewContext(code,{window,TextDecoder,TextEncoder,Uint8Array,atob,DOMException,AbortController,console});return{io:window.DKDSIO,api,pages,opens,closed,released,get reads(){return reads;}};
}
test('folder IO pages metadata only; stable source separate from transient selected path',async()=>{
 const h=harness(),one=await h.io.openDataFolder(),two=await h.io.openDataFolder();
 assert.equal(one.files.length,70);assert.equal(one.skipped,3);assert.deepEqual(h.pages,[0,32,64,0,32,64]);assert.equal(h.reads,0);
 assert.equal(one.files[5].sourcePath,two.files[5].sourcePath);assert.notEqual(one.files[5].path,two.files[5].path);
 assert.ok(!one.files[5].path.includes('00000000000000000000000000000001'));
 await assert.rejects(h.io.readDataText({path:one.files[5].sourcePath}));
 const read=await h.io.readDataText({path:one.files[5].path});assert.equal(read.text,'x,y\n1,2\n');assert.equal(h.opens[0].index,5);assert.equal(h.opens[0].grant,'1'.padStart(32,'0'));
 assert.equal(h.closed.length,1);assert.equal(h.io.createScope('test').openDataFolder,undefined);
 for(const file of one.files)await h.io.releaseSelectedDataFile(file.path);assert.deepEqual(h.released,['1'.padStart(32,'0')]);
 await assert.rejects(h.io.readDataText({path:one.files[5].path}));
 assert.equal((await h.io.readDataText({path:two.files[5].path})).text,'x,y\n1,2\n');
});
test('bad or repeated metadata page rejected and native grant released',async()=>{
 const h=harness();h.api.folderPage=async({offset})=>({offset,total:70,nextOffset:2,rows:[{index:0,name:'../bad.csv',size:1,sourceKey:'a'.repeat(64)}]});
 await assert.rejects(h.io.openDataFolder());assert.equal(h.released.length,1);assert.equal(h.reads,0);
});
