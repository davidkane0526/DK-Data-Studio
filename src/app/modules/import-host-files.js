'use strict';
async function openFilesAuto(options={}, {state,setStatus,stageImportMetas,openImportWorkbench,closeImportWorkbench,openProjectPayload}){
    if(state.importDraft.fileDialogOpen)return;
    state.importDraft.fileDialogOpen=true;
    let metas=[];
    try{metas=await window.DKDSIO.openDataFiles();}
    catch(error){
      if(!window.DKDSTauriDataHost)throw error;
      setStatus(error?.message||String(error));return false;
    }finally{state.importDraft.fileDialogOpen=false;}
    if(!metas?.length)return false;
    const data=[];let openedProjects=0,skippedNativeProjects=0;
    for(const meta of metas){
      const name=String(meta?.name||'').toLowerCase();
      let handled=false;
      if(name.endsWith('.json')){
        try{
          const row=await window.DKDSIO.readDataText({path:meta.path,encoding:'auto'});
          const raw=JSON.parse(String(row?.text||''));
          if(window.DKDSProjectFormat?.isProjectLike?.(raw)){
            if(window.DKDSTauriDataHost?.ownsPath(meta.path)){
              // The data lease does not grant native project open/save rights.
              await window.DKDSIO.releaseSelectedDataFile(meta.path).catch(()=>{});
              skippedNativeProjects++;continue;
            }
            const project=window.DKDSProjectFormat.parseProjectText(String(row.text||''));
            openProjectPayload({project,path:meta.path});openedProjects++;handled=true;
          }
        }catch(err){console.debug('[DKDS auto file classify]',meta?.name,err?.message||err);}
      }
      if(!handled)data.push(meta);
    }
    if(data.length){if(!options?.keepWorkbench)openImportWorkbench();await stageImportMetas(data);}
    else if(openedProjects&&options?.keepWorkbench)closeImportWorkbench();
    if(skippedNativeProjects)setStatus('DKDS 工程请使用「打开 DKDS 工程…」。');
    if(openedProjects&&data.length)setStatus(`已自动识别并打开 ${openedProjects} 个工程，其余 ${data.length} 个文件进入数据导入工作台。`);
    return true;
  }
module.exports=Object.freeze({openFilesAuto});
