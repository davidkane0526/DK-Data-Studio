'use strict';
  // Background plugin completion must not depend on Chromium ever becoming
  // idle.  Theme animation, ResizeObserver work and a continuously active
  // renderer can legitimately starve requestIdleCallback for long enough that
  // the main registry remains at its first-paint subset.  Keep the first-paint
  // yield, but pair it with an independent watchdog.  The callback is guarded
  // so only one path can run it.
  const scheduleAfterFirstPaint=fn=>{
    const frame=globalThis.requestAnimationFrame||((cb)=>setTimeout(cb,16));
    const idle=globalThis.requestIdleCallback;
    let started=false;
    const run=()=>{if(started)return;started=true;void Promise.resolve().then(fn);};
    frame(()=>{
      setTimeout(run,0);
      if(typeof idle==='function')idle(run,{timeout:180});
    });
    setTimeout(run,320);
  };
  function loadInlinePluginScript(source,label,packageSource='builtin'){
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.async=false;
      script.dataset.dkdsExternalPlugin=label;
      script.dataset.dkdsPackageSource=packageSource;
      script.textContent=`${String(source||'')}\n//# sourceURL=dkds-plugin://${encodeURIComponent(label)}`;
      let runtimeError=null;
      const onError=event=>{runtimeError=event?.error||new Error(event?.message||`External plugin script failed: ${label}`);};
      window.addEventListener?.('error',onError);
      try{document.head.appendChild(script);}
      catch(err){runtimeError=err;}
      finally{window.removeEventListener?.('error',onError);script.remove?.();}
      if(runtimeError)reject(runtimeError);else resolve(label);
    });
  }

module.exports={scheduleAfterFirstPaint,loadInlinePluginScript};

const metrics={current:'',rows:new Map()};
metrics.add=function(stage,ms,id=this.current){
  if(!id||!Number.isFinite(ms))return;
  const key=String(id)+'|'+stage;
  const row=this.rows.get(key)||{id,stage,calls:0,ms:0};
  row.calls++;row.ms+=ms;this.rows.set(key,row);
};
metrics.snapshot=function(){return [...this.rows.values()].map(row=>({...row,ms:Math.round(row.ms*100)/100}));};
globalThis.__DKDSFactoryProbe=metrics;
