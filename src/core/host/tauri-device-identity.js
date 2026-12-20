(() => {
  'use strict';
  const win=window,{hostname,protocol,pathname}=win.location;
  const invoke=win.__TAURI__?.core?.invoke;
  if(typeof invoke!=='function'||pathname!=='/src/index.html'||!/Windows/i.test(win.navigator?.userAgent||'')||
     !((hostname==='localhost'&&protocol==='tauri:')||(hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;

  let last='',busy=false;
  function bind(){
    const button=document.getElementById('tauriDeviceIdentityBtn');
    if(!button)return;
    button.classList.remove('hidden');
    button.addEventListener('click',async event=>{
      if(!event.isTrusted||event.currentTarget!==button||busy)return;
      const dialogs=win.DKDSUI?.dialogs;
      if(!dialogs?.prompt||!dialogs?.alert)return;
      busy=true;
      button.disabled=true;
      try{
        const endpoint=await dialogs.prompt({
          title:'识别 Keithley 4200A',message:'只读取仪器身份，不开启输出、不修改参数、不启动测量。',
          input:{type:'text',label:'设备 IPv4 地址（可带端口）',value:last,placeholder:'192.168.1.20:1225'},
          confirmLabel:'识别仪器',cancelLabel:'取消'
        });
        if(endpoint===null)return;
        if(typeof endpoint!=='string'||!endpoint.trim()||endpoint.trim().length>32)
          throw Error('请输入有效的 IPv4 地址（可带端口）。');
        last=endpoint.trim();
        const found=await invoke('device_identify',{request:{endpoint:last}});
        if(!found)return;
        last=found.endpoint;
        await dialogs.alert({tone:'success',title:'已识别设备',message:'身份查询已结束，连接已关闭。',
          meta:[{label:'设备型号',value:found.model},{label:'序列号',value:found.serial},
            {label:'固件版本',value:found.firmware||'未返回'},{label:'设备地址',value:found.endpoint}]});
      }catch(error){
        await dialogs.alert({tone:'error',title:'设备识别失败',message:String(error?.message||error)});
      }finally{busy=false;button.disabled=false;}
    });
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});
  else bind();
})();
