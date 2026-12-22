(() => {
  'use strict';
  const win=window, invoke=win.__TAURI__?.core?.invoke;
  const {hostname,protocol,pathname}=win.location;
  if(typeof invoke!=='function'||pathname!=='/src/index.html'||
    !((hostname==='localhost'&&protocol==='tauri:')||
      (hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;

  const prefix='tauri-data://', grants=new Map();
  const expired=()=>Error('数据文件选择已失效，请重新选择文件。');
  const validToken=token=>typeof token==='string'&&/^[A-Za-z0-9_-]{32}$/.test(token);
  const drop=grant=>invoke('data_release_pick',{request:{grant}});
  const host=Object.freeze({
    ownsPath:path=>typeof path==='string'&&path.startsWith(prefix),
    async pickPdfReference(){
      const row=await invoke('data_pick_pdf_reference');
      if(row===null)return null;
      if(typeof row?.name!=='string'||!/^([^\\/]+)\.pdf$/i.test(row.name)||
        !Number.isSafeInteger(row.size)||row.size<0)throw Error('无效的 PDF 文档引用。');
      return Object.freeze({name:row.name,size:row.size});
    },
    pickDataFolder:()=>invoke('data_pick_folder'),
    folderPage:request=>invoke('data_folder_page',{request}),
    folderReadOpen:request=>invoke('data_folder_read_open',{request}),
    folderReadChunk:request=>invoke('data_read_chunk',{request}),
    folderReadClose:request=>invoke('data_read_close',{request}),
    releaseDataFolder:request=>invoke('data_release_folder',{request}),
    async openDataFiles(){
      const picked=await invoke('data_pick_files');
      if(!Array.isArray(picked)||picked.length>32)throw Error('无效的数据文件选择结果。');
      const valid=picked.filter(row=>validToken(row?.grant));
      // Keep native capability tokens in this adapter only, not UI metadata or saved projects.
      if(valid.length!==picked.length||valid.some(row=>
        !/^[0-9a-f]{64}$/.test(row.sourceKey||'')||typeof row.name!=='string'||!row.name||row.name.length>255||
        !Number.isSafeInteger(row.size)||row.size<0||row.size>512*1024*1024)){
        await Promise.allSettled(valid.map(row=>drop(row.grant)));
        throw Error('无效的数据文件选择结果。');
      }
      return valid.map(row=>{
        const path=prefix+row.sourceKey+'/'+encodeURIComponent(row.name);
        const before=grants.get(path);
        if(before&&before!==row.grant)void drop(before).catch(()=>{});
        grants.delete(path);
        grants.set(path,row.grant);
        // Rust expires its own leases and limits open handles; bound the renderer's lookup too.
        while(grants.size>64){
          const oldest=grants.keys().next().value;
          const token=grants.get(oldest);grants.delete(oldest);
          void drop(token).catch(()=>{});
        }
        return Object.freeze({path,name:row.name,size:row.size});
      });
    },
    async openDataRead({path}={}){
      const grant=grants.get(path);
      if(!grant)throw expired();
      grants.delete(path);grants.set(path,grant);
      return invoke('data_read_open',{request:{grant}});
    },
    async readDataChunk({token,offset,length}={}){
      if(!validToken(token)||!Number.isSafeInteger(offset)||offset<0||
        !Number.isSafeInteger(length)||length<1||length>512*1024)throw Error('无效的数据读取范围。');
      return invoke('data_read_chunk',{request:{token,offset,length}});
    },
    async closeDataRead({token}={}){
      return validToken(token)?invoke('data_read_close',{request:{token}}):false;
    },
    async releaseDataFile(path){
      const grant=grants.get(path);grants.delete(path);
      return grant?drop(grant):false;
    }
  });
  Object.defineProperty(win,'DKDSTauriDataHost',{value:host});
})();
