'use strict';
// Release build-time only. The pinned inventory belongs to the native host,
// not the request, the release workflow variables, or the staged directory.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const inventoryPath=require.resolve('../src-tauri/src/python-3.14.11-embed-amd64.inventory.json');
const inventory=require(inventoryPath);
const FOLDER='dkds-python-embed',MAX_FILE=32*1024*1024,MAX_TOTAL=64*1024*1024;
const required=['python.exe','python3.dll','python314.dll','python314.zip','python314._pth','LICENSE.txt'];
const fileName=value=>typeof value==='string'&&/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(value)&&
 !value.endsWith('.')&&!/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(value);
const fail=()=>{throw Error('Compiler resource differs from the reviewed CPython inventory.');};
function inventoryMap(pin){
 if(pin?.schema!==1||pin.dll!=='python314.dll'||!Array.isArray(pin.files)||pin.files.length<6||pin.files.length>128)fail();
 const expected=new Map(),names=new Set();
 for(const row of pin.files){
  if(!Array.isArray(row)||row.length!==2||!fileName(row[0])||names.has(row[0].toLowerCase())||
     !Array.isArray(row[1])||row[1].length!==32||row[1].some(n=>!Number.isInteger(n)||n<0||n>255))fail();
  names.add(row[0].toLowerCase());expected.set(row[0],Buffer.from(row[1]).toString('hex'));
 }
 if(required.some(name=>!expected.has(name)))fail();
 return expected;
}
function verify(root,pin=inventory){
 if(typeof root!=='string'||!path.isAbsolute(root))fail();
 const folder=path.join(root,FOLDER);
 const dir=fs.lstatSync(folder);if(!dir.isDirectory()||dir.isSymbolicLink())fail();
 const expected=inventoryMap(pin),actual=fs.readdirSync(folder);
 if(actual.length!==expected.size||actual.some(name=>!expected.has(name)))fail();
 const resources={};let total=0;
 for(const [name,digest] of expected){
  const source=path.join(folder,name),st=fs.lstatSync(source);
  if(!st.isFile()||st.isSymbolicLink()||st.size<1||st.size>MAX_FILE||(total+=st.size)>MAX_TOTAL)fail();
  const fd=fs.openSync(source,fs.constants.O_RDONLY|(process.platform==='win32'?0:(fs.constants.O_NOFOLLOW||0)));
  try {
   const opened=fs.fstatSync(fd);
   if(!opened.isFile()||opened.ino!==st.ino||opened.dev!==st.dev||opened.size!==st.size)fail();
   const hash=crypto.createHash('sha256'),buffer=Buffer.allocUnsafe(65536);let count=0,pth='';
   for(let n;(n=fs.readSync(fd,buffer,0,buffer.length,null));){
    count+=n;if(count>st.size)fail();
    const data=buffer.subarray(0,n);hash.update(data);
    if(name==='python314._pth'){if(count>4096)fail();pth+=data.toString('utf8');}
   }
   if(count!==st.size||hash.digest('hex')!==digest)fail();
   if(name==='python314._pth'&&JSON.stringify(pth.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#')))!==
     JSON.stringify(['python314.zip','.']))fail();
  }finally{fs.closeSync(fd);}
  resources[source.replaceAll('\\','/')]=FOLDER+'/'+name;
 }
 return {resources,count:expected.size,bytes:total};
}
function withResources(config,root,pin=inventory){
 if(!config?.bundle||config.bundle.resources!==undefined)throw Error('Expected ordinary signed preview bundle without a second resource map.');
 return {...config,bundle:{...config.bundle,resources:verify(root,pin).resources}};
}
function assertRemoved(root,pin=inventory){
 if(typeof root!=='string'||!path.isAbsolute(root))fail();
 const folder=path.join(root,FOLDER);
 const remains=fs.lstatSync(folder,{throwIfNoEntry:false});
 if(remains&&(!remains.isDirectory()||remains.isSymbolicLink()||fs.readdirSync(folder).length))
   throw Error('Installed compiler resources remain after uninstall.');
 // Consult the same exact pin that approved installation; a leftover empty
 // NSIS directory is harmless and must not mask any retained bytes.
 return inventoryMap(pin).size;
}
if(require.main===module){
 const [mode,first,second,third,...extra]=process.argv.slice(2);
 if(extra.length)fail();
 if(mode==='overlay'&&first&&second&&third){
  const stat=fs.lstatSync(first);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>64*1024)fail();
  const config=JSON.parse(fs.readFileSync(first,'utf8'));
  fs.writeFileSync(third,JSON.stringify(withResources(config,second),null,2)+'\n',{flag:'wx'});
 }else if(mode==='verify'&&first&&!second){
  const {count,bytes}=verify(first);
  const inventoryId=crypto.createHash('sha256').update(JSON.stringify(inventory)).digest('hex');
  console.log('Verified CPython 3.14.11 Windows x64, '+count+' files ('+bytes+' uncompressed bytes), reviewed canonical inventory SHA256 '+inventoryId+'.');
 }else if(mode==='removed'&&first&&!second){
  console.log('Verified all '+assertRemoved(first)+' pinned compiler resources removed.');
 }else fail();
}
module.exports={withResources,verify,assertRemoved};
