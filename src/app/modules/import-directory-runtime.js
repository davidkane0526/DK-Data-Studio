'use strict';
// Project-bound selected-file staging and native/Android directory selection.
function create({state,chooseImportProvider,ensureImportTargets,renderImportWorkbench,readImportItemText,setStatus,captureProjectScope,openImportWorkbench,openProjectPayload}){
  async function stageImportMetas(metas=[]){
    metas=(Array.isArray(metas)?metas:[]).filter(meta=>meta?.path);
    if(!metas.length)return false;
    const draft=state.importDraft;
    for(const meta of metas){
      let item=draft.files.find(f=>f.path===meta.path||(meta.directoryLazy&&f.directoryLazy&&f.sourcePath===meta.sourcePath));
      if(item&&meta.directoryLazy){
        const old=item.path;
        if(old!==meta.path){void window.DKDSIO.releaseSelectedDataFile(old).catch(()=>{});
          if(draft.activePath===old)draft.activePath=meta.path;
          if(draft.selectionAnchorPath===old)draft.selectionAnchorPath=meta.path;
        }
        Object.assign(item,meta,{text:'',loadedEncodingRequest:'',loadedFullEncodingRequest:'',inspection:null,error:'',loading:false});
      }
      if(item&&window.DKDSTauriDataHost?.ownsPath(meta.path)){
        // A new native selection may point to a newer revision of the same source.
        Object.assign(item,meta,{text:'',loadedEncodingRequest:'',loadedFullEncodingRequest:'',inspection:null});
      }
      if(!item){
        const provider=chooseImportProvider(meta,ensureImportTargets());
        item={
          ...meta,checked:true,text:'',detectedEncoding:'',loadedEncodingRequest:'',
          importerId:provider?.id||'',settings:provider?.defaultOptions?.()||{},inspection:null,
          mappingTouched:false,loading:false,error:''
        };
        draft.files.push(item);
      }
    }
    if(!draft.activePath)draft.activePath=metas[0].path;
    renderImportWorkbench();
    // Read sequentially to keep the UI responsive for many instrument files.
    for(const meta of metas){
      if(state.importDraft!==draft)return false;
      const item=draft.files.find(f=>f.path===meta.path);
      if(!item?.directoryLazy||item.path===draft.activePath)await readImportItemText(item);
    }
    if(state.importDraft===draft)renderImportWorkbench();
    return true;
  }

  function loadDirectoryPreview(item){
    if(!item?.directoryLazy||item.loading||item.inspection||item.error)return;
    const draft=state.importDraft;
    void readImportItemText(item).then(()=>{if(state.importDraft===draft&&draft.files.includes(item))renderImportWorkbench();});
  }

  async function openDirectoryAuto(){
    if(window.DKDSIO?.canOpenDataFolder?.()){
      const draft=state.importDraft,store=state.artifactStore,scope=captureProjectScope();
      if(draft.fileDialogOpen)return false;
      draft.fileDialogOpen=true;
      try{
        const result=await window.DKDSIO.openDataFolder();
        if(!scope()||state.importDraft!==draft||state.artifactStore!==store){
          for(const file of result.files)void window.DKDSIO.releaseSelectedDataFile(file.path).catch(()=>{});
          return false;
        }
        if(!result.files.length){setStatus('所选文件夹中没有可读取文件。');return false;}
        openImportWorkbench();
        await stageImportMetas(result.files);
        if(result.skipped)setStatus(`已跳过 ${result.skipped} 个不支持的条目；工程请单独打开。`);
        return true;
      }catch(error){setStatus(error?.message||String(error));return false;}
      finally{draft.fileDialogOpen=false;}
    }
    const tree=await window.electronAPI?.openDataDirectory?.();
    if(!tree?.uri)return false;
    const listed=await window.electronAPI.listDataDirectory?.({uri:tree.uri,relativePath:''});
    const files=(Array.isArray(listed?.entries)?listed.entries:Array.isArray(listed)?listed:[]).filter(row=>row&&!row.directory);
    if(!files.length){setStatus('所选文件夹中没有可读取文件。');return false;}
    const data=[];let openedProjects=0;
    for(const row of files){
      const name=String(row.name||'document');
      const meta=await window.electronAPI.registerDataDocument?.({uri:row.uri,name,size:Number(row.size)||0,mimeType:String(row.mimeType||'')});
      if(!meta?.path)continue;
      let handled=false;
      if(name.toLowerCase().endsWith('.json')){
        try{
          const decoded=await window.DKDSIO.readDataText({path:meta.path,encoding:'auto'}),raw=JSON.parse(String(decoded?.text||''));
          if(window.DKDSProjectFormat?.isProjectLike?.(raw)){const project=window.DKDSProjectFormat.parseProjectText(String(decoded.text||''));openProjectPayload({project,path:meta.path});openedProjects++;handled=true;}
        }catch(err){console.debug('[DKDS folder auto classify]',name,err?.message||err);}
      }
      if(!handled)data.push(meta);
    }
    if(data.length){openImportWorkbench();await stageImportMetas(data);}
    if(openedProjects&&data.length)setStatus(`文件夹中自动打开 ${openedProjects} 个工程，其余 ${data.length} 个文件进入数据导入工作台。`);
    return true;
  }

  return Object.freeze({stageImportMetas,loadDirectoryPreview,openDirectoryAuto});
}
  function base64ImportBytes(base64){
    const bin=atob(String(base64||'')),bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    return bytes;
  }

  function decodeImportSeed(seed){
    if(typeof seed?.text==='string')return {text:seed.text.replace(/^\uFEFF/,''),encoding:String(seed.encoding||'utf-8')};
    const bytes=base64ImportBytes(seed?.base64||'');
    if(!bytes.length)return {text:'',encoding:String(seed?.encoding||'utf-8')};
    const requested=String(seed?.encoding||'auto').toLowerCase();
    if(requested&&requested!=='auto'){
      const alias=({utf8:'utf-8',gbk:'gb18030',gb2312:'gb18030',sjis:'shift_jis','shift-jis':'shift_jis',latin1:'windows-1252'})[requested]||requested;
      try{return {text:new TextDecoder(alias,{fatal:false}).decode(bytes).replace(/^\uFEFF/,''),encoding:alias};}catch{}
    }
    if(bytes.length>=3&&bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)return {text:new TextDecoder('utf-8').decode(bytes.subarray(3)),encoding:'utf-8'};
    if(bytes.length>=2&&bytes[0]===0xff&&bytes[1]===0xfe)return {text:new TextDecoder('utf-16le').decode(bytes.subarray(2)),encoding:'utf-16le'};
    try{return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,''),encoding:'utf-8'};}
    catch{try{return {text:new TextDecoder('gb18030',{fatal:false}).decode(bytes).replace(/^\uFEFF/,''),encoding:'gb18030'};}catch{return {text:new TextDecoder('utf-8',{fatal:false}).decode(bytes).replace(/^\uFEFF/,''),encoding:'utf-8'};}}
  }

module.exports=Object.freeze({create,base64ImportBytes,decodeImportSeed});
