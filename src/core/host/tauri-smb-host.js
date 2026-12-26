(() => {
  'use strict';
  const win=window, invoke=win.__TAURI__?.core?.invoke, {hostname,protocol,pathname}=win.location;
  if(typeof invoke!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||pathname!=='/src/index.html'||
    !((hostname==='localhost'&&protocol==='tauri:')||
      (hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;
  let selected=null;
  // Strict preflight only: no fetch, network discovery or grant by typing.
  // Native validates the same hint before opening the OS folder chooser.
  function checkedHint(value){
    if(value==null)return null;
    if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['server','share','folder'].includes(k)))throw Error('无效的 SMB 地址。');
    const {server,share,folder=''}=value,labels=typeof server==='string'?server.split('.'):[];
    const ipv4=typeof server==='string'&&server.includes('.')&&/^[0-9.]+$/.test(server);
    if(!labels.length||server.length>253||labels.some(l=>!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(l))||
       (ipv4&&(labels.length!==4||labels.some(l=>! /^(?:0|[1-9]\d{0,2})$/.test(l)||Number(l)>255))))throw Error('请输入有效的 SMB 服务器名称或 IPv4 地址。');
    const encoder=new TextEncoder();
    const ordinary=part=>{
      if(typeof part!=='string'||!part||part==='.'||part==='..'||part.trim()!==part||part.endsWith('.')||encoder.encode(part).length>255||/[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]/u.test(part))return false;
      const key=part.split('.')[0].trimEnd().toUpperCase();
      return !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|IPC\$|PIPE|MAILSLOT|(?:COM|LPT)[1-9¹²³])$/u.test(key);
    };
    // An explicit server-only hint opens the OS network namespace. It never
    // authorizes a read from that server or permits a folder without a share.
    if(share===''&&folder==='')return {server,share,folder};
    if(!ordinary(share)||typeof folder!=='string'||encoder.encode(folder).length>2048||(folder&&(folder.split('/').length>64||folder.split('/').some(part=>!ordinary(part)))))throw Error('SMB 共享或目录名称无效。');
    return {server,share,folder};
  }
  const checked=connection=>{
    if(!selected||typeof connection?.server!=='string'||typeof connection?.share!=='string'||connection.server.toLowerCase()!==selected.server.toLowerCase()||
      connection.share.toLowerCase()!==selected.share.toLowerCase())throw Error('请先使用 Windows 选取共享目录。');
  };
  const host=Object.freeze({
    async smbPickFolder(hint=null){
      const suggestion=checkedHint(hint);
      const row=await (suggestion?invoke('smb_pick_folder',{hint:suggestion}):invoke('smb_pick_folder'));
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
