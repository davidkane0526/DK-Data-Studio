(async()=>{
  'use strict';
  const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
  try{
    const samples=[];
    for(const stage of ['shell','manage','data-center','workbench']){
      samples.push(await globalThis.__dkdsNativeShellProbe(stage));
      const shot=await invoke('capture_screenshot',{name:'tauri-'+stage+'.png'});
      if(!shot?.path?.endsWith('.png'))throw Error('Missing native capture for '+stage);
      if(stage==='data-center'){const after=await globalThis.__dkdsNativeShellProbe('data-center-after-capture');if(JSON.stringify(after)!==JSON.stringify(samples.at(-1).chartWitness.stable))throw Error('Tauri chart changed during screenshot.');}
    }
    await invoke('top_fixture_report',{passed:true,message:'DKDS_SHELL_PARITY '+JSON.stringify({samples})});
  }catch(error){
    await invoke('top_fixture_report',{passed:false,message:String(error?.stack||error)});
  }
})();
