(()=>{
 'use strict';
 // The TCP panel of the communication center, working on the shared session.
 // A session controlled by a workspace can be watched here, but not written to.
 function attach({ctx,dom,te,tcp,tcpOverlay,admission=()=>true}){
  const {createInteractiveTcp}=ctx.modules.require('interactiveTcp');
  let tcpBusy=false,transportOpening=false,lastAccepted=null,sourceScope=null;
  const stagedRequired=ctx.runtime?.hotUpdateConnectivityCandidateRequired===true;
  const candidateHost=stagedRequired?ctx.runtime.hotUpdateConnectivityReceipt:null;
  const candidateReceipt=candidateHost?.readCandidate?.();
  if(stagedRequired&&!candidateReceipt)throw Error('Native connected provider receipt unavailable.');
  const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const sourceMatches=local=>!!sourceScope&&local.leaseId===sourceScope.witness.leaseId&&sameJson(local.providerOwner,sourceScope.request)&&sameJson(local.targetOwner,sourceScope.witness.owner);
  const hotTransport={staged:stagedRequired,privateRequired:candidateHost?.privatePublicationRequired===true,visibilityRequired:candidateHost?.visibilityRequired===true,readOwner:()=>sourceScope?{providerOwner:sourceScope.request,targetOwner:sourceScope.witness.owner}:null,nonce:()=>sourceScope?.witness.leaseId,
   canRelease:local=>sourceMatches(local)&&sourceScope.receipt.canRelease(sourceScope.witness)===true,
   canRetire:local=>sourceMatches(local)&&sourceScope.receipt.canRetire(sourceScope.witness)===true,
   readCandidate:()=>candidateHost?.readCandidate?.(),isPrivatePublicationAuthorized:descriptor=>candidateHost?.isPrivatePublicationAuthorized?.(descriptor)===true,isVisibilityAuthorized:descriptor=>candidateHost?.isVisibilityAuthorized?.(descriptor)===true,isFinalizationAuthorized:descriptor=>candidateHost?.isFinalizationAuthorized?.(descriptor)===true,isPublished:descriptor=>candidateHost?.isPublished?.(descriptor)===true};
  const draft=()=>['dktcpHost','dktcpPort','dktcpMode','dktcpInterface'].map(id=>String(te(id)?.value||'').trim());
  const tcpState=msg=>{const label=te('dktcpState');if(label)label.textContent=String(msg||'').slice(0,160)};
  const refreshTcpPanel=()=>{
    if(!te('dktcpToggle'))return;
    const session=interactive.current(),managed=Boolean(session?.owner);
    te('dktcpToggle').textContent=session?'断开':'连接';
    te('dktcpToggle').disabled=tcpBusy||transportOpening;
    te('dktcpSend').disabled=tcpBusy||!session||managed;
    for(const name of ['dktcpHost','dktcpPort','dktcpMode','dktcpInterface'])
      te(name).disabled=Boolean(session)||transportOpening;
    if(session){
      const prefs=session.settings;
      te('dktcpHost').value=prefs.host;
      te('dktcpPort').value=String(prefs.port);
      te('dktcpMode').value=prefs.networkMode||'auto';
      te('dktcpInterface').value=prefs.interfaceName||'';
    }
  };
  const interactive=createInteractiveTcp(tcp,(event,session)=>{
    transportOpening=event==='opening';
    refreshTcpPanel();
    if(event==='opened')lastAccepted=draft();
    if(event==='opening')tcpState('正在连接…');
    else if(event==='open-failed')tcpState('连接失败');
    else if(event==='closed')tcpState('未连接');
    else if(session?.owner)tcpState('TCP 已连接 · 由设备工作区管理');
    else if(session)tcpState('TCP 已连接 · '+String(session.localAddress||session.interfaceName||session.remoteAddress||''));
    ctx.events.emit('communication:interactive-tcp',{event,session});
  },hotTransport,admission);
  if(stagedRequired){if(!interactive.restoreHotUpdate(candidateReceipt)||!interactive.acknowledgeHotUpdate(candidateReceipt))throw Error('Connected provider local restore unavailable.');refreshTcpPanel();lastAccepted=draft();tcpState('TCP 已连接 · 由设备工作区管理');}
  ctx.capabilities.register('network.tcp.interactive',{kind:'network.transport',title:'Interactive TCP session',remote:false,
    methods:{
      current:()=>interactive.current(),
      open:({settings,owner})=>interactive.open(settings,owner),
      claim:value=>interactive.claim(value),
      release:value=>interactive.release(value),
      exchange:value=>interactive.exchange(value),
      close:({sessionId,owner})=>interactive.close({sessionId,owner})
    }});
  const openTcp=()=>{if(admission()!==true)return false;refreshTcpPanel();tcpOverlay.classList.remove('hidden');};
  const hideTcp=()=>tcpOverlay.classList.add('hidden');
  dom.on(te('dktcpClose'),'click',hideTcp);
  dom.on(tcpOverlay,'click',event=>{if(event.target===tcpOverlay)hideTcp();});
  dom.on(te('dktcpToggle'),'click',async()=>{
    if(tcpBusy||transportOpening)return;
    tcpBusy=true;
    refreshTcpPanel();
    try{
      const session=interactive.current();
      if(session?.owner){
        ctx.events.emit('communication:interactive-tcp',{event:'disconnect-requested',session});
        return;
      }
      if(session){await interactive.close();return;}
      const host=te('dktcpHost').value.trim(),port=Number(te('dktcpPort').value);
      const networkMode=te('dktcpMode').value,interfaceName=te('dktcpInterface').value.trim();
      if(!host||host.length>253||/[\s/\\]/.test(host))throw Error('目标主机地址不合法');
      if(!Number.isInteger(port)||port<1||port>65535)throw Error('端口必须是 1–65535 的整数');
      if(networkMode==='interface'&&!interfaceName)throw Error('指定接口模式需要填写接口名称');
      await interactive.open({host,port,networkMode,interfaceName,connectTimeoutMs:5000});
    }catch(error){
      transportOpening=false;
      tcpState('连接失败：'+String(error?.message||error));
    }finally{tcpBusy=false;refreshTcpPanel();}
  });
  dom.on(te('dktcpSend'),'click',async()=>{
    if(tcpBusy||!interactive.current()||interactive.current()?.owner)return;
    tcpBusy=true;
    refreshTcpPanel();
    try{
      const base64=te('dktcpPayload').value.trim();
      if(!base64||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64))
        throw Error('请提供有效 Base64 原始字节');
      tcpState('正在传输…');
      const result=await interactive.exchange({sessionId:interactive.current().sessionId,
        base64,readTimeoutMs:5000,idleTimeoutMs:120,maxBytes:65536});
      te('dktcpResponse').value=String(result?.base64||'');
      tcpState('收到 '+(Number(result?.bytesRead)||0)+' 字节');
    }catch(error){
      await interactive.close().catch(()=>{});
      tcpState('传输失败：'+String(error?.message||error));
    }finally{tcpBusy=false;refreshTcpPanel();}
  });
  const panelIdle=()=>!tcpBusy&&!transportOpening&&tcpOverlay.classList.contains('hidden')&&['dktcpPayload','dktcpResponse'].every(id=>!String(te(id)?.value||'').trim())&&(!draft()[0]&&!draft()[1]&&!draft()[3]&&(!draft()[2]||draft()[2]==='auto')||!!lastAccepted&&JSON.stringify(draft())===JSON.stringify(lastAccepted));
  const localPreflightIdle=target=>interactive.isLocallyQuiescent(target?.pluginId)&&panelIdle();
  return Object.freeze({openTcp,dispose:()=>interactive.dispose(),hotUpdateIdle:witness=>interactive.isQuiescent(witness?.allowedSession??null)&&panelIdle(),
   hotUpdatePreflightIdle:localPreflightIdle,
   captureHotUpdatePreflight(target){
     if(!localPreflightIdle(target))return null;
     const owner=JSON.parse(JSON.stringify(target)),session=JSON.parse(JSON.stringify(interactive.current()));
     // Local-only witness: no native grant, token or socket pause.
     return {verify:()=>localPreflightIdle(owner)&&sameJson(session,interactive.current())};
   },
   acquireHotUpdate(request,witness,receipt){
     if(sourceScope||!interactive.isQuiescent(witness.allowedSession??null))return {ready:false};
     sourceScope={request:JSON.parse(JSON.stringify(request)),witness:JSON.parse(JSON.stringify(witness)),receipt};
     const lease=interactive.prepareHotUpdate(request);
     if(!lease?.ready){sourceScope=null;return {ready:false};}
     const query={providerOwner:request,leaseId:lease.leaseId};
     let initial;try{initial=interactive.checkpointHotUpdate(query);}catch{}
     const verify=()=>{try{return !!initial&&sameJson(initial,interactive.checkpointHotUpdate(query));}catch{return false;}};
     const release=()=>{if(interactive.releaseHotUpdate(query)!==true)return false;sourceScope=null;return true;};
     const retire=()=>{if(interactive.retireHotUpdate(query)!==true)return false;sourceScope=null;return true;};
     return {ready:true,witness:initial,verify,release,retire};
   },
   verifyCandidate:()=>!!candidateReceipt&&interactive.verifyHotUpdateCandidate(candidateReceipt)===true&&candidateHost.verifyCandidate?.(candidateReceipt)===true,
   prepareCandidatePublication:()=>!!candidateReceipt&&interactive.preparePublication(candidateReceipt)===true,
   prepareCandidateVisibility:()=>!!candidateReceipt&&interactive.prepareVisibilityPublication(candidateReceipt)===true,
   prepareCandidateVisibilityFinalization:()=>!!candidateReceipt&&interactive.prepareVisibilityFinalization(candidateReceipt)===true,
   publishCandidate:()=>!!candidateReceipt&&interactive.publishHotUpdate(candidateReceipt)===true,
   rollbackCandidate:()=>!candidateReceipt||interactive.rollbackHotUpdate(candidateReceipt)===true
  });
 }
 window.DKDSPluginModules.define('builtin.connectivity-center','interactiveTcpPanel',Object.freeze({attach}),{replace:true});
})();
