(() => {
  if (window.electronAPI) return;
  const StyleGate=globalThis.DKDSStyleGate;
  if(!StyleGate)throw new Error('DKDSStyleGate must initialize before web bridge.');
  const STYLE_SOURCE='src/web-bridge.js';
  const styleSet=(el,property,value,component='web-bridge')=>StyleGate.set(el,property,value,{owner:'host.web-bridge',component,scope:'runtime-web-bridge',source:STYLE_SOURCE});

  const fileStore = new Map();
  const dataReadSessions = new Map();
  const DATA_READ_CHUNK_MAX=512*1024;
  const projectFileHandles = new Map();
  const nativePending = new Map();
  const pluginInstallPending = new Map();
  const mobileOverrideTrials = new Map();
  const mobileRollbackPending = new Map();
  const MOBILE_RETIRED_PLUGIN_IDS=new Set(['com.dkds.keithley-4200']);
  const assertCurrentExternalPluginId=id=>{if(MOBILE_RETIRED_PLUGIN_IDS.has(String(id||'')))throw new Error('旧版 DKDS 内置 4200 插件已退役。请安装 DK Test Studio 当前生成的独立插件包（com.dkts.keithley-4200）。');};
  const nativeBridge = window.ReactNativeWebView?.postMessage
    ? window.ReactNativeWebView
    : null;
  const NativeUserIntent=window.DKDSNativeUserIntent;
  const nativeUserIntent=nativeBridge&&NativeUserIntent?.createController
    ? NativeUserIntent.createController({report:meta=>console.warn('[DKDS native intent blocked]',meta)})
    : null;
  if(nativeUserIntent)NativeUserIntent.install(nativeUserIntent);
  const nativeIntentBridge=Object.freeze({
    capture:(kind,meta={})=>nativeUserIntent?.capture?.(kind,{source:String(meta?.source||'mobile-shell'),control:String(meta?.control||''),reason:String(meta?.reason||'native-shell-activation')})||null,
    clear:reason=>nativeUserIntent?.clear?.(String(reason||'mobile-shell')),
    snapshot:()=>nativeUserIntent?.snapshot?.()||null
  });
  if(nativeBridge)Object.defineProperty(window,'DKDSNativeIntentBridge',{value:nativeIntentBridge,writable:false,configurable:false});
  const nativePresentationRequested=new URLSearchParams(location.search).has('reactNative');
  const studioReadableMimeTypes=['text/csv','text/plain','text/tab-separated-values','application/json','application/octet-stream'];
  const declaredHost=String(document.documentElement.dataset.dkdsHost||window.__DKDS_HOST_KIND__||'').trim().toLowerCase();
  const mobileHost=declaredHost==='mobile';
  window.__DKDS_WEB_CLIENT__ = !nativeBridge;
  window.__DKDS_NATIVE_CLIENT__ = !!nativeBridge;
  document.documentElement.classList.add(nativeBridge?'native-client':'web-client');

  function nativeCall(type,payload={},timeoutMs=30000){
    if(!nativeBridge)return null;
    const id=`native-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        nativePending.delete(id);
        reject(new Error(`Native bridge timeout: ${type}`));
      },Math.max(1000,Math.min(130000,Number(timeoutMs)||30000)));
      nativePending.set(id,{resolve,reject,timer});
      nativeBridge.postMessage(JSON.stringify({id,type,payload}));
    });
  }

  // Plain LAN browser clients use the paired Android host's generic TCP gateway.
  async function lanTcpCall(op,payload={}){
    const timeout=Math.min(130000,Math.max(2000,Number(payload.readTimeoutMs||payload.connectTimeoutMs||5000)+2500));
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const res=await fetch('/__dkds_tcp',{
        method:'POST',mode:'same-origin',credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-DKDS-RPC':'tcp-v1'},
        body:JSON.stringify({op,payload}),signal:controller.signal,cache:'no-store',redirect:'error'
      });
      const json=await res.json().catch(()=>null);
      if(!res.ok||json?.ok!==true)throw new Error(String(json?.error||(res.status===404?'当前网页服务未提供通用 TCP 网关。':'远程 TCP 请求失败，HTTP '+res.status)));
      return json.value;
    }catch(error){
      if(error?.name==='AbortError')throw new Error('LAN TCP gateway timed out; check the host device and network connection.');
      throw error;
    }finally{clearTimeout(timer);}
  }
  window.__DKDS_NATIVE_RESOLVE__=(id,ok,value)=>{
    const row=nativePending.get(id);
    if(!row)return;
    clearTimeout(row.timer);
    nativePending.delete(id);
    if(ok)row.resolve(value);
    else row.reject(new Error(String(value||'Native operation failed')));
  };

  function receiveNativeMessage(event){
    let msg;
    try{msg=JSON.parse(String(event?.data||''));}catch{return;}
    if(msg?.__dkdsNativeResponse){window.__DKDS_NATIVE_RESOLVE__(msg.id,msg.ok,msg.value);return;}
    if(msg?.__dkdsNativeEvent){window.dispatchEvent(new CustomEvent('dkds:native-event',{detail:msg}));}
  }
  window.addEventListener('message',receiveNativeMessage);
  document.addEventListener('message',receiveNativeMessage);

  if((nativeBridge||nativePresentationRequested)&&mobileHost){
    document.documentElement.classList.add('react-native-client');
  }
  if(nativeBridge){
    setTimeout(()=>nativeCall('ready',{href:location.href}).catch(()=>{}),0);
  }

  function uuid() {
    if (crypto?.randomUUID) return crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function chooseFiles({ multiple=true, accept='' }={}) {
    return new Promise(resolve => {
      const input=document.createElement('input');
      input.type='file';
      input.multiple=multiple;
      input.accept=accept;
      styleSet(input,'display','none','file-input');
      document.body.appendChild(input);
      input.onchange=()=>{
        const files=[...(input.files||[])];
        input.remove();
        resolve(files);
      };
      input.oncancel=()=>{input.remove();resolve([]);};
      input.click();
    });
  }

  function encodingAlias(enc) {
    const s=String(enc||'auto').toLowerCase();
    return ({
      auto:'utf-8',utf8:'utf-8',gbk:'gb18030',gb2312:'gb18030',
      sjis:'shift_jis','shift-jis':'shift_jis',latin1:'windows-1252',
      'iso-8859-1':'windows-1252'
    })[s]||s;
  }

  function base64Bytes(base64){
    const bin=atob(String(base64||''));
    const bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    return bytes;
  }

  function decodeBytes(bytes,encoding='auto'){
    let enc=encodingAlias(encoding);
    if(String(encoding).toLowerCase()==='auto'){
      if(bytes.length>=3&&bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)enc='utf-8';
      else if(bytes.length>=2&&bytes[0]===0xff&&bytes[1]===0xfe)enc='utf-16le';
      else if(bytes.length>=2&&bytes[0]===0xfe&&bytes[1]===0xff)enc='utf-16be';
      else{
        try{
          return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,''),encoding:'utf-8'};
        }catch{enc='gb18030';}
      }
    }
    try{
      return {text:new TextDecoder(enc,{fatal:false}).decode(bytes).replace(/^\uFEFF/,''),encoding:enc};
    }catch{
      return {text:new TextDecoder('utf-8',{fatal:false}).decode(bytes).replace(/^\uFEFF/,''),encoding:'utf-8'};
    }
  }

  async function nativeFileBytes(file){
    const base64=file?.base64||await nativeCall('readFile',{token:file?.token});
    return base64Bytes(base64);
  }

  // Use only the current picker's opaque grant. The native stream can report
  // EOF from stale size metadata, so request a sentinel byte even at the cap.
  async function selectedPluginBytes(assets,limit){
    const tokens=assets.map(asset=>asset?.token).filter(Boolean);
    const changed=()=>new Error('插件包读取不完整或大小已改变，请重新选择。');
    const tooLarge=()=>new Error('ZIP 插件包不能超过 10 MiB。');
    const checkSize=size=>{
      if(!Number.isSafeInteger(size)||size<0)throw changed();
      if(size>limit)throw tooLarge();
      return size;
    };
    const decodeBlock=(encoded,count)=>{
      if(typeof encoded!=='string'||encoded.length!==4*Math.ceil(count/3))throw changed();
      const bytes=base64Bytes(encoded);
      if(bytes.length!==count)throw changed();
      return bytes;
    };
    let stream;
    try{
      if(assets.length!==1||tokens.length!==1)throw changed();
      const declared=checkSize(assets[0].size);
      stream=await nativeCall('openFileRead',{token:tokens[0],selection:'plugin'});
      const reported=checkSize(stream?.size);
      if(declared&&reported&&declared!==reported)throw changed();
      if(stream.pickerCopy===true&&!stream.token){
        if(!declared||declared!==reported)throw changed();
        return decodeBlock(stream.base64,declared);
      }
      const chunk=stream.maxChunkBytes;
      if(!stream.token||!Number.isSafeInteger(chunk)||chunk<1||chunk>DATA_READ_CHUNK_MAX)throw changed();
      const size=reported||declared,bytes=new Uint8Array(size||limit);
      let offset=0;
      for(let i=0;i<256;i++){
        const length=Math.min(chunk,bytes.length+1-offset);
        const part=await nativeCall('readFileReadChunk',{token:stream.token,offset,length});
        const n=part?.bytesRead;
        if(!Number.isSafeInteger(n)||n<0||n>length||part.nextOffset!==offset+n||
           part.size!==reported||typeof part.eof!=='boolean')throw changed();
        if(offset+n>limit)throw tooLarge();
        if(offset+n>bytes.length)throw changed();
        bytes.set(decodeBlock(part.base64,n),offset);
        offset+=n;
        if(n<length){
          if(!part.eof||!offset||(size&&offset!==size))throw changed();
          return bytes.subarray(0,offset);
        }
        if(part.eof&&size&&offset!==size)throw changed();
      }
      throw changed();
    }finally{
      try{if(stream?.token)await nativeCall('closeFileRead',{token:stream.token});}
      finally{if(tokens.length)await nativeCall('releaseFiles',{tokens});}
    }
  }

  function mobilePluginDb(){
    if(!nativeBridge)return Promise.reject(new Error('Mobile plugin storage is only available in the Android host.'));
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('dkds-mobile-plugins-v1',1);
      request.onupgradeneeded=()=>{
        const db=request.result;
        if(!db.objectStoreNames.contains('packages'))db.createObjectStore('packages',{keyPath:'manifest.id'});
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error||new Error('Cannot open mobile plugin storage.'));
    });
  }

  async function mobilePluginStore(mode,operation){
    const db=await mobilePluginDb();
    try{
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('packages',mode),store=tx.objectStore('packages');
        let request,result=true;
        try{request=operation(store);}catch(err){reject(err);return;}
        if(request&&typeof request.onsuccess!=='undefined'){
          request.onsuccess=()=>{result=request.result;};
          request.onerror=()=>reject(request.error||new Error('Mobile plugin storage request failed.'));
        }
        tx.oncomplete=()=>resolve(result);
        tx.onerror=()=>reject(tx.error||new Error('Mobile plugin storage transaction failed.'));
        tx.onabort=()=>reject(tx.error||new Error('Mobile plugin storage transaction was aborted.'));
      });
    }finally{db.close();}
  }

  const mobilePluginGet=id=>mobilePluginStore('readonly',store=>store.get(String(id||'')));
  const mobilePluginList=async()=>{
    const packages=await mobilePluginStore('readonly',store=>store.getAll());
    const retired=packages.filter(pkg=>MOBILE_RETIRED_PLUGIN_IDS.has(String(pkg?.manifest?.id||'')));
    if(retired.length)await mobilePluginStore('readwrite',store=>{
      let last=null;for(const pkg of retired)last=store.delete(String(pkg?.manifest?.id||''));return last;
    });
    return packages.filter(pkg=>!MOBILE_RETIRED_PLUGIN_IDS.has(String(pkg?.manifest?.id||'')));
  };
  const algRestart=(a,b)=>window.DKDSMobilePluginPackage.cooperativeRestart(a,b);
  const mobilePluginPut=pkg=>mobilePluginStore('readwrite',store=>store.put(pkg));
  const mobilePluginDelete=id=>mobilePluginStore('readwrite',store=>store.delete(String(id||'')));
  // The selection owns a structured-clone snapshot, not a lock. Compare the
  // complete JSON record (including assets and installation metadata), not just
  // its version: two distinct packages may have the same version.
  function sameInstalledRecord(a,b){
    if(Object.is(a,b))return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
    const type=Object.prototype.toString.call(a);
    if(type!==Object.prototype.toString.call(b)||
       (type!=='[object Object]'&&type!=='[object Array]')||
       (Array.isArray(a)&&a.length!==b.length))return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameInstalledRecord(a[key],b[key]));
  }

  async function compareAndStoreMobilePlugin(id,expected,next){
    let matched=false;
    await mobilePluginStore('readwrite',store=>{
      const read=store.get(id);
      read.onsuccess=()=>{
        if(!sameInstalledRecord(read.result,expected))return;
        // Read and write share one transaction, including startup recovery.
        if(next)store.put(next);else store.delete(id);
        matched=true;
      };
    });
    return matched;
  }

  const baselineRecoveryRecord=record=>record?.androidRollback?.layer==='builtin'&&record.schema===undefined;
  function appliedMobilePackage(record){
    if(!record||baselineRecoveryRecord(record))return null;
    const {androidOverrideTrial,androidRollback,...pkg}=record;
    return pkg;
  }
  function stagedMobileOverride(pkg,previous){
    // Replacing a pending update must not turn that untested update into
    // the rollback target. Retain exactly one last confirmed package.
    const fallback=previous?.androidOverrideTrial?previous.androidOverrideTrial.previous:previous;
    return {...pkg,androidOverrideTrial:{previous:appliedMobilePackage(fallback)}};
  }

  // Built-in override layer for Android (mirrors desktop plugin-overrides).
  const bundledRow=id=>(window.DKDS_BUILTIN_PLUGINS||[]).find(row=>String(row?.id||'')===String(id||''))||null;
  const versionParts=v=>String(v||'0').split(/[.+-]/).slice(0,3).map(x=>Number.parseInt(x,10)||0);
  const newerVersion=(a,b)=>{const x=versionParts(a),y=versionParts(b);for(let i=0;i<3;i++){if(x[i]!==y[i])return x[i]>y[i];}return false;};
  const effectiveVersion=(row,previous)=>{const bundled=String(row?.manifest?.version||'0.0.0'),installed=String(previous?.manifest?.version||'');return installed&&newerVersion(installed,bundled)?installed:bundled;};


  function receiptVersion(version){
    return typeof version==='string'&&version.length<=80&&
      /^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}(?:-[0-9A-Za-z.-]+)?$/.test(version);
  }
  function rollbackMatches(record,id,version,layer){
    const marker=record?.androidRollback,bundled=bundledRow(id);
    if(!bundled||record?.manifest?.id!==id||marker?.layer!==layer||marker.restoredVersion!==version||
       !receiptVersion(version)||!receiptVersion(marker.failedVersion)||!newerVersion(marker.failedVersion,version)||
       typeof marker.attemptId!=='string'||!marker.attemptId||marker.attemptId.length>96)return false;
    if(layer==='builtin')return baselineRecoveryRecord(record)&&bundled.manifest?.version===version;
    return layer==='override'&&record.schema===1&&record.manifest.version===version&&newerVersion(version,bundled.manifest?.version);
  }
  function notePendingRollback(record){
    const marker=record?.androidRollback,id=record?.manifest?.id;
    if(marker?.confirmed===false&&rollbackMatches(record,id,marker.restoredVersion,marker.layer))
      mobileRollbackPending.set(id,record);
  }
  if(nativeBridge)Object.defineProperty(window,'DKDSMobilePackageRecoveryHost',{configurable:true,value:Object.freeze({
    confirm(id,version,layer){
      const expected=mobileRollbackPending.get(id);
      if(!expected||!rollbackMatches(expected,id,version,layer))return null;
      mobileRollbackPending.delete(id);
      return compareAndStoreMobilePlugin(id,expected,{...expected,androidRollback:{...expected.androidRollback,confirmed:true}});
    },
    async read(id,version,layer){
      const current=await mobilePluginGet(id);
      if(!rollbackMatches(current,id,version,layer)||current.androidRollback.confirmed!==true)return null;
      return {schema:1,id,failedVersion:current.androidRollback.failedVersion,restoredVersion:version,activeVersion:version,confirmed:true};
    }
  })});

  async function decodeFile(file,encoding='auto') {
    const buf=await file.arrayBuffer();
    const bytes=new Uint8Array(buf);
    return decodeBytes(bytes,encoding);
  }

  function registerFile(file) {
    const path=`webfile://${uuid()}/${encodeURIComponent(file.name)}`;
    fileStore.set(path,file);
    return {path,name:file.name,size:file.size};
  }

  function downloadBlob(blob,name) {
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download=name||'download';
    styleSet(a,'display','none','download-anchor');
    document.body.appendChild(a);
    a.click();
    setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},1000);
    return true;
  }

  function projectPathForHandle(handle) {
    return `webfs://${handle?.name||'dk_data_project.dkds.json'}`;
  }

  async function writeProjectHandle(handle, content) {
    const writable=await handle.createWritable();
    await writable.write(content);
    await writable.close();
    const path=projectPathForHandle(handle);
    projectFileHandles.set(path,handle);
    return path;
  }

  function canUseFileSystemAccess() {
    return !!(window.isSecureContext && window.showSaveFilePicker && window.showOpenFilePicker);
  }

  async function copyText(text) {
    if(nativeBridge){
      const intent=nativeUserIntent?.consume?.('clipboard',{source:'renderer.copyText'});
      if(!intent)return false;
      return await nativeCall('copyText',{text:String(text??''),nativeIntent:intent});
    }
    try{
      await navigator.clipboard.writeText(String(text??''));
      return true;
    }catch{
      const ta=document.createElement('textarea');
      ta.value=String(text??'');
      styleSet(ta,'position','fixed','clipboard-proxy');styleSet(ta,'opacity','0','clipboard-proxy');
      document.body.appendChild(ta);ta.select();
      const ok=document.execCommand('copy');
      ta.remove();
      return ok;
    }
  }

  window.electronAPI = {
    isWebClient:!nativeBridge,
    isNativeClient:!!nativeBridge,
    ...(nativeBridge&&mobileHost&&window.DKDSMobileInterfaceLayout?
      {interfaceLayout:window.DKDSMobileInterfaceLayout(nativeCall)}:{}),
    // R-20261208-007: Android saves screenshots natively; recording uses the system recorder.
    ...(nativeBridge?{
      pickCaptureDirectory:async()=>{
        const directory=await nativeCall('pickCaptureDirectory');
        return directory?{id:directory.uri,name:directory.name||directory.uri}:null;
      },
      captureScreenshot:payload=>nativeCall('captureScreen',{name:String(payload?.name||''),directoryId:String(payload?.directoryId||'')}),
      recordingUnsupported:'安卓请用系统下拉菜单里的「屏幕录制」'
    }:{}),

    pickPdfReference: async()=>{
      if(nativeBridge)return nativeCall('pickPdfReference');
      const [file]=await chooseFiles({multiple:false,accept:'.pdf,application/pdf'});
      return file?{name:file.name,size:file.size}:null;
    },

    openDataFiles: async()=>{
      if(nativeBridge){
        const assets=await nativeCall('openFiles',{multiple:true,type:studioReadableMimeTypes});
        for(const asset of assets||[])fileStore.set(asset.path,{...asset,native:true});
        return (assets||[]).map(({path,name,size})=>({path,name,size}));
      }
      const files=await chooseFiles({multiple:true,accept:'.json,.csv,.txt,.dat,.tsv,.asc,.xy,.iv,.prn,.out,.log,application/json,text/*'});
      return files.map(registerFile);
    },

    openDataDirectory: async()=>{
      if(nativeBridge)return nativeCall('openDirectory',{});
      return null;
    },
    listDataDirectory: async payload=>{
      if(nativeBridge)return nativeCall('listDirectory',payload||{});
      return {entries:[]};
    },
    registerDataDocument: async payload=>{
      if(!nativeBridge)throw new Error('Directory document registration is unavailable in plain web mode.');
      const asset=await nativeCall('registerDocumentUri',payload||{});if(!asset?.path)throw new Error('Android document registration did not return a file token.');
      fileStore.set(asset.path,{...asset,native:true});return {path:asset.path,name:asset.name,size:Number(asset.size)||0,mimeType:String(asset.mimeType||'')};
    },
    smbDiscover: async()=>nativeBridge?nativeCall('smbDiscover',{}):[],
    smbListShares: async connection=>nativeBridge?nativeCall('smbListShares',{connection:connection||{}}):[],
    smbList: async payload=>nativeBridge?nativeCall('smbList',payload||{}):[],
    smbRead: async payload=>nativeBridge?nativeCall('smbRead',payload||{}):[],
    tcpOpen: async payload=>nativeBridge?nativeCall('tcpOpen',payload||{},Math.min(130000,Math.max(5000,(Number(payload?.connectTimeoutMs)||5000)+5000))):lanTcpCall('open',payload||{}),
    tcpExchange: async payload=>nativeBridge?nativeCall('tcpExchange',payload||{},Math.min(130000,Math.max(5000,(Number(payload?.readTimeoutMs)||5000)+5000))):lanTcpCall('exchange',payload||{}),
    tcpClose: async payload=>nativeBridge?nativeCall('tcpClose',payload||{}):lanTcpCall('close',payload||{}).then(()=>true),
    agentGetSecret: async key=>nativeBridge?nativeCall('agentGetSecret',{key:String(key||'default')}):'',
    agentSetSecret: async payload=>nativeBridge?nativeCall('agentSetSecret',payload||{}):false,
    ...(nativeBridge?{
      agentPdfHttpJson:payload=>nativeCall('agentPdfHttpJson',payload,125000),
      agentProviderRequest:async payload=>{
        try{return await nativeCall('agentProviderRequest',payload,125000);}
        catch(error){
          if(payload?.requestId)void nativeCall('agentCancelPdf',{requestId:payload.requestId}).catch(()=>{});
          throw error;
        }
      },
      onAgentEvent:callback=>{
        const handler=event=>{if(event.detail?.event==='agentEvent')callback(event.detail.payload||{});};
        window.addEventListener('dkds:native-event',handler);return()=>window.removeEventListener('dkds:native-event',handler);
      },
      agentCancelPdf:requestId=>nativeCall('agentCancelPdf',{requestId})
    }:{}),
    agentHttpJson: async payload=>nativeBridge?nativeCall('agentHttpJson',payload||{}):(()=>{throw new Error('AI Host transport is unavailable in plain web mode.');})(),
    mcpGetStatus: async()=>nativeBridge?nativeCall('mcpStatus',{}):({running:false}),
    mcpStart: async payload=>nativeBridge?nativeCall('mcpStart',payload||{}):({running:false}),
    mcpStop: async()=>nativeBridge?nativeCall('mcpStop',{}):({running:false}),
    mcpRespond: payload=>nativeBridge?nativeCall('mcpRespond',payload||{}):false,
    onMcpRequest: callback=>{
      const handler=event=>{const detail=event?.detail||{};if(detail.event==='mcpRequest')callback(detail.payload||{});};
      window.addEventListener('dkds:native-event',handler);return()=>window.removeEventListener('dkds:native-event',handler);
    },

    openDataRead: async payload=>{
      const path=String(payload?.path||''),file=fileStore.get(path);if(!file)throw new Error('当前会话中的源文件引用已失效，请重新选择该文件。');
      const token=`read-${uuid()}`;let nativeRead=null,size=Number(file.size)||0,maxChunkBytes=DATA_READ_CHUNK_MAX;
      if(file.native){nativeRead=await nativeCall('openFileRead',{token:file.token});size=Number(nativeRead?.size??size)||size;maxChunkBytes=Math.min(DATA_READ_CHUNK_MAX,Number(nativeRead?.maxChunkBytes)||DATA_READ_CHUNK_MAX);}
      dataReadSessions.set(token,{path,file,nativeReadToken:String(nativeRead?.token||''),size,maxChunkBytes});
      return {token,name:file.name||'',size,maxChunkBytes};
    },
    readDataChunk: async payload=>{
      const session=dataReadSessions.get(String(payload?.token||''));if(!session)throw new Error('Data read token is invalid or expired.');const offset=Math.max(0,Math.floor(Number(payload?.offset)||0)),requested=Math.floor(Number(payload?.length)||0),maxChunkBytes=Math.max(1,Number(session.maxChunkBytes)||DATA_READ_CHUNK_MAX);if(!(requested>0&&requested<=maxChunkBytes))throw new Error(`Chunk length must be 1..${maxChunkBytes} bytes.`);const file=session.file,size=Math.max(0,Number(session.size)||Number(file.size)||0),knownSize=size>0;if(knownSize&&offset>=size)return {token:payload.token,offset,nextOffset:offset,size,bytesRead:0,eof:true,base64:''};if(file.native){if(!session.nativeReadToken)throw new Error('Native data-read session is unavailable.');const length=knownSize?Math.min(requested,size-offset):requested,result=await nativeCall('readFileReadChunk',{token:session.nativeReadToken,offset,length}),resolvedSize=Math.max(0,Number(result?.size)||size);if(resolvedSize>0){session.size=resolvedSize;file.size=resolvedSize;}return {token:payload.token,offset,nextOffset:Number(result?.nextOffset??(offset+Number(result?.bytesRead||0))),size:resolvedSize,bytesRead:Number(result?.bytesRead||0),eof:!!result?.eof,base64:String(result?.base64||'')};}const bytes=new Uint8Array(await file.slice(offset,Math.min(size,offset+requested)).arrayBuffer()),nextOffset=offset+bytes.length;let binary='';const step=0x8000;for(let i=0;i<bytes.length;i+=step)binary+=String.fromCharCode(...bytes.subarray(i,i+step));return {token:payload.token,offset,nextOffset,size,bytesRead:bytes.length,eof:nextOffset>=size,base64:btoa(binary)};
    },
    closeDataRead: async payload=>{const token=String(payload?.token||''),session=dataReadSessions.get(token);if(!session)return false;dataReadSessions.delete(token);if(session.nativeReadToken){try{await nativeCall('closeFileRead',{token:session.nativeReadToken});}catch{}}return true;},

    readDataText: async payload=>{
      const file=fileStore.get(payload?.path);
      if(!file)throw new Error('当前会话中的源文件引用已失效，请重新选择该文件。');
      const decoded=file.native
        ? decodeBytes(await nativeFileBytes(file),payload?.encoding||'auto')
        : await decodeFile(file,payload?.encoding||'auto');
      return {path:payload.path,name:file.name,size:file.size,text:decoded.text,encoding:decoded.encoding};
    },

    openCsvFiles: async()=>{
      if(nativeBridge){
        const assets=await nativeCall('openFiles',{multiple:true,type:studioReadableMimeTypes});
        const out=[];
        for(const asset of assets||[]){
          fileStore.set(asset.path,{...asset,native:true});
          const decoded=decodeBytes(await nativeFileBytes(asset),'auto');
          out.push({path:asset.path,name:asset.name,size:asset.size,text:decoded.text});
        }
        return out;
      }
      const files=await chooseFiles({multiple:true,accept:'.csv,.txt,.dat,.tsv,.asc,.xy,.iv,text/*'});
      const out=[];
      for(const file of files){
        const meta=registerFile(file);
        const decoded=await decodeFile(file,'auto');
        out.push({...meta,text:decoded.text});
      }
      return out;
    },

    copyText,

    saveText: async payload=>{
      if(nativeBridge){
        const intent=nativeUserIntent?.consume?.('export',{source:payload?.source||'renderer.saveText'});
        if(!intent)return false;
        return await nativeCall('saveText',{
          name:payload?.defaultName||'data.txt',
          content:String(payload?.content??''),
          mimeType:payload?.mimeType||'text/plain',
          source:String(payload?.source||'renderer.saveText'),
          nativeIntent:intent
        });
      }
      downloadBlob(new Blob([String(payload?.content??'')],{type:'text/plain;charset=utf-8'}),payload?.defaultName||'data.txt');
      return true;
    },

    saveBase64: async payload=>{
      if(nativeBridge){
        const intent=nativeUserIntent?.consume?.('export',{source:payload?.source||'renderer.saveBase64'});
        if(!intent)return false;
        return await nativeCall('saveBase64',{
          name:payload?.defaultName||'image.png',
          base64:String(payload?.base64||''),
          mimeType:payload?.mimeType||'image/png',
          source:String(payload?.source||'renderer.saveBase64'),
          nativeIntent:intent
        });
      }
      const raw=String(payload?.base64||'').replace(/^data:[^;]+;base64,/,'');
      const bin=atob(raw);
      const bytes=new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
      downloadBlob(new Blob([bytes]),payload?.defaultName||'image.png');
      return payload?.defaultName||'image.png';
    },

    exportSdkBundle: async()=>{
      const reference=await window.DKDSOptionalRuntime?.ensureSdkAuthoringReference?.();
      const sdkVersion=String(reference?.describe?.().sdkVersion||'current');
      const response=await fetch(new URL('generated/dkds-sdk-export.zip',window.location.href),{cache:'no-store'});
      if(!response.ok)throw new Error(`SDK 导出资源读取失败（HTTP ${response.status}）。`);
      const blob=await response.blob();
      const name=`DKDS-SDK-${sdkVersion.replace(/[^0-9A-Za-z._-]/g,'_')}.zip`;
      if(nativeBridge){
        const intent=nativeUserIntent?.consume?.('export',{source:'core.plugin-manager.export-sdk'});
        if(!intent)return null;
        const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';const step=0x8000;
        for(let i=0;i<bytes.length;i+=step)binary+=String.fromCharCode(...bytes.subarray(i,i+step));
        const uri=await nativeCall('saveBase64',{name,base64:btoa(binary),mimeType:'application/zip',source:'core.plugin-manager.export-sdk',nativeIntent:intent});
        return uri?{name,sdkVersion,uri}:null;
      }
      downloadBlob(blob,name);
      return {name,sdkVersion};
    },

    saveProject: async payload=>{
      const mode=payload?.mode==='saveAs'?'saveAs':'current';
      const path=String(payload?.path||'');
      const rawName=(path.split(/[\\/]/).pop()||payload?.defaultName||'dk_data_project.dkds.json');
      const name=decodeURIComponent(rawName.replace(/^(?:web|webfs|native):\/\//,''));
      const content=window.DKDSProjectFormat?.serializeProject
        ? window.DKDSProjectFormat.serializeProject(payload?.project||{})
        : JSON.stringify(payload?.project||{},null,2);
      if(nativeBridge){
        const existingUri=mode==='current'&&path.startsWith('native-document://')
          ? decodeURIComponent(path.slice('native-document://'.length))
          : '';
        const intent=existingUri
          ? Object.freeze({authorized:true,kind:'project-direct',directWrite:true,requestSource:String(payload?.source||'core.project.current')})
          : nativeUserIntent?.consume?.('project',{source:payload?.source||`core.project.${mode}`});
        if(!intent)return null;
        const uri=await nativeCall('saveText',{
          name,
          content,
          mimeType:'application/json',
          uri:existingUri,
          source:String(payload?.source||`core.project.${mode}`),
          nativeIntent:intent
        });
        return uri?`native-document://${encodeURIComponent(uri)}`:null;
      }

      const currentHandle=mode==='current'?projectFileHandles.get(path):null;
      if(currentHandle){
        try{return await writeProjectHandle(currentHandle,content);}
        catch(err){console.warn('[DKDS web project overwrite]',err);}
      }

      if(canUseFileSystemAccess()){
        try{
          const handle=await window.showSaveFilePicker({
            suggestedName:name,
            types:[{description:'DK Data Studio Project',accept:{'application/json':['.json']}}]
          });
          return await writeProjectHandle(handle,content);
        }catch(err){
          if(err?.name==='AbortError')return null;
          console.warn('[DKDS web project save picker]',err);
        }
      }

      // Plain HTTP LAN pages cannot normally use File System Access API. In
      // that browser security model the closest safe equivalent is downloading
      // the same complete project JSON with the current file name.
      downloadBlob(new Blob([content],{type:'application/json;charset=utf-8'}),name);
      return `web://${name}`;
    },

    openProject: async()=>{
      if(nativeBridge){
        const assets=await nativeCall('openFiles',{multiple:false,type:['application/json','text/plain','application/octet-stream']});
        const asset=assets?.[0];
        if(!asset)return null;
        const decoded=decodeBytes(await nativeFileBytes(asset),'auto');
        const project=window.DKDSProjectFormat?.parseProjectText?window.DKDSProjectFormat.parseProjectText(decoded.text):JSON.parse(decoded.text);
        return {path:asset.path,project};
      }
      if(canUseFileSystemAccess()){
        try{
          const [handle]=await window.showOpenFilePicker({
            multiple:false,
            types:[{description:'DK Data Studio Project',accept:{'application/json':['.json']}}]
          });
          if(!handle)return null;
          const file=await handle.getFile();
          const path=projectPathForHandle(handle);
          projectFileHandles.set(path,handle);
          const bytes=new Uint8Array(await file.arrayBuffer());
          const project=window.DKDSProjectFormat?.parseProjectBytes?window.DKDSProjectFormat.parseProjectBytes(bytes).project:JSON.parse(new TextDecoder().decode(bytes));
          return {path,project};
        }catch(err){
          if(err?.name==='AbortError')return null;
          console.warn('[DKDS web project open picker]',err);
        }
      }
      const files=await chooseFiles({multiple:false,accept:'.json,.dkds.json,application/json'});
      const file=files[0];
      if(!file)return null;
      const bytes=new Uint8Array(await file.arrayBuffer());
      const project=window.DKDSProjectFormat?.parseProjectBytes?window.DKDSProjectFormat.parseProjectBytes(bytes).project:JSON.parse(new TextDecoder().decode(bytes));
      return {path:`web://${file.name}`,project};
    },

    getRuntimeStatus: async()=>{
      if(nativeBridge){
        try{
          const native=await nativeCall('runtimeStatus');
          if(native?.memory?.workingSetBytes>0)return native;
        }catch{}
      }
      const memory=performance?.memory||{};
      return {
        runtime:nativeBridge?'android':'web',
        platform:navigator.platform||'',
        isPackaged:false,
        processCount:1,
        memory:{
          workingSetBytes:Number(memory.usedJSHeapSize)||0,
          jsHeapUsedBytes:Number(memory.usedJSHeapSize)||0,
          jsHeapLimitBytes:Number(memory.jsHeapSizeLimit)||0
        },
        components:[{
          id:'web:renderer',type:'renderer',pid:0,label:nativeBridge?'Android WebView JS Heap':'网页 JS Heap',
          pluginId:'',activityId:'',workingSetBytes:Number(memory.usedJSHeapSize)||0,
          peakWorkingSetBytes:Number(memory.totalJSHeapSize)||0,privateBytes:Number(memory.usedJSHeapSize)||0
        }]
      };
    },

    ...(nativeBridge?{
      pluginReadPackage:(bytes,pin)=>window.DKDSMobilePluginArchive.readPackage(bytes,pin)
    }:{}),
    pluginExportPackage:async id=>{
      const source='core.plugin-manager.export-package';
      const intent=nativeBridge?nativeUserIntent?.consume?.('export',{source}):null;
      if(nativeBridge&&!intent)return null;
      const installed=nativeBridge?appliedMobilePackage(await mobilePluginGet(id)):null;
      const manifest=installed?.manifest||bundledRow(id)?.manifest;
      if(!manifest)throw Error('未找到插件：'+id);
      let bytes;
      if(installed)bytes=await window.DKDSMobilePluginArchive.writePackage(installed);
      else{
        const url=new URL('generated/plugins/'+encodeURIComponent(id)+'.dkplugin',window.location.href);
        const response=await fetch(url,{cache:'no-store'});
        if(!response.ok)throw Error('插件导出资源读取失败：'+id);
        bytes=new Uint8Array(await response.arrayBuffer());
      }
      const name=id+'-'+manifest.version+'.dkplugin';
      if(nativeBridge){
        let binary='';
        for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
        const uri=await nativeCall('saveBase64',{name,base64:btoa(binary),mimeType:'application/zip',source,nativeIntent:intent});
        return uri?{id,name,version:manifest.version,uri}:null;
      }
      downloadBlob(new Blob([bytes],{type:'application/zip'}),name);
      return {id,name,version:manifest.version};
    },
    pluginInstallSupportsSnapshot: !!nativeBridge,
    pluginExternalList: async()=>{
      if(!nativeBridge)return {packages:[],errors:[],unsupported:true};
      try{return {packages:(await mobilePluginList()).filter(pkg=>!bundledRow(pkg?.manifest?.id)).map(appliedMobilePackage).filter(Boolean),errors:[],unsupported:false};}
      catch(err){return {packages:[],errors:[{file:'Android plugin store',error:err.message}],unsupported:false};}
    },
    pluginOverrideList: async()=>{
      if(!nativeBridge)return {packages:[],errors:[]};
      const packages=[],trialIds=[];
      for(const record of await mobilePluginList()){
        const id=record?.manifest?.id,row=bundledRow(id);
        if(baselineRecoveryRecord(record)){
          // The marker is not executable. Its zero version is also ignored
          // and pruned by older Android hosts that lack the receipt API.
          if(rollbackMatches(record,id,row?.manifest?.version,'builtin'))notePendingRollback(record);
          else await compareAndStoreMobilePlugin(id,record,null);
          continue;
        }
        if(!row)continue;
        // An APK may supply a newer baseline. Do not delete a newer record
        // installed by another view after taking this snapshot.
        if(!newerVersion(record.manifest.version,row.manifest?.version||'0.0.0')){
          await compareAndStoreMobilePlugin(id,record,null);
          continue;
        }
        packages.push(appliedMobilePackage(record));
        if(record.androidOverrideTrial){
          mobileOverrideTrials.set(id,record);
          trialIds.push(id);
        }else notePendingRollback(record);
      }
      return {packages,errors:[],trialIds};
    },
    pluginSettleMobileOverride: async(id,decision)=>{
      if(!nativeBridge||!['keep','restore'].includes(decision))return {ok:false};
      const record=mobileOverrideTrials.get(id);
      if(!record)return {ok:false};
      mobileOverrideTrials.delete(id);
      const baseline=bundledRow(id)?.manifest?.version||'0.0.0';
      const previous=record.androidOverrideTrial.previous;
      const fallback=previous?.manifest?.id===id&&newerVersion(previous.manifest.version,baseline)?appliedMobilePackage(previous):null;
      if(decision==='keep')return {ok:await compareAndStoreMobilePlugin(id,record,appliedMobilePackage(record)),package:null};
      // Record the outcome in the same CAS as package rollback. This is not
      // yet a receipt; the kernel will confirm only after actual activation.
      const failedVersion=record.manifest.version,restoredVersion=fallback?.manifest?.version||baseline;
      // Legacy JSON may have other version labels. Keep its existing restore
      // behavior without projecting ambiguous labels as a confirmed receipt.
      if(!receiptVersion(failedVersion)||!receiptVersion(restoredVersion)){
        if(!await compareAndStoreMobilePlugin(id,record,fallback))return {ok:false};
        return {ok:true,package:fallback};
      }
      const marker={attemptId:uuid(),layer:fallback?'override':'builtin',failedVersion,restoredVersion,confirmed:false};
      const candidate={...(fallback||{manifest:{id,version:'0.0.0'}}),androidRollback:marker};
      if(!await compareAndStoreMobilePlugin(id,record,candidate))return {ok:false};
      notePendingRollback(candidate);
      return {ok:true,package:fallback};
    },
    pluginSelectPackage: async()=>{
      if(!nativeBridge)return {canceled:true};
      try{
        const archive=window.DKDSMobilePluginArchive;
        if(!archive)throw new Error('当前客户端缺少插件包读取组件，请更新 Android 客户端。');
        const assets=await nativeCall('openFiles',{multiple:false,selection:'plugin',
          type:['application/octet-stream','application/zip','application/x-zip-compressed']});
        if(!assets?.length)return {canceled:true};
        const bytes=await selectedPluginBytes(assets,archive.maxBytes);
        const pkg=await archive.normalizeStore(bytes);
        if(!pkg)throw new Error('Mobile plugin package validator is unavailable.');
        assertCurrentExternalPluginId(pkg.manifest.id);
        const previous=await mobilePluginGet(pkg.manifest.id),token=`plugin-${uuid()}`,bundled=bundledRow(pkg.manifest.id);
        if(bundled){const effective=effectiveVersion(bundled,previous);if(!newerVersion(pkg.manifest.version,effective))throw new Error(`内置插件更新版本必须高于当前有效版本 ${effective}`);
          pluginInstallPending.set(token,{pkg,previous,bundled:true});
          return {ok:true,token,manifest:pkg.manifest,exists:true,installationKind:'override',requiresRestart:true,bundledVersion:String(bundled.manifest?.version||''),previousVersion:effective};}
        const restart=algRestart(previous,pkg);pluginInstallPending.set(token,{pkg,previous,restart});
        return {ok:true,token,manifest:pkg.manifest,exists:!!previous,previousVersion:previous?.manifest?.version||null,...(restart?{requiresRestart:true}:{})};
      }catch(err){return {ok:false,error:{title:'移动端插件包校验失败',message:err.message,code:'mobile-package-invalid'}};}
    },
    pluginCancelInstall: async token=>pluginInstallPending.delete(String(token||'')),
    pluginInstallPackage: async token=>{
      const pending=pluginInstallPending.get(String(token||''));
      if(!pending)return {ok:false,error:{message:'插件安装确认已过期，请重新选择插件包。',code:'mobile-install-token-expired'}};
      pluginInstallPending.delete(String(token||''));
      const installed={...pending.pkg,installedAt:new Date().toISOString()};
      const next=pending.bundled?stagedMobileOverride(installed,pending.previous):installed;
      if(!await compareAndStoreMobilePlugin(installed.manifest.id,pending.previous,next)){
        return {ok:false,error:{code:'mobile-install-state-changed',title:'插件版本已变更',
          message:'等待确认时插件已变更，请重新选择插件包并确认当前版本。'}};
      }
      if(pending.bundled)return {ok:true,installationKind:'override',requiresRestart:true,package:{...installed,installationKind:'override',requiresRestart:true,previousPackage:appliedMobilePackage(pending.previous)}};
      return {ok:true,package:{...installed,previousPackage:pending.previous||null,...(pending.restart?{installationKind:'external',requiresRestart:true}:{})}};
    },
    pluginValidateGeneratedPackage: async raw=>{
      try{
        const pkg=window.DKDSMobilePluginPackage?.normalize(raw);
        if(!pkg)throw new Error('Mobile plugin package validator is unavailable.');
        assertCurrentExternalPluginId(pkg.manifest.id);
        return {ok:true,package:pkg,manifest:pkg.manifest};
      }catch(err){return {ok:false,error:{title:'生成插件包无效',message:String(err?.message||err),code:'mobile-generated-package-invalid'}};}
    },
    pluginInstallGeneratedPackage: async payload=>{
      if(!nativeBridge)return {ok:false,error:{message:'当前运行环境不支持安装生成插件。'}};
      try{
        const raw=payload?.package||payload;
        const pkg=window.DKDSMobilePluginPackage?.normalize(raw);
        if(!pkg)throw new Error('Mobile plugin package validator is unavailable.');
        assertCurrentExternalPluginId(pkg.manifest.id);
        const previous=await mobilePluginGet(pkg.manifest.id),bundled=bundledRow(pkg.manifest.id);
        if(bundled&&payload.expectedPrevious!==undefined)throw Error('当前插件不再是外部插件，请重新检查。');
        if(bundled){const effective=effectiveVersion(bundled,previous);if(!newerVersion(pkg.manifest.version,effective))throw new Error(`内置插件更新版本必须高于当前有效版本 ${effective}`);}
        const installed={...pkg,installedAt:new Date().toISOString(),generatedBy:String(payload?.source||'studio-kernel')};
        if(bundled){
          const next=stagedMobileOverride(installed,previous);
          if(!await compareAndStoreMobilePlugin(pkg.manifest.id,previous,next))
            throw Error('插件已在另一窗口更新，请重新检查版本。');
          return {ok:true,installationKind:'override',requiresRestart:true,package:{...installed,installationKind:'override',requiresRestart:true,previousPackage:appliedMobilePackage(previous)}};
        }
        const restart=algRestart(previous,pkg);
        if(payload.expectedPrevious!==undefined||restart){
          if((payload.expectedPrevious!==undefined&&!sameInstalledRecord(appliedMobilePackage(previous),payload.expectedPrevious))||
             !await compareAndStoreMobilePlugin(pkg.manifest.id,previous,installed))
            throw Error('等待确认时插件已变更，请重新检查。');
        }else await mobilePluginPut(installed);
        return {ok:true,package:{...installed,previousPackage:previous||null,...(restart?{installationKind:'external',requiresRestart:true}:{})}};
      }catch(err){return {ok:false,error:{title:'生成插件安装失败',message:String(err?.message||err),code:'mobile-generated-install-failed'}};}
    },
    pluginRestorePackage: async payload=>{
      if(!nativeBridge)return false;
      const id=String(payload?.id||payload?.package?.manifest?.id||'');
      if(MOBILE_RETIRED_PLUGIN_IDS.has(id)){await mobilePluginDelete(id);return true;}
      if(payload?.package)await mobilePluginPut(payload.package);else if(id)await mobilePluginDelete(id);
      return true;
    },
    pluginUninstall: async payload=>{
      if(!nativeBridge)return false;
      await mobilePluginDelete(typeof payload==='string'?payload:payload?.id);
      return true;
    },
    pluginOpenFolder: async()=>false,

    updateGetStatus: async()=>({
      phase:'disabled',message:nativeBridge?'Android React Native 壳层不执行桌面程序热更新。':'网页版由局域网桌面端提供，不执行桌面程序热更新。',
      currentVersion:document.querySelector('.version')?.textContent?.replace(/^v/,'')||'web',
      availableVersion:null,serverUrl:location.origin,canApply:false,isPackaged:false,isPortable:false,
      autoDiscover:false,autoDownload:false
    }),
    updateGetSettings: async()=>({serverUrl:'',autoDiscover:false,autoDownload:false,checkIntervalMinutes:30}),
    updateSetSettings: async()=>({serverUrl:'',autoDiscover:false,autoDownload:false,checkIntervalMinutes:30}),
    updateCheckNow: async()=>null,
    updateDownloadNow: async()=>false,
    updateInstallNow: async()=>false,
    onUpdateStatus: ()=>()=>{},

    lanWebGetStatus: async()=>{
      if(!nativeBridge)return {running:true,noKey:true,key:'',urls:[location.origin],pairedClients:1,webClient:true,nativeClient:false};
      const state=await nativeCall('webStatus')||{};
      const urls=Array.isArray(state.urls)?state.urls.map(String).filter(Boolean):[];
      const url=String(state.url||urls[0]||'');if(url&&!urls.includes(url))urls.unshift(url);
      return {...state,running:!!state.running,enabled:state.enabled!==false,noKey:!!state.noKey,key:String(state.key||''),port:Number(state.port)||45910,url,urls,localhostUrl:String(state.localhostUrl||url),browserUrl:String(state.browserUrl||url),pairedClients:Number(state.pairedClients)||0,webClient:false,nativeClient:true,localOnly:false};
    },
    lanWebMakeQr: async()=>null,
    lanWebGetSettings: async()=>{
      if(!nativeBridge)return {enabled:true,noKey:true,port:Number(location.port)||80};
      const state=await window.electronAPI.lanWebGetStatus();
      return {enabled:state.enabled!==false,noKey:!!state.noKey,port:Number(state.port)||45910,localOnly:false};
    },
    lanWebSetSettings: async settings=>{
      if(!nativeBridge)return null;
      await nativeCall('webApplySettings',{enabled:settings?.enabled!==false,noKey:!!settings?.noKey,port:Number(settings?.port)||45910});
      return window.electronAPI.lanWebGetStatus();
    },
    lanWebStart: async()=>nativeBridge?(await nativeCall('webStart'),window.electronAPI.lanWebGetStatus()):null,
    lanWebStop: async()=>nativeBridge?(await nativeCall('webStop'),window.electronAPI.lanWebGetStatus()):null,
    lanWebOpen: async()=>nativeBridge?nativeCall('webOpen'):false,
    lanWebRegenerateKey: async()=>nativeBridge?(await nativeCall('webRegenerateKey'),window.electronAPI.lanWebGetStatus()):null,
    onLanWebStatus: ()=>()=>{}
  };
})();
