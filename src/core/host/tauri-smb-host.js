(() => {
  'use strict';
  const win=window, invoke=win.__TAURI__?.core?.invoke, {hostname,protocol,pathname}=win.location;
  if(typeof invoke!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||pathname!=='/src/index.html'||
    !((hostname==='localhost'&&protocol==='tauri:')||
      (hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;
  let selected=null;
  const checked=connection=>{
    if(!selected||connection.server.toLowerCase()!==selected.server.toLowerCase()||
      connection.share.toLowerCase()!==selected.share.toLowerCase())throw Error('请先使用 Windows 选取共享目录。');
  };
  const host=Object.freeze({
    async smbPickFolder(){
      const row=await invoke('smb_pick_folder');
      if(row){
        if(![row.server,row.share,row.folder].every(field=>typeof field==='string')||!row.server||!row.share)
          throw Error('Windows 返回了无效的 SMB 位置。');
        selected=Object.freeze({server:row.server,share:row.share,folder:row.folder});
        return selected;
      }
      return null;
    },
    // No probing: only previously picked Windows location, never arbitrary network targets.
    smbDiscover:async()=>selected?[{name:selected.server,address:selected.server}]:[],
    smbListShares:async connection=>selected&&connection.server.toLowerCase()===selected.server.toLowerCase()?[selected.share]:[],
    async smbList({connection,path}){checked(connection);return invoke('smb_list_folder',{path});},
    async smbRead({connection,paths}){checked(connection);return invoke('smb_read_files',{paths});}
  });
  Object.defineProperty(win,'DKDSTauriSmbHost',{value:host});
})();
