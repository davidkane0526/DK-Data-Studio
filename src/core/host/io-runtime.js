(() => {
  if (window.DKDSIO) return;

  const VERSION = '1.1.0';
  const ownerScopes = new Map();
  let host = {};
  const bridge = () => window.electronAPI || {};
  const dataBridge = () => window.DKDSTauriDataHost || bridge();
  // Directory tokens stay private to Core. Stable display paths carry only
  // a source digest/name, and resolve through the selected folder snapshot.
  const folderRefs=new Map(),folderGroups=new Map();
  const folderMethods=['pickDataFolder','folderPage','folderReadOpen','folderReadChunk','folderReadClose','releaseDataFolder'];
  const canOpenDataFolder=()=>folderMethods.every(name=>typeof dataBridge()?.[name]==='function');
  async function releaseFolderRef(path){
    const ref=folderRefs.get(path);if(!ref)return false;
    folderRefs.delete(path);
    const group=folderGroups.get(ref.grant);group?.paths.delete(path);
    if(group&&!group.paths.size){folderGroups.delete(ref.grant);await group.api.releaseDataFolder({grant:ref.grant});}
    return true;
  }
  async function openDataFolder(){
    if(!canOpenDataFolder())throw Error('本地文件夹选择在此平台不可用。');
    const api=dataBridge(),selection=await api.pickDataFolder();
    if(!selection)return {files:[],skipped:0};
    const {grant,total,skipped}=selection;
    if(typeof grant!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(grant))throw Error('无效的数据文件夹许可。');
    let accepted=false;
    try{
      if(folderGroups.has(grant)||!Number.isSafeInteger(total)||total<0||total>1024||!Number.isSafeInteger(skipped)||skipped<0||skipped>16384)throw Error('无效的数据文件夹结果。');
      const entries=[],keys=new Set(),selectionId=window.crypto.randomUUID().replaceAll('-','');
      for(let offset=0;offset<total;){
        const page=await api.folderPage({grant,offset,limit:32});
        if(page?.offset!==offset||page.total!==total||!Array.isArray(page.rows)||!page.rows.length||page.rows.length>32)throw Error('无效的文件夹分页。');
        const end=offset+page.rows.length;
        if(end>total||page.nextOffset!==(end<total?end:null))throw Error('无效的文件夹分页。');
        for(const [i,row] of page.rows.entries()){
          if(row.index!==offset+i||!/^[0-9a-f]{64}$/.test(row.sourceKey||'')||typeof row.name!=='string'||!row.name||row.name.length>255||
             /[\\/\x00-\x1f\x7f]/.test(row.name)||!Number.isSafeInteger(row.size)||row.size<0||row.size>512*1024*1024||keys.has(row.sourceKey))throw Error('无效的文件夹条目。');
          keys.add(row.sourceKey);
          const sourcePath='dkds-folder-source://'+row.sourceKey+'/'+encodeURIComponent(row.name);
          const path='dkds-folder-data://'+selectionId+'/'+row.sourceKey+'/'+encodeURIComponent(row.name);
          entries.push({path,sourcePath,name:row.name,size:row.size,index:row.index,directoryLazy:true});
        }
        offset=end;
      }
      if(!entries.length)return {files:[],skipped};
      for(const entry of entries)if(folderRefs.has(entry.path))await releaseFolderRef(entry.path).catch(()=>{});
      folderGroups.set(grant,{api,paths:new Set(entries.map(row=>row.path))});
      for(const entry of entries)folderRefs.set(entry.path,{api,grant,index:entry.index});
      accepted=true;
      return {files:entries.map(({path,sourcePath,name,size,directoryLazy})=>({path,sourcePath,name,size,directoryLazy})),skipped};
    }finally{if(!accepted)await api.releaseDataFolder({grant}).catch(()=>{});}
  }
  const escCsv = value => {
    const text=String(value ?? '');
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g,'""')}"` : text;
  };
  const safeName=(value,fallback='export')=>String(value||fallback).replace(/[\\/:*?"<>|]+/g,'_').trim()||fallback;

  function configure(next={}) { host = next || {}; }
  function requireMethod(name){
    const fn=bridge()?.[name];
    if(typeof fn!=='function')throw new Error(`I/O bridge method unavailable: ${name}`);
    return fn.bind(bridge());
  }
  async function saveText(options={}){
    const save=window.DKDSTauriExportHost?.saveText||requireMethod('saveText');
    return save({
      defaultName:safeName(options.defaultName||'export.txt','export.txt'),
      content:String(options.content??''),
      filters:Array.isArray(options.filters)?options.filters:undefined,
      source:String(options.source||'core.io.saveText')
    });
  }
  async function saveBase64(options={}){
    const save=window.DKDSTauriExportHost?.saveBase64||requireMethod('saveBase64');
    return save({
      defaultName:safeName(options.defaultName||'export.bin','export.bin'),
      base64:String(options.base64||''),
      mimeType:String(options.mimeType||'application/octet-stream'),
      filters:Array.isArray(options.filters)?options.filters:undefined,
      source:String(options.source||'core.io.saveBase64')
    });
  }
  // Deliberately not part of the scoped Plugin API: only the app's own
  // explicit document-reference action may launch this system picker.
  const canPickPdfReference=()=>typeof dataBridge()?.pickPdfReference==='function';
  async function pickPdfReference(){
    const api=dataBridge();
    if(typeof api?.pickPdfReference!=='function')throw Error('PDF document reference picker is unavailable in this host.');
    return api.pickPdfReference();
  }
  async function openDataFiles(options={}){
    const api=dataBridge(),fn=api?.openDataFiles;
    if(typeof fn!=='function')throw new Error('Data-file picker is unavailable in this host.');
    return fn.call(api,options);
  }
  async function releaseSelectedDataFile(path){
    if(folderRefs.has(path))return releaseFolderRef(path);
    return (await window.DKDSTauriDataHost?.releaseDataFile?.(path))??false;
  }
  const DATA_READ_CHUNK_BYTES=256*1024;
  const DATA_READ_DESKTOP_IN_FLIGHT=2;
  const DATA_READ_MOBILE_IN_FLIGHT=1;
  function dataReadPolicy(){
    const doc=typeof document!=='undefined'?document:null,mobile=doc?.documentElement?.classList?.contains('react-native-client')||doc?.body?.classList?.contains('react-native-client')||false;
    return Object.freeze({chunkBytes:DATA_READ_CHUNK_BYTES,maxInFlight:mobile?DATA_READ_MOBILE_IN_FLIGHT:DATA_READ_DESKTOP_IN_FLIGHT});
  }
  function abortError(reason='Data read aborted.'){
    try{return new DOMException(String(reason||'Data read aborted.'),'AbortError');}
    catch{const err=new Error(String(reason||'Data read aborted.'));err.name='AbortError';return err;}
  }
  function assertNotAborted(signal){if(signal?.aborted)throw abortError(signal.reason);}
  function base64Bytes(base64){
    const bin=atob(String(base64||'')),bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    return bytes;
  }
  function normalizeTextEncoding(value='auto'){
    const raw=String(value||'auto').trim().toLowerCase().replace(/_/g,'-');
    if(raw==='auto')return 'auto';
    if(raw==='utf8'||raw==='utf-8')return 'utf-8';
    if(raw==='utf16'||raw==='utf-16'||raw==='utf16le'||raw==='utf-16le')return 'utf-16le';
    if(raw==='utf16be'||raw==='utf-16be')return 'utf-16be';
    if(raw==='gbk'||raw==='gb2312'||raw==='gb-18030'||raw==='gb18030')return 'gb18030';
    return raw;
  }
  function detectTextEncoding(bytes,requested='auto'){
    const fixed=normalizeTextEncoding(requested);
    if(fixed!=='auto')return fixed;
    if(bytes?.length>=3&&bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)return 'utf-8';
    if(bytes?.length>=2&&bytes[0]===0xff&&bytes[1]===0xfe)return 'utf-16le';
    if(bytes?.length>=2&&bytes[0]===0xfe&&bytes[1]===0xff)return 'utf-16be';
    try{new TextDecoder('utf-8',{fatal:true}).decode(bytes||new Uint8Array(),{stream:true});return 'utf-8';}
    catch{return 'gb18030';}
  }
  async function readDataChunks(options={}){
    const path=String(options.path||'').trim();if(!path)throw new Error('Data read path is required.');
    const folder=folderRefs.get(path),api=folder?.api||dataBridge();
    if(path.startsWith('dkds-folder-source://')||(path.startsWith('dkds-folder-data://')&&!folder))throw new Error('数据文件夹选择已失效，请重新选择文件夹。');
    const open=folder?api?.folderReadOpen:api?.openDataRead,read=folder?api?.folderReadChunk:api?.readDataChunk,close=folder?api?.folderReadClose:api?.closeDataRead;
    if(typeof open!=='function'||typeof read!=='function'||typeof close!=='function')throw new Error('Bounded data-read bridge is unavailable in this host.');
    const signal=options.signal||null,onChunk=typeof options.onChunk==='function'?options.onChunk:null;
    assertNotAborted(signal);
    const session=await open.call(api,folder?{grant:folder.grant,index:folder.index}:{path});
    const token=String(session?.token||'');if(!token)throw new Error('Host did not return a data-read token.');
    let totalSize=Math.max(0,Number(session?.size)||0);const knownSize=totalSize>0,policy=dataReadPolicy(),hostMax=Math.max(1,Number(session?.maxChunkBytes)||policy.chunkBytes);
    const chunkBytes=Math.max(1,Math.min(policy.chunkBytes,hostMax));
    const boundedMax=options.maxBytes==null?Infinity:Math.max(0,Number(options.maxBytes)||0),targetBytes=knownSize?Math.min(totalSize,boundedMax):boundedMax;
    const maxInFlight=Math.max(1,Math.min(policy.maxInFlight,Number.isFinite(targetBytes)?Math.ceil(Math.max(1,targetBytes)/chunkBytes):policy.maxInFlight));
    let nextOffset=0,bytesRead=0,chunks=0,closed=false,hitEof=false;
    const pending=new Map();
    const schedule=()=>{
      while(nextOffset<targetBytes&&pending.size<maxInFlight){
        const offset=nextOffset,length=Math.min(chunkBytes,targetBytes-offset);
        nextOffset+=length;
        pending.set(offset,Promise.resolve(read.call(api,{token,offset,length})).then(result=>({offset,result,error:null}),error=>({offset,result:null,error})));
      }
    };
    try{
      schedule();
      while(pending.size){
        assertNotAborted(signal);
        const offset=Math.min(...pending.keys()),row=await pending.get(offset);pending.delete(offset);
        assertNotAborted(signal);if(row?.error)throw row.error;
        const result=row?.result||{};if(!knownSize&&Number(result?.size)>0)totalSize=Math.max(totalSize,Number(result.size)||0);const bytes=base64Bytes(result.base64||'');
        const actual=Math.min(bytes.length,Math.max(0,targetBytes-offset));
        if(actual>0){
          const view=actual===bytes.length?bytes:bytes.subarray(0,actual);
          if(onChunk)await onChunk(view,Object.freeze({offset,bytesRead:actual,totalSize,targetBytes,eof:Boolean(result.eof)||offset+actual>=targetBytes}));
          bytesRead+=actual;chunks+=1;
        }
        if(!actual||result.eof){hitEof=true;pending.clear();break;}
        schedule();
      }
      const truncated=knownSize?bytesRead<totalSize:(!hitEof&&Number.isFinite(targetBytes));return Object.freeze({path,name:String(session?.name||''),size:totalSize,bytesRead,chunks,truncated,policy});
    }finally{
      if(!closed){closed=true;try{await close.call(api,{token});}catch{}}
    }
  }
  async function readDataTextChunks(options={}){
    let decoder=null,encoding='',first=true;
    const onTextChunk=typeof options.onTextChunk==='function'?options.onTextChunk:null;
    const meta=await readDataChunks({...options,onChunk:async(bytes,chunk)=>{
      if(first){encoding=detectTextEncoding(bytes,options.encoding||'auto');decoder=new TextDecoder(encoding);first=false;}
      let text=decoder.decode(bytes,{stream:true});
      if(chunk.offset===0)text=text.replace(/^\uFEFF/,'');
      if(text&&onTextChunk)await onTextChunk(text,chunk);
    }});
    if(first){encoding=detectTextEncoding(new Uint8Array(),options.encoding||'auto');decoder=new TextDecoder(encoding);}
    const tail=decoder.decode();if(tail&&onTextChunk)await onTextChunk(tail,Object.freeze({offset:meta.bytesRead,bytesRead:0,totalSize:meta.size,targetBytes:meta.bytesRead,eof:true,tail:true}));
    return Object.freeze({...meta,encoding});
  }
  async function readDataText(options={}){
    const parts=[];
    const meta=await readDataTextChunks({...options,onTextChunk:async(text,chunk)=>{parts.push(text);if(typeof options.onTextChunk==='function')await options.onTextChunk(text,chunk);}});
    return Object.freeze({...meta,text:parts.join('')});
  }
  async function readDataLines(options={}){
    const onLines=typeof options.onLines==='function'?options.onLines:null;if(!onLines)throw new Error('readDataLines requires onLines(lines, meta).');
    let carry='',lineNumber=0;
    const meta=await readDataTextChunks({...options,onTextChunk:async(text,chunk)=>{
      const merged=carry+text,rows=[];let start=0,i=0;
      while(i<merged.length){
        const code=merged.charCodeAt(i);
        if(code===10){rows.push(merged.slice(start,i));start=i+1;i+=1;continue;}
        if(code===13){if(i+1>=merged.length)break;rows.push(merged.slice(start,i));if(merged.charCodeAt(i+1)===10)i+=1;start=i+1;i+=1;continue;}
        i+=1;
      }
      carry=merged.slice(start);
      if(rows.length){const startLine=lineNumber+1;lineNumber+=rows.length;await onLines(rows,Object.freeze({...chunk,startLine,endLine:lineNumber}));}
    }});
    if(carry.endsWith('\r'))carry=carry.slice(0,-1);if(carry){lineNumber+=1;await onLines([carry],Object.freeze({offset:meta.bytesRead,bytesRead:0,totalSize:meta.size,targetBytes:meta.bytesRead,eof:true,startLine:lineNumber,endLine:lineNumber,tail:true}));}
    return Object.freeze({...meta,lineCount:lineNumber});
  }
  async function readDataTextPreview(options={}){
    const maxBytes=Math.max(1,Math.min(1024*1024,Number(options.maxBytes)||384*1024));
    return readDataText({...options,maxBytes});
  }
  async function writeClipboardText(text){
    const value=String(text??'');
    if(window.DKDSTauriProjectHost||window.DKDSTauriActivityHost?.child)return window.DKDSTauriClipboardHost?.writeText(value)??false;
    if(typeof host?.copyTextToClipboard==='function')return host.copyTextToClipboard(value);
    const nativeCopy=bridge()?.copyText;
    if(typeof nativeCopy==='function')return nativeCopy.call(bridge(),value);
    if(navigator?.clipboard?.writeText)return navigator.clipboard.writeText(value);
    throw new Error('Clipboard service is unavailable.');
  }
  function svgText(node,{xmlDeclaration=true}={}){
    if(!node)throw new Error('SVG element is required.');
    const clone=node.cloneNode(true);
    clone.setAttribute?.('xmlns','http://www.w3.org/2000/svg');
    const text=new XMLSerializer().serializeToString(clone);
    return xmlDeclaration?`<?xml version="1.0" encoding="UTF-8"?>\n${text}`:text;
  }
  async function saveSvg(node,defaultName='plot.svg'){
    return saveText({defaultName,content:svgText(node),filters:[{name:'SVG',extensions:['svg']}]});
  }
  async function saveSvgPng(node,defaultName='plot.png',{scale=2,background='#fff'}={}){
    if(!node)throw new Error('SVG element is required.');
    const rect=node.getBoundingClientRect();
    const w=Math.max(1,Math.round(rect.width||Number(node.getAttribute?.('width'))||1));
    const h=Math.max(1,Math.round(rect.height||Number(node.getAttribute?.('height'))||1));
    const xml=svgText(node,{xmlDeclaration:false});
    const blob=new Blob([xml],{type:'image/svg+xml;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    try{
      const img=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('SVG rasterization failed.'));image.src=url;});
      const canvas=document.createElement('canvas');canvas.width=w*scale;canvas.height=h*scale;
      const ctx=canvas.getContext('2d');ctx.scale(scale,scale);ctx.fillStyle=background;ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
      const dataUrl=canvas.toDataURL('image/png');
      return saveBase64({defaultName,base64:dataUrl.split(',')[1]||'',mimeType:'image/png',filters:[{name:'PNG',extensions:['png']}]});
    } finally { URL.revokeObjectURL(url); }
  }
  // Use the existing D3 row decoder, never object conversion or type inference.
  // Its permissive tokenizer can otherwise skip a character after a closing
  // quote, so reject malformed quotes before decoding. Quoted newlines are valid.
  function parseRows(text,readRow){
    if(typeof text!=='string'||typeof window.d3?.csvParseRows!=='function')throw new Error('CSV row decoder unavailable or missing text.');
    const raw=text.replace(/^\uFEFF/,'');
    const separator=c=>c===','||c==='\n'||c==='\r';
    let quoted=false;
    for(let i=raw.indexOf('"');i>=0;i=raw.indexOf('"',i+1)){
      if(quoted&&raw[i+1]==='"'){i++;continue;}
      if(quoted?i+1<raw.length&&!separator(raw[i+1]):i>0&&!separator(raw[i-1]))
        throw new Error('CSV quote outside a field boundary.');
      quoted=!quoted;
    }
    if(quoted)throw new Error('CSV quoted field has no closing quote.');
    return window.d3.csvParseRows(raw,readRow);
  }
  function tableCsv(table,{columns=null,rows=null,includeUnits=false,lossless=false}={}){
    const cols=(columns||table?.columns||[]).map(c=>typeof c==='string'?{key:c,name:c}:c);
    const n=rows==null?Number(table?.rowCount||Math.max(0,...cols.map(c=>c.values?.length||0))):Number(rows);
    const out=[cols.map(c=>{
      const name=c.name||c.key||'column';
      return escCsv(includeUnits&&c.unit&&!name.endsWith('['+c.unit+']')&&!name.endsWith('('+c.unit+')')?name+' ['+c.unit+']':name);
    }).join(',')];
    for(let i=0;i<n;i++)out.push(cols.map(c=>{
      const value=c.values?.[i];
      if(!lossless)return escCsv(value??'');
      // Match the data-center CSV contract, including blank single-column rows.
      const field=value==null||Number.isNaN(value)?'':Object.is(value,-0)?'-0':value;
      return cols.length===1&&field===''?'""':escCsv(field);
    }).join(','));
    return out.join('\n');
  }
  async function saveCsv(content,defaultName='export.csv'){
    return saveText({defaultName,content:String(content??''),filters:[{name:'CSV',extensions:['csv']}]});
  }

  // R-20261208-007: built-in screenshot and screen recording (ctx.io.capture).
  // Desktop: the host captures its own window and saves to Pictures / Videos.
  // Android: the host saves a screenshot to the gallery; recording is left to the system recorder.
  // Browser (LAN web / preview): the browser asks which tab or window to capture, then downloads.
  const pad=n=>String(n).padStart(2,'0');
  const stamp=()=>{const d=new Date();return `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;};
  const frames=count=>new Promise(resolve=>{const step=left=>left>0?requestAnimationFrame(()=>step(left-1)):resolve();step(count);});
  // Browser fallback: hand the file to the normal save path (a download in the browser).
  async function download(blob,name){
    const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
    for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
    await saveBase64({defaultName:name,base64:btoa(binary),mimeType:blob.type||'application/octet-stream',source:'core.io.capture'});
  }
  const captureBridge=()=>window.DKDSTauriCaptureHost||bridge();
  // Never fall back to arbitrary screen/desktop capture in the native preview.
  const captureHostRestriction=()=>window.DKDSPlatform?.isTauriPreview?.()&&!window.DKDSTauriCaptureHost
    ?'当前环境不支持窗口截屏和录屏。':'';
  const displayUnavailable=()=>captureBridge().recordingUnsupported||captureHostRestriction()||(captureBridge().recordingSource||navigator.mediaDevices?.getDisplayMedia?'':'当前环境不支持屏幕采集');
  const captureDirectories=new WeakMap();
  async function chooseCaptureDirectory(){
    const blocked=captureHostRestriction();if(blocked)throw new Error(blocked);
    const native=typeof captureBridge().pickCaptureDirectory==='function';
    if(!native&&typeof window.showDirectoryPicker!=='function')throw new Error('当前环境不支持选择采集文件夹。');
    const target=native?await captureBridge().pickCaptureDirectory():await window.showDirectoryPicker({mode:'readwrite'});
    if(!target)return null;
    const directory=Object.freeze({name:target.name});
    captureDirectories.set(directory,native?{id:target.id}:{handle:target});
    return directory;
  }
  function captureDirectory(directory){
    if(!directory)return {};
    const target=captureDirectories.get(directory);
    if(!target)throw new Error('请重新选择采集保存文件夹。');
    return target;
  }
  async function saveCaptureBlob(blob,name,handle){
    if(!handle){await download(blob,name);return {path:name,downloaded:true};}
    const ext=name.slice(name.lastIndexOf('.')),base=name.slice(0,-ext.length);
    let fileName=name;
    for(let n=2;;n++){
      try{await handle.getFileHandle(fileName);}
      catch(error){if(error.name==='NotFoundError')break;throw error;}
      fileName=`${base}-${n}${ext}`;
    }
    const file=await handle.getFileHandle(fileName,{create:true});
    const writable=await file.createWritable();
    try{await writable.write(blob);await writable.close();}
    catch(error){try{await writable.abort();}catch{}throw error;}
    return {path:`${handle.name}/${fileName}`};
  }
  function captureSupport(){
    const blocked=captureHostRestriction();
    if(blocked)return {screenshot:blocked,recording:blocked,directory:false,hostUnavailable:true};
    return {
      screenshot:typeof captureBridge().captureScreenshot==='function'?'':displayUnavailable(),
      recording:displayUnavailable()||
        (typeof window.MediaRecorder==='function'?'':'当前环境不支持录屏'),
      recordingFrameRates:captureBridge().recordingFrameRates,recordingInfo:captureBridge().recordingInfo,
      directory:typeof captureBridge().pickCaptureDirectory==='function'||typeof window.showDirectoryPicker==='function'
    };
  }
  async function nativeRecordingCapability(){
    if(captureHostRestriction())return {supported:false};
    const host=captureBridge();
    return typeof host.nativeRecordingCapability==='function'?host.nativeRecordingCapability():{supported:false};
  }
  async function nativeRecordingSupport(){return (await nativeRecordingCapability()).supported===true;}
  async function displayStream(frameRate=30){
    const reason=displayUnavailable();
    if(reason)throw new Error(reason);
    return navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:frameRate,max:frameRate}},audio:false,preferCurrentTab:true,selfBrowserSurface:'include'});
  }
  async function screenshot({prefix='',directory}={}){
    const blocked=captureHostRestriction();if(blocked)throw new Error(blocked);
    const target=captureDirectory(directory);
    const cleaned=String(prefix).replace(/[^\p{L}\p{N} ._-]/gu,'_').replace(/^[^\p{L}\p{N}]+/u,'').slice(0,40).trimEnd();
    const name=`${cleaned||'截屏'}-${stamp()}.png`;
    if(typeof captureBridge().captureScreenshot==='function'){
      await frames(2);
      return captureBridge().captureScreenshot({name,directoryId:target.id});
    }
    const stream=await displayStream();
    try{
      const video=document.createElement('video');video.muted=true;video.playsInline=true;video.srcObject=stream;
      await video.play();await frames(3);
      const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;
      canvas.getContext('2d').drawImage(video,0,0);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw new Error('截屏失败：没有取到画面');
      return await saveCaptureBlob(blob,name,target.handle);
    }finally{stream.getTracks().forEach(track=>track.stop());}
  }
  let active=null,starting=false;
  const recordingType=()=>['video/mp4;codecs=avc1','video/mp4','video/webm;codecs=vp9','video/webm'].find(type=>window.MediaRecorder?.isTypeSupported?.(type))||'';
  async function save(session){
    const blob=new Blob(session.chunks,{type:session.type||'video/webm'});
    const name=`录屏-${session.stamp}.${/mp4/.test(session.type)?'mp4':'webm'}`;
    if(!blob.size)throw new Error('录屏没有画面');
    if(typeof bridge().saveRecording==='function')return bridge().saveRecording({name,bytes:new Uint8Array(await blob.arrayBuffer()),directoryId:session.target.id});
    return saveCaptureBlob(blob,name,session.target.handle);
  }
  // onEnd(result,error) is also called when the capture ends outside the app (for example the browser's stop button).
  async function startRecording(onEnd,{frameRate=30,videoBitsPerSecond=4000000,directory,nativeMode=false}={}){
    if(active||starting)return false;
    const reason=captureSupport().recording;
    if(reason&&!nativeMode)throw new Error(reason);
    if(!Number.isFinite(frameRate)||frameRate<1||frameRate>60)throw new RangeError('Invalid capture frame rate.');
    if(!Number.isInteger(videoBitsPerSecond)||videoBitsPerSecond<1||videoBitsPerSecond>20000000)throw new RangeError('Invalid video bit rate.');
    const target=captureDirectory(directory);
    starting=true;
    let stream,source,sink;
    const native=captureBridge().recordingSource?captureBridge():null;
    try{
      if(nativeMode){
        const capability=await nativeRecordingCapability();
        if(!capability.supported||typeof native?.chooseNativeRecording!=='function')throw new Error('当前环境不支持原生 MP4 录屏。');
        await frames(2);
        let choice=capability.active;
        if(!liveNativeReply(choice)){
          try{choice=await native.chooseNativeRecording({name:`录屏-${stamp()}.mp4`,directoryId:target.id});}
          catch(error){
            // The menu callback may have started before transport failed.
            // Reattach only to the exact current-page native session; never
            // issue another start or start WebM on ambiguous errors.
            choice=(await nativeRecordingCapability()).active;
            if(!liveNativeReply(choice))throw error;
          }
        }
        if(choice?.state==='dismissed')return false;
        if(choice?.state==='unsupported')throw new Error(choice.error||'当前保存位置不可用于原生录屏，请选择本地文件夹。');
        if(liveNativeReply(choice)){
          beginNativeRecording(native,choice,onEnd);
          return true;
        }
        // Only a deliberate WebM menu choice permits fallback, before any
        // native session exists. An error/invalid reply cannot start WebM.
        if(choice?.state!=='fallback')throw new Error('原生录屏未开始，未切换录屏方式。');
        if(reason)throw new Error(reason);
        frameRate=frameRate===4?4:8;
      }
      if(native){
        await frames(2);
        source=await native.recordingSource(frameRate,()=>{if(active?.source===source)void stopRecording().catch(()=>{});});
        stream=source.stream;
        sink=await native.beginRecordingFile(`录屏-${stamp()}.webm`,target.id,()=>{if(active?.source===source)void stopRecording().catch(()=>{});});
      }else{
        stream=await displayStream(frameRate);
        await frames(2);
      }
      beginRecording(stream,videoBitsPerSecond,target,onEnd,native,source,sink);
      return true;
    }catch(error){
      await source?.close();
      await sink?.finish(true).catch(()=>{});
      stream?.getTracks().forEach(track=>track.stop());
      throw error;
    }finally{
      starting=false;
    }
  }
  const clock=()=>window.performance?.now?.()??Date.now();
  function beginRecording(stream,videoBitsPerSecond,target,onEnd,native,source,sink){
    const type=native?native.recordingType():recordingType();
    const recorder=new MediaRecorder(stream,type?{mimeType:type,videoBitsPerSecond}:{videoBitsPerSecond});
    const session={
      recorder,target,native,source,writeError:null,limitTimer:null,type:type||recorder.mimeType,chunks:[],stamp:stamp(),startedAt:Date.now(),
      startTime:clock(),pausedAt:null,pausedDuration:0,finishTime:null,discard:false
    };
    recorder.ondataavailable=event=>{
      if(!event.data?.size||session.discard||session.writeError)return;
      if(sink){
        void sink.push(event.data).catch(error=>{
          session.writeError=error;
          if(active===session)void stopRecording().catch(()=>{});
        });
      }else session.chunks.push(event.data);
    };
    session.done=new Promise((resolve,reject)=>{
      recorder.onstop=resolve;
      recorder.onerror=event=>reject(event.error||new Error('当前环境不支持录屏'));
    }).finally(async()=>{
      if(session.limitTimer!==null)window.clearTimeout(session.limitTimer);
      await source?.close();
      stream.getTracks().forEach(track=>track.stop());
    }).then(async()=>{
      if(sink){
        const result=await sink.finish(session.discard||!!session.writeError);
        if(session.writeError&&!session.discard)throw session.writeError;
        return result;
      }
      return session.discard?null:save(session);
    },async error=>{
      await sink?.finish(true).catch(()=>{});
      throw error;
    }).finally(()=>{
      if(active===session)active=null;
    });
    session.done.then(result=>onEnd?.(result,null),error=>onEnd?.(null,error)).catch(console.error);
    stream.getVideoTracks()[0]?.addEventListener('ended',()=>{
      if(active===session)void stopRecording();
    });
    recorder.start(1000);
    active=session;
    if(native)session.limitTimer=window.setTimeout(()=>{if(active===session)void stopRecording().catch(()=>{});},native.recordingLimitMs?.(videoBitsPerSecond)??270000);
  }

  const nativeLiveStates=new Set(['starting','recording','paused','pausing','resuming','stopping','cancelling']);
  const nativeStates=new Set([...nativeLiveStates,'saved','cancelled','failed']);
  const liveNativeReply=reply=>typeof reply?.id==='string'&&!!reply.id&&nativeLiveStates.has(reply.state);
  function beginNativeRecording(host,choice,onEnd){
    let resolve,reject;
    const done=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
    const session={nativeSession:true,host,id:choice.id,state:'starting',startedAt:Date.now(),startTime:null,
      pausedAt:null,pausedDuration:0,finishTime:null,discard:false,done,resolve,reject,tail:Promise.resolve(),poll:null,transportError:null};
    active=session;
    done.then(result=>onEnd?.(result,null),error=>onEnd?.(null,error)).catch(console.error);
    applyNativeStatus(session,choice);
    scheduleNativeStatus(session,0);
  }
  function completeNative(session,reply){
    if(active!==session)return;
    window.clearTimeout(session.poll);
    active=null;
    if(reply.state==='failed')session.reject(new Error(reply.error||'原生录屏失败，未保存。'));
    else if(reply.state==='saved'){
      // A committed file remains saved even if querying its full display
      // path failed. Never invent a path or treat this as an unsaved file.
      session.resolve({committed:true,path:typeof reply.path==='string'?reply.path:null,
        name:typeof reply.name==='string'?reply.name:null,cleanupError:reply.cleanupError||null,
        ...(reply.stopReason==='window-resized'?{stopReason:'window-resized'}:{})});
    }else session.resolve(null);
  }
  function applyNativeStatus(session,reply){
    if(active!==session)return;
    if(reply?.id!==session.id||!nativeStates.has(reply.state))throw new Error('原生录屏状态不匹配。');
    session.transportError=null;
    const now=clock();
    if(reply.state==='recording'){
      if(session.startTime===null){session.startTime=now;session.startedAt=Date.now();}
      if(session.pausedAt!==null){session.pausedDuration+=now-session.pausedAt;session.pausedAt=null;}
    }else if(reply.state==='paused'&&session.pausedAt===null){session.pausedAt=now;}
    if(['stopping','cancelling'].includes(reply.state)&&session.finishTime===null)session.finishTime=now;
    session.state=reply.state;
    if(['saved','cancelled','failed'].includes(reply.state))completeNative(session,reply);
  }
  function nativeExchange(session,action){
    const request=session.tail.then(async()=>{
      if(active!==session)return;
      try{
        const reply=await session.host.nativeRecordingControl(action,session.id);
        applyNativeStatus(session,reply);
      }catch(error){
        if(active===session)session.transportError=String(error?.message||error);
        throw error;
      }
    });
    session.tail=request.catch(()=>{});
    return request;
  }
  function scheduleNativeStatus(session,delay=250){
    if(active!==session)return;
    session.poll=window.setTimeout(async()=>{
      try{await nativeExchange(session,'status');}catch{/* Do not assume stopped; poll exact ID again. */}
      scheduleNativeStatus(session);
    },delay);
  }
  function nativePause(session,pause){
    if(session.finishTime!==null||session.state!==(pause?'recording':'paused'))return false;
    session.state=pause?'pausing':'resuming';
    void nativeExchange(session,pause?'pause':'resume').catch(()=>{});
    return true;
  }
  function nativeStop(session,discard){
    if(!['stopping','cancelling'].includes(session.state)){
      session.finishTime=clock();session.discard=discard;
      session.state=discard?'cancelling':'stopping';
      return nativeExchange(session,discard?'cancel':'stop').catch(error=>{
        // No terminal ACK means admission remains held. User may retry
        // Stop/Cancel while status polling attempts to recover.
        if(active===session&&session.transportError)session.state='unknown';
        throw error;
      }).then(()=>session.done);
    }else if(session.transportError){
      return nativeExchange(session,discard?'cancel':'stop').then(()=>session.done);
    }
    return session.done;
  }
  function pauseRecording(){
    if(active?.nativeSession)return nativePause(active,true);
    if(!active||active.finishTime!==null||active.pausedAt!==null)return false;
    active.recorder.pause();
    active.source?.pause(true);
    active.pausedAt=clock();
    return true;
  }
  function resumeRecording(){
    if(active?.nativeSession)return nativePause(active,false);
    if(!active||active.finishTime!==null||active.pausedAt===null)return false;
    active.recorder.resume();
    active.source?.pause(false);
    active.pausedDuration+=clock()-active.pausedAt;
    active.pausedAt=null;
    return true;
  }
  function stopRecording({discard=false}={}){
    const session=active;if(!session)return Promise.resolve(null);
    if(session.nativeSession)return nativeStop(session,discard);
    if(session.finishTime===null&&session.recorder.state!=='inactive'){
      session.finishTime=clock();
      session.discard=discard;
      if(discard)session.chunks.length=0;
      session.source?.pause(true);
      session.recorder.stop();
    }
    return session.done;
  }
  function recording(){
    if(!active)return null;
    if(active.nativeSession){
      const {startedAt,startTime,pausedAt,pausedDuration,finishTime,state,transportError}=active;
      return {startedAt,elapsedMs:startTime===null?0:Math.max(0,(pausedAt??finishTime??clock())-startTime-pausedDuration),
        state:state==='stopping'?'saving':state==='cancelling'?'aborting':state,
        native:true,transportError};
    }
    const {startedAt,startTime,pausedAt,pausedDuration,finishTime,discard}=active;
    return {
      startedAt,elapsedMs:Math.max(0,(pausedAt??finishTime??clock())-startTime-pausedDuration),
      state:finishTime!==null?(discard?'aborting':'saving'):pausedAt!==null?'paused':'recording'
    };
  }
  const capture=Object.freeze({
    support:captureSupport,nativeRecordingSupport,chooseDirectory:chooseCaptureDirectory,screenshot,startRecording,
    pauseRecording,resumeRecording,stopRecording,recording
  });

  function createScope(owner){
    const id=String(owner||'plugin');
    const scopedSaveText=options=>saveText({...options,source:options?.source||`plugin:${id}:saveText`});
    const scopedSaveBase64=options=>saveBase64({...options,source:options?.source||`plugin:${id}:saveBase64`});
    const scopedSaveCsv=(content,defaultName='export.csv')=>scopedSaveText({defaultName,content:String(content??''),filters:[{name:'CSV',extensions:['csv']}],source:`plugin:${id}:saveCsv`});
    const scopedSaveSvg=(node,defaultName='plot.svg')=>scopedSaveText({defaultName,content:svgText(node),filters:[{name:'SVG',extensions:['svg']}],source:`plugin:${id}:saveSvg`});
    const scopedSaveSvgPng=async(node,defaultName='plot.png',options={})=>{
      if(!node)throw new Error('SVG element is required.');
      const rect=node.getBoundingClientRect(),w=Math.max(1,Math.round(rect.width||Number(node.getAttribute?.('width'))||1)),h=Math.max(1,Math.round(rect.height||Number(node.getAttribute?.('height'))||1)),scale=Math.max(.25,Number(options.scale)||2),background=String(options.background||'#fff');
      const xml=svgText(node,{xmlDeclaration:false}),blob=new Blob([xml],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob);
      try{
        const img=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('SVG rasterization failed.'));image.src=url;});
        const canvas=document.createElement('canvas');canvas.width=w*scale;canvas.height=h*scale;const context=canvas.getContext('2d');context.scale(scale,scale);context.fillStyle=background;context.fillRect(0,0,w,h);context.drawImage(img,0,0,w,h);
        const dataUrl=canvas.toDataURL('image/png');return scopedSaveBase64({defaultName,base64:dataUrl.split(',')[1]||'',mimeType:'image/png',filters:[{name:'PNG',extensions:['png']}],source:`plugin:${id}:saveSvgPng`});
      }finally{URL.revokeObjectURL(url);}
    };
    const scope=Object.freeze({
      version:VERSION,owner:id,
      openDataFiles,readDataText,readDataTextPreview,readDataTextChunks,readDataLines,readDataChunks,dataReadPolicy,saveText:scopedSaveText,saveBase64:scopedSaveBase64,saveCsv:scopedSaveCsv,
      clipboard:Object.freeze({writeText:writeClipboardText}),
      svg:Object.freeze({serialize:svgText,save:scopedSaveSvg,savePng:scopedSaveSvgPng}),
      csv:Object.freeze({cell:escCsv,table:tableCsv,parseRows}),
      names:Object.freeze({safe:safeName}),
      capture
    });
    ownerScopes.set(id,scope);return scope;
  }
  function disposeOwner(owner){ownerScopes.delete(String(owner||''));}

  window.DKDSIO=Object.freeze({VERSION,configure,createScope,disposeOwner,saveText,saveBase64,openDataFiles,canOpenDataFolder,openDataFolder,canPickPdfReference,pickPdfReference,releaseSelectedDataFile,readDataText,readDataTextPreview,readDataTextChunks,readDataLines,readDataChunks,dataReadPolicy,clipboard:Object.freeze({writeText:writeClipboardText}),svg:Object.freeze({serialize:svgText,save:saveSvg,savePng:saveSvgPng}),csv:Object.freeze({cell:escCsv,table:tableCsv,parseRows,save:saveCsv}),names:Object.freeze({safe:safeName}),capture});
})();
