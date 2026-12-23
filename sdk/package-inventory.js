'use strict';

// Offline SDK inspection only. Never evaluate the entry, extract resources or
// turn an inventory (including a matching digest) into an install decision.
const {createHash}=require('node:crypto');
const sdk=require('./contract.json');
const schema=require('./'+sdk.manifestSchema);
const PlatformPresentation=require('./platform-presentation-contract');
const MAX_PACKAGE_BYTES=10*1024*1024;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);

// Same declaration order used by the SDK writer. Inspection sorts its own
// inventory only: neither the script order nor the source bytes are rewritten.
function declaredAssets(manifest){
  return new Set([manifest.entry,...(manifest.scripts||[]),...(manifest.styles||[]),
    ...PlatformPresentation.referencedPlatformAssets(manifest),
    ...(manifest.window?.runtime?[manifest.window.runtime]:[]),...(manifest.window?.scripts||[]),
    ...(manifest.tasks||[]).flatMap(row=>[row?.entry,...(row?.imports||[])]).filter(Boolean)]);
}

// JSON.parse discards duplicate names. Count structural tokens and check keys
// outside quoted values first; leave all JSON grammar to the built-in parser.
function readEnvelope(bytes){
  if(bytes[0]===0x50&&bytes[1]===0x4b)throw Error('Expected an internal source model. Use SDK inspect to read a ZIP file.');
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}
  catch{throw Error('Expected UTF-8 package bytes.');}
  if(!/^[ \r\n\t]*\{/.test(text))throw Error('Expected a JSON package object.');
  const stack=[];
  let items=0;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      const start=i;
      while(++i<text.length&&text[i]!=='"')if(text[i]==='\\')i++;
      let next=i+1;
      while(next<text.length&&' \r\n\t'.includes(text[next]))next++;
      const keys=stack.at(-1);
      if(keys&&text[next]===':'){
        let key;
        try{key=JSON.parse(text.slice(start,i+1));}catch{throw Error('Invalid JSON key.');}
        if(keys.has(key))throw Error('Duplicate JSON member.');
        keys.add(key);
      }
    }else if(c==='}'||c===']')stack.pop();
    else if(c==='{'||c==='['||c===','){
      if(c!==',')stack.push(c==='{'?new Set():null);
      if(++items>16384||stack.length>64)throw Error('Package metadata exceeds the inventory budget.');
    }
  }
  try{return JSON.parse(text);}catch{throw Error('Invalid package JSON.');}
}

function checkPath(name,seen){
  if(name.length>220||/[\ud800-\udfff]/u.test(name)||name!==name.normalize('NFC')||
    /[\\:*?"<>|\x00-\x1f]/.test(name)||name.split('/').some(part=>!part||part!==part.trim()||part.endsWith('.')||
      /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw Error('Non-portable package path.');
  const key=name.toLowerCase();
  if(seen.has(key))throw Error('Case collision in package paths.');
  seen.add(key);
}

function inspectPackageBytes(input,expected){
  if(!(input instanceof Uint8Array)||!input.length||input.length>MAX_PACKAGE_BYTES)throw Error('Expected 1 byte to 10 MiB of package data.');
  const bytes=Buffer.from(input);
  const digest=sha256(bytes);
  if(expected!==undefined){
    if(!record(expected)||typeof expected.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(expected.sha256))throw Error('Expected a SHA-256 hex digest.');
    if(expected.bytes!==undefined&&expected.bytes!==bytes.length)throw Error('Package byte count mismatch.');
    if(expected.sha256.toLowerCase()!==digest)throw Error('Package SHA-256 mismatch.');
  }
  const pkg=readEnvelope(bytes);
  if(pkg.schema!==1||pkg.schema!==sdk.packageSchema||!record(pkg.manifest)||!record(pkg.files))throw Error('Expected schema 1, manifest and files.');
  const {manifest:m,files}=pkg;
  if(typeof m.name!=='string'||!m.name.trim()||!Array.isArray(m.requiresCore)||
    typeof m.id!=='string'||!new RegExp(schema.properties.id.pattern).test(m.id)||
    typeof m.version!=='string'||!new RegExp(schema.properties.version.pattern).test(m.version)||
    m.apiVersion!==sdk.pluginApiVersion||!schema.properties.pluginType.enum.includes(m.pluginType)||
    typeof m.entry!=='string'||!m.entry.toLowerCase().endsWith('.js'))throw Error('Invalid package identity, API, type or entry.');
  for(const key of ['id','version','apiVersion'])if(expected?.[key]!==undefined&&expected[key]!==m[key])throw Error('Package '+key+' mismatch.');
  const paths=Object.keys(files);
  if(!paths.length||paths.length>64)throw Error('Expected 1 to 64 package files.');
  const seen=new Set(),rows=[];
  let chars=0;
  for(const path of paths.sort()){
    checkPath(path,seen);
    if(!/\.(?:js|css|md|txt|json)$/i.test(path))throw Error('Unsupported text asset type for inventory.');
    const value=files[path];
    if(typeof value!=='string'||/[\ud800-\udfff]/u.test(value))throw Error('Expected well-formed text files.');
    chars+=value.length;
    if(value.length>4*1024*1024||chars>8*1024*1024)throw Error('Package source size limit exceeded.');
    rows.push(Object.freeze({path,bytes:Buffer.byteLength(value),sha256:sha256(value)}));
  }
  const checkList=(list,suffix)=>{
    if(list!==undefined&&(!Array.isArray(list)||list.length>64||
      list.some(name=>typeof name!=='string'||!name.toLowerCase().endsWith(suffix)||!Object.hasOwn(files,name))))
      throw Error('Invalid or missing asset reference.');
  };
  for(const group of [m,...PlatformPresentation.platforms.map(platform=>m.platformPresentation?.[platform])]){
    checkList(group?.scripts,'.js');
    checkList(group?.styles,'.css');
  }
  checkList(m.window?.scripts,'.js');
  if(m.window?.runtime!==undefined)checkList([m.window.runtime],'.js');
  if(m.tasks!==undefined&&(!Array.isArray(m.tasks)||m.tasks.length>64))throw Error('Invalid task declarations.');
  for(const task of m.tasks||[]){
    checkList([task?.entry],'.js');
    checkList(task?.imports,'.js');
  }
  if(m.scripts?.length&&!m.scripts.includes(m.entry))throw Error('Entry missing from declared script list.');
  if(!PlatformPresentation.validate(m).ok)throw Error('Invalid platform presentation.');
  const declared=declaredAssets(m);
  if(!Object.hasOwn(files,m.entry))throw Error('Declared package file missing.');
  for(const name of paths)if(/\.js$/i.test(name)&&!declared.has(name))throw Error('Undeclared JavaScript file.');
  return Object.freeze({format:'json',schema:pkg.schema,id:m.id,version:m.version,apiVersion:m.apiVersion,
    bytes:bytes.length,sha256:digest,digestCompared:expected!==undefined,files:Object.freeze(rows)});
}

module.exports=Object.freeze({MAX_PACKAGE_BYTES,declaredAssets,inspectPackageBytes});
