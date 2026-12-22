(() => {
  'use strict';
  const codec=window.DKDSTauriJsAuthoringCodec,invoke=window.__TAURI__?.core?.invoke;
  if(!codec||typeof invoke!=='function')return;
  const pickId='pluginManagerAuthorJsBtn',exportId='pluginManagerExportJsBtn';
  const by=id=>document.getElementById(id);
  const visible=()=>{const page=by('pluginManagerPage');return !!page&&!page.classList.contains('hidden');};
  const trusted=(event,id)=>event?.isTrusted===true&&event.type==='click'&&event.currentTarget===by(id)&&
    window.navigator.userActivation?.isActive===true&&visible();
  const tokenValid=value=>typeof value==='string'&&/^[0-9a-f]{48}$/.test(value);
  const read=async(file,bound)=>{
    if(!file||file.size<1||file.size>bound)throw Error('源码文件超出 JS 插件草稿限制。');
    const bytes=await file.arrayBuffer();
    if(bytes.byteLength!==file.size||bytes.byteLength>bound)throw Error('读取源码时大小改变。');
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  };
  let state=null,generation=0,pending=false,host=null;
  const status=text=>host?.setStatus?.(String(text).slice(0,320));
  function refresh(){
    const save=by(exportId);
    if(save)save.hidden=!state;
  }
  function choose(event){
    if(pending||!trusted(event,pickId))return;
    state=null;refresh();
    const ticket=++generation,input=document.createElement('input');
    input.type='file';input.multiple=true;input.accept='.json,.js';input.hidden=true;
    const cleanup=()=>input.remove();
    input.addEventListener('cancel',cleanup,{once:true});
    input.addEventListener('change',async change=>{
      const files=Array.from(input.files||[]);cleanup();
      if(!change.isTrusted||ticket!==generation||!visible())return;
      pending=true;
      try{
        const manifestFile=files.find(file=>file.name==='plugin.json'),script=files.find(file=>/^[a-z0-9_-]+[.]js$/.test(file.name));
        if(files.length!==2||!manifestFile||!script)throw Error('请同时选择 plugin.json 和其单个 JavaScript 入口。');
        const manifest=JSON.parse(await read(manifestFile,32*1024));
        if(manifest.entry!==script.name)throw Error('JavaScript 文件名必须与清单 entry 一致。');
        const bytes=await codec.pack({schema:1,manifest,files:{[script.name]:await read(script,256*1024)}});
        if(ticket!==generation||!visible())return;
        let wire='';for(let n=0;n<bytes.length;n+=8192)wire+=String.fromCharCode(...bytes.subarray(n,n+8192));
        const result=await invoke('plugin_js_draft_stage',{archiveBase64:btoa(wire)});
        if(ticket!==generation||!visible()||!tokenValid(result?.token))return;
        state=result.token;refresh();
        status('SDK 源码检查及原生 ZIP 校验通过。可导出后用“安装插件”审阅安装。');
      }catch(err){if(ticket===generation)status(err?.message||err);}
      finally{pending=false;}
    },{once:true});
    status('请选择 plugin.json 和其 JavaScript 入口。校验不会执行源码。');
    document.body.appendChild(input);
    input.click();
  }
  async function save(event){
    if(pending||!state||!trusted(event,exportId))return;
    const token=state;state=null;refresh();pending=true;
    try{
      const result=await invoke('plugin_js_draft_export',{token});
      status(result?.name?'已导出 '+result.name:'已取消导出。可重新选择源码。');
    }catch(err){status(err?.message||err);}
    finally{pending=false;}
  }
  window.DKDSTauriJsAuthoringUI=Object.freeze({configure({host:target}={}){
    host=target;const pick=by(pickId),saveButton=by(exportId);
    if(pick){pick.hidden=false;pick.onclick=choose;}
    if(saveButton)saveButton.onclick=event=>void save(event);
    refresh();
  }});
})();
