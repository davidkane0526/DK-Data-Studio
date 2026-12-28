(() => {
  'use strict';
  const privateMcpMarkup=`<div id="dkaiMcpPrivate" class="dkai-field dkds-field hidden"><label for="dkaiMcpPrivateUrl">跨电脑（Tailscale Serve HTTPS，可选）</label><input id="dkaiMcpPrivateUrl" type="url" maxlength="270" autocomplete="off" placeholder="https://computer.network.ts.net/mcp"></div>`;

  const peerMarkup=`
    <div class="dkai-section-title">配对电脑 · DKTS 连接状态</div>
    <p class="dkds-meta">两台电脑分别导入对方配对卡并核对完整指纹。只查询 DKTS 版本和连接状态，不运行测试。</p>
    <div id="dkaiPeerState" class="dkai-statusline dkds-chip quiet" role="status"></div>
    <div class="dkai-actions dkds-toolbar"><button id="dkaiPeerRefresh" type="button">刷新</button><button id="dkaiPeerInitialize" type="button">生成配对卡</button><button id="dkaiPeerCopy" type="button">复制本机配对卡</button></div>
    <div class="dkai-field dkds-field"><label for="dkaiPeerFingerprint">本机完整指纹</label><input id="dkaiPeerFingerprint" value="" readonly></div>
    <div class="dkai-field dkds-field"><label for="dkaiPeerCard">对方配对卡</label><textarea id="dkaiPeerCard" rows="2" maxlength="4096" placeholder="粘贴对方配对卡"></textarea></div><div class="dkai-actions dkds-toolbar"><button id="dkaiPeerPair" type="button">配对</button></div>
    <div class="dkai-grid"><div class="dkai-field dkds-field full"><label for="dkaiPeerDevice">已配对电脑</label><select id="dkaiPeerDevice"></select></div><div class="dkai-field dkds-field full"><label for="dkaiPeerSelectedFingerprint">对方完整指纹</label><input id="dkaiPeerSelectedFingerprint" value="" readonly></div></div><div class="dkai-actions dkds-toolbar"><button id="dkaiPeerRevoke" type="button">解除配对</button></div>
    <div class="dkai-grid"><div class="dkai-field dkds-field full"><label for="dkaiPeerInterface">本机局域网接口</label><select id="dkaiPeerInterface"></select></div><div class="dkai-field dkds-field"><label for="dkaiPeerTarget">对方 IPv4（查询时填）</label><input id="dkaiPeerTarget" placeholder="192.168.1.10" maxlength="15" autocomplete="off"></div><div class="dkai-field dkds-field"><label for="dkaiPeerPort">端口</label><input id="dkaiPeerPort" type="number" min="1024" max="65535" value="8767"></div></div>
    <div class="dkai-actions dkds-toolbar"><button id="dkaiPeerStart" class="primary" type="button">开放本机状态</button><button id="dkaiPeerStop" type="button">停止开放</button><button id="dkaiPeerQuery" type="button">查询对方状态</button></div>
    <div id="dkaiPeerMcpPanel" class="dkai-section hidden" role="group" aria-label="配对 MCP">
      <div class="dkai-section-title">配对 MCP</div>
      <p id="dkaiPeerMcpHelp" class="dkds-meta">只读 DKTS 版本与连接状态。使用上方所选电脑、接口和对方 IPv4，需独立授权。</p>
      <div class="dkai-grid">
        <div id="dkaiPeerMcpPurposeField" class="dkai-field dkds-field full hidden"><label for="dkaiPeerMcpPurpose">授权用途</label><select id="dkaiPeerMcpPurpose"><option value="status" selected>连接状态（只读）</option><option value="current-test">当前测试（只读）</option></select></div>
        <div class="dkai-field dkds-field"><label for="dkaiPeerMcpPort">MCP 配对端口</label><input id="dkaiPeerMcpPort" type="number" min="1024" max="65535" value="8769"></div>
        <div class="dkai-field dkds-field"><label>本机提供状态</label><small id="dkaiPeerMcpServing" class="dkds-meta" role="status">未开启</small></div>
        <div class="dkai-field dkds-field full"><label for="dkaiPeerMcpAddress">本机 MCP 客户端地址</label><input id="dkaiPeerMcpAddress" value="" placeholder="未连接" readonly><small id="dkaiPeerMcpRemote" class="dkds-meta" role="status"></small></div>
      </div>
      <div class="dkai-line">
        <div class="dkai-actions dkds-toolbar"><button id="dkaiPeerMcpStart" type="button">开放 MCP 状态</button><button id="dkaiPeerMcpStop" type="button">停止开放 MCP</button></div>
        <div class="dkai-actions dkds-toolbar"><button id="dkaiPeerMcpConnect" type="button">连接对方 MCP</button><button id="dkaiPeerMcpDisconnect" type="button">断开 MCP</button><button id="dkaiPeerMcpCopy" type="button" data-dkds-native-copy="clipboard">复制 MCP 配置</button></div>
      </div>
      <small id="dkaiPeerMcpState" class="dkds-meta" role="status"></small>
      <div id="dkaiPeerMcpRecoveryRow" class="dkai-line hidden">
        <div class="dkai-actions dkds-toolbar"><button id="dkaiPeerMcpRecovery" type="button">恢复诊断</button><button id="dkaiPeerMcpRetireUnclaimed" type="button" class="hidden" disabled>结束未领取预约</button><button id="dkaiPeerMcpRecoverArchive" type="button" class="hidden" disabled>核实原档案并结束恢复</button><button id="dkaiPeerMcpCancelArchiveRecovery" type="button" class="hidden" disabled>取消核实</button></div>
        <small id="dkaiPeerMcpRecoveryState" class="dkds-meta dkai-row-grow" role="status"></small>
      </div>
    </div>
  `;
  // Only bounded native local diagnostics. Never display a generic error,
  // path, peer identity, receipt token, or raw/remote measurement value.
  function runRecoveryPresentation(value){
    const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
    const u32=v=>Number.isInteger(v)&&v>=0&&v<=0xffffffff;
    const tri=v=>v===null||typeof v==='boolean';
    const states=new Set(['none','ready','pending','busy','unavailable']);
    const stages={
      'unclaimed-reservation':'有未领取的启动预约',
      'committed-uncertain':'启动提交状态待核对',
      'bound-uncertain':'运行结果待核对',
      'terminal-archive-pending':'终态等待原工程归档',
      'shutdown-blocked':'关断状态待确认'
    };
    const view=(text,canRetire=false,ready=false,canRecoverArchive=false)=>({text,canRetire,ready,canRecoverArchive});
    const unavailable=view('恢复诊断暂不可用');
    const keys=['schema','state','stage','counts','currentProjectMatch','runLinked'];
    const extended=exact(value,[...keys,'archiveRecoveryEligible']);
    if((!extended&&!exact(value,keys))||(extended&&typeof value.archiveRecoveryEligible!=='boolean')||
       value.schema!==1||!states.has(value.state)||!exact(value.counts,['pending','archived'])||
       !u32(value.counts.pending)||!u32(value.counts.archived)||!tri(value.currentProjectMatch)||!tri(value.runLinked))return unavailable;
    if(value.state==='pending'){
      if(typeof value.stage!=='string'||!Object.hasOwn(stages,value.stage)||value.counts.pending!==1||
         (value.runLinked===null&&value.stage!=='shutdown-blocked')||
         (value.stage==='unclaimed-reservation'&&value.runLinked!==false))return unavailable;
      const archiveCandidate=['committed-uncertain','bound-uncertain','terminal-archive-pending'].includes(value.stage)&&
        value.currentProjectMatch===true&&value.runLinked===true;
      if(value.archiveRecoveryEligible===true&&!archiveCandidate)return unavailable;
      const project=value.currentProjectMatch===true?'当前工程匹配':value.currentProjectMatch===false?'当前工程不匹配':'工程尚未核对';
      return view(stages[value.stage]+' · 1 条待处理 · '+project,
        value.stage==='unclaimed-reservation'&&value.currentProjectMatch===true&&value.runLinked===false,false,
        extended&&value.archiveRecoveryEligible===true);
    }
    if(value.archiveRecoveryEligible===true||value.stage!==null||value.currentProjectMatch!==null||value.runLinked!==null||value.counts.pending!==0||
       (value.state!=='ready'&&value.counts.archived!==0))return unavailable;
    if(value.state==='none')return view('无未完成的恢复记录');
    if(value.state==='ready')return view('无待恢复流程 · 可重新申请授权',false,true);
    if(value.state==='busy')return view('本机流程正在处理');
    return unavailable;
  }
  function mountPeer({$,dom,setText,connectivity,runHot,copyText}){
    const invoke=connectivity.mcp.pairedPeer;
    if(!connectivity.mcp.nativeCredentials||typeof invoke!=='function')return async()=>{};
    const get=id=>$('#dkaiPeer'+id);
    let panel=null,state={},mcpState={},pending=false,unsupported=false,mcpUnsupported=false,mcpPoll=null,mcpEpoch=0,mcpPurposeKey=null;
    let recoveryShown=false,recoveryEpoch=0,recoveryCanRetire=false,recoveryCanRecoverArchive=false,archiveJob=null,recoveryScope=null;
    function watchScopedMcp(){
      if(mcpPoll!==null||!panel?.isConnected||!(mcpState.serving||mcpState.client))return;
      mcpPoll=setTimeout(async()=>{
        mcpPoll=null;
        const overlay=panel.closest?.('.dksvc-overlay');
        if(!panel.isConnected||!overlay||overlay.classList.contains('hidden'))return;
        if(!pending){await refreshScopedMcp(true);mcpPaint();}
        watchScopedMcp();
      },1500);
    }
    const selected=(id,rows)=>get(id).value===''?null:rows?.[Number(get(id).value)];
    function mcpPort(){
      const n=Number(get('McpPort').value);
      return Number.isInteger(n)&&n>=1024&&n<=65535&&![8766,8767,8768].includes(n)?n:null;
    }
    function clientAddress(){
      const v=mcpState.client?.address;
      const m=typeof v==='string'&&/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/mcp$/.exec(v);return m&&Number(m[1])<=65535?v:'';
    }
    function selectedPurpose(){
      const value=get('McpPurpose').value;
      if(value==='selected-routine'&&mcpState.runControlSupported===true)return value;
      return mcpState.contextSupported===true&&value==='current-test'?'current-test':'status';
    }
    function recoveryAvailable(){
      return state.supported===true&&mcpState.supported===true&&mcpState.runControlSupported===true&&mcpState.runControlProduct===true&&
        mcpState.runControlRecoverySupported===true&&selectedPurpose()==='selected-routine';
    }
    // Exact renderer project/tab activation witness. Remounting the same tab
    // also invalidates an older diagnosis (the closure captures its generation).
    function captureRecoveryScope(){
      try{const scope=connectivity.agent?.captureProjectScope?.();return typeof scope==='function'?scope:null;}
      catch{return null;}
    }
    function scopeCurrent(){
      try{return typeof recoveryScope==='function'&&recoveryScope()===true;}catch{return false;}
    }
    function recoveryAuthorityUnchanged(next){
      const keys=['supported','providerAvailable','runControlSupported','runControlProduct','runControlProviderAvailable',
        'runControlRecoverySupported','runControlRetireUnclaimedSupported','runControlVerifiedArchiveRecoverySupported'];
      const before=mcpState.client,after=next.client;
      const sameClient=(!before&&!after)||(!!before&&!!after&&['peer','purpose','target','address'].every(key=>before[key]===after[key]));
      return state.supported===true&&scopeCurrent()&&!mcpState.serving&&!next.serving&&sameClient&&
        keys.every(key=>mcpState[key]===next[key]);
    }
    function retireAvailable(){
      return scopeCurrent()&&recoveryAvailable()&&mcpState.runControlRetireUnclaimedSupported===true&&recoveryCanRetire&&!mcpState.serving;
    }
    function archiveRecoverySupported(){
      return scopeCurrent()&&recoveryAvailable()&&mcpState.runControlVerifiedArchiveRecoverySupported===true&&!mcpState.serving;
    }
    function archiveRecoveryAvailable(){
      return archiveRecoverySupported()&&recoveryCanRecoverArchive;
    }
    function archiveJobCurrent(job){
      return archiveJob===job&&job.epoch===recoveryEpoch&&archiveRecoverySupported()&&panel?.isConnected!==false;
    }
    function clearRecovery(){
      recoveryEpoch++;recoveryCanRetire=false;recoveryCanRecoverArchive=false;recoveryScope=null;
      if(recoveryShown)setText('#dkaiPeerMcpRecoveryState','');
    }
    function presentRecovery(result,epoch){
      if(epoch!==recoveryEpoch||!recoveryAvailable()||(recoveryScope&&!scopeCurrent())||panel?.isConnected===false)return;
      const view=runRecoveryPresentation(result);
      recoveryCanRetire=view.canRetire;recoveryCanRecoverArchive=view.canRecoverArchive;
      setText('#dkaiPeerMcpRecoveryState',view.text);
    }
    function paintRecovery(){
      if(recoveryScope&&!scopeCurrent())clearRecovery();
      const show=recoveryAvailable();
      get('McpRecoveryRow').classList.toggle('hidden',!show);
      get('McpRecovery').disabled=pending||!show;
      if(recoveryShown&&!show)clearRecovery();
      recoveryShown=show;
      const retire=get('McpRetireUnclaimed'),eligible=retireAvailable();
      retire.classList.toggle('hidden',!eligible);
      retire.disabled=pending||!eligible;
      const recover=get('McpRecoverArchive'),canRecover=archiveRecoveryAvailable();
      recover.classList.toggle('hidden',!canRecover);
      recover.disabled=pending||!canRecover;
      const cancel=get('McpCancelArchiveRecovery'),canCancel=!!archiveJob&&archiveJob.verifying&&archiveJobCurrent(archiveJob);
      cancel.classList.toggle('hidden',!canCancel);
      cancel.disabled=!canCancel||archiveJob.cancelRequested;
    }
    function activePurpose(session){
      if(session?.purpose==='selected-routine')return mcpState.runControlSupported===true?'selected-routine':null;
      return session?.purpose==='current-test'?'current-test':session?.purpose==='status'||session?.purpose===undefined?'status':null;
    }
    function purposeLabel(session){
      const purpose=activePurpose(session);
      return purpose==='selected-routine'?(mcpState.runControlProduct===true?'选定流程':'选定流程（合成验收）'):purpose==='current-test'?'当前测试':purpose==='status'?'连接状态':'未知用途';
    }
    function mcpPaint(){
      const ready=mcpState.supported===true;
      get('McpPanel').classList.toggle('hidden',!ready);
      const context=ready&&mcpState.contextSupported===true;
      const runControl=ready&&mcpState.runControlSupported===true;
      const scope=get('McpPurpose'),available=context||runControl;
      const key=String(context)+':'+String(runControl)+':'+String(mcpState.runControlProduct===true);
      if(mcpPurposeKey!==key){
        const previous=scope.value;
        const choices=[['status','连接状态（只读）']];
        if(context)choices.push(['current-test','当前测试（只读）']);
        if(runControl)choices.push(['selected-routine',mcpState.runControlProduct===true?'选定流程控制':'选定流程控制（合成验收）']);
        scope.replaceChildren(...choices.map(([value,label])=>{const option=scope.ownerDocument.createElement('option');option.value=value;option.textContent=label;return option;}));
        scope.value=choices.some(([value])=>value===previous)?previous:'status';
        mcpPurposeKey=key;
      }
      get('McpPurposeField').classList.toggle('hidden',!available);
      scope.disabled=pending||!available;
      if(!available||(scope.value==='selected-routine'&&!runControl)||(scope.value==='current-test'&&!context))scope.value='status';
      const currentTest=selectedPurpose()==='current-test',selectedRoutine=selectedPurpose()==='selected-routine';
      get('McpPort').disabled=pending||!ready;
      const peer=selected('Device',state.peers),iface=selected('Interface',state.interfaces),valid=!!peer&&!!iface&&mcpPort()!==null;
      const actions={Start:ready&&valid&&mcpState.providerAvailable===true&&(!selectedRoutine||mcpState.runControlProduct!==true||mcpState.runControlProviderAvailable===true)&&!mcpState.serving,
        Stop:ready&&!!mcpState.serving,Connect:ready&&valid&&get('Target').value.trim()!==''&&!mcpState.client,
        Disconnect:ready&&!!mcpState.client,Copy:ready&&!!clientAddress()&&!!activePurpose(mcpState.client)};
      Object.entries(actions).forEach(([id,value])=>{get('Mcp'+id).disabled=pending||!value;});
      paintRecovery();
      get('McpAddress').value=ready?clientAddress():'';
      if(ready){
        const short=id=>typeof id==='string'&&id.length>24?id.slice(0,17)+'…':id||'—';
        setText('#dkaiPeerMcpStart',selectedRoutine?'开放选定流程 MCP':currentTest?'开放当前测试 MCP':'开放 MCP 状态');
        setText('#dkaiPeerMcpConnect',selectedRoutine?'连接选定流程 MCP':currentTest?'连接当前测试 MCP':'连接对方 MCP');
        setText('#dkaiPeerMcpHelp',selectedRoutine?(mcpState.runControlProduct===true?'开放当前已保存且已授权的 DC 流程；仅可启动、查询、停止自己的运行。切换工程或修改流程后授权失效。':'仅合成验收：控制已授权的选定流程，不连接或操作真实仪器。'):currentTest?'只读当前测试类型、运行状态与计数，不含名称或原始测量值。切换工程标签页后需重新授权。':'只读 DKTS 版本与连接状态。使用上方所选电脑、接口和对方 IPv4，需独立授权。');
        setText('#dkaiPeerMcpServing',mcpState.serving?'已开放 · '+purposeLabel(mcpState.serving)+' · '+mcpState.serving.address+' · '+short(mcpState.serving.peer):'未开启');
        setText('#dkaiPeerMcpRemote',mcpState.client?'对方：'+purposeLabel(mcpState.client)+' · '+mcpState.client.target+' · '+short(mcpState.client.peer):'');
      }
    }
    async function refreshScopedMcp(passive=false){
      if(mcpUnsupported)return;
      if(!passive)clearRecovery();
      const epoch=++mcpEpoch;
      try{
        const result=await invoke({action:'mcp_status'});
        if(epoch!==mcpEpoch)return;
        if(result?.supported===false)mcpUnsupported=true;
        const next=result?.supported===true?result:{};
        // The ordinary ten-second connectivity poll must not erase a still
        // current local diagnostic. Capability, mount or listener changes do.
        if(!passive||!recoveryAuthorityUnchanged(next))clearRecovery();
        mcpState=next;
      }catch{if(epoch===mcpEpoch){clearRecovery();mcpState={};}}
      watchScopedMcp();
    }
    function options(el,rows,label){
      el.replaceChildren(...[label,...rows].map((text,index)=>{
        const option=el.ownerDocument.createElement('option');
        option.value=index?String(index-1):'';option.textContent=text;return option;
      }));
      el.value=rows.length===1?'0':'';
    }
    function paint(){
      const peer=get('Device').value!=='',iface=get('Interface').value!=='';
      get('SelectedFingerprint').value=peer?(state.peers?.[Number(get('Device').value)]?.fingerprint||''):'';
      const ready=state.supported===true;
      const enabled={Refresh:true,Initialize:ready&&!state.initialized,Copy:!!state.ownCard,
        Pair:!!state.initialized,Revoke:peer,Start:peer&&iface&&state.providerAvailable,
        Stop:!!state.running,Query:peer&&iface};
      ['Device','Interface','Card','Target','Port'].forEach(id=>{get(id).disabled=pending;});
      Object.entries(enabled).forEach(([id,value])=>{get(id).disabled=pending||!value;});
      mcpPaint();
    }
    function update(next){
      state=next||{};
      panel.classList.toggle('hidden',state.supported!==true);
      options(get('Device'),(state.peers||[]).map(row=>row.id),'选择已配对电脑');
      options(get('Interface'),(state.interfaces||[]).map(row=>row.name+' · '+row.address),'选择本机接口');
      get('Fingerprint').value=state.ownFingerprint||'';
      setText('#dkaiPeerState',state.running?'正在开放：'+state.address+' · 已配对电脑 '+state.activePeer:state.providerAvailable?'尚未开放本机状态':'本机 DKTS 状态暂不可用；仍可查询已配对电脑。');
    }
    async function runScopedMcp(action){
      if(pending||mcpState.supported!==true)return;
      const controls={mcp_start:'Start',mcp_stop:'Stop',mcp_connect:'Connect',mcp_disconnect:'Disconnect',mcp_copy:'Copy'};
      if(!controls[action])return;
      // Never downgrade an unsupported selected-routine draft into another action.
      if((action==='mcp_start'||action==='mcp_connect')&&get('McpPurpose').value==='selected-routine'&&mcpState.runControlSupported!==true){mcpPaint();return;}
      mcpPaint();if(get('Mcp'+controls[action]).disabled)return;
      clearRecovery();pending=true;mcpEpoch++;paint();
      try{
        await runHot(async()=>{
          const request={action};
          if(action==='mcp_start'||action==='mcp_connect'){
            const peer=selected('Device',state.peers),iface=selected('Interface',state.interfaces),port=mcpPort();
            if(!peer||!iface||port===null)throw Error();
            Object.assign(request,{peer:peer.id,fingerprint:peer.fingerprint,revision:state.revision,index:iface.index,address:iface.address,port});
            const purpose=selectedPurpose();if(purpose!=='status')request.purpose=purpose;
            if(action==='mcp_connect'){request.target=get('Target').value.trim();if(!request.target)throw Error();}
          }
          const result=await invoke(request);
          if(action==='mcp_copy'){
            if(!result||result.url!==clientAddress()||!clientAddress()||typeof result.token!=='string'||!result.token||/[\r\n]/.test(result.token))throw Error();
            const purpose=activePurpose(mcpState.client);
            if(!purpose)throw Error();
            const name=purpose==='selected-routine'?'dkts-paired-selected-routine':purpose==='current-test'?'dkts-paired-current-test':'dkts-paired-status';
            await copyText(JSON.stringify({mcpServers:{[name]:{url:result.url,headers:{'x-dkds-token':result.token}}}},null,2));
            setText('#dkaiPeerMcpState','已复制 MCP 配置');
          }else{
            await refreshScopedMcp();
            setText('#dkaiPeerMcpState','');
          }
        });
      }catch{
        await refreshScopedMcp();
        setText('#dkaiPeerMcpState','操作未完成，请确认配对、用途授权及网络设置。'+(action==='mcp_start'&&recoveryAvailable()?' 可查看恢复诊断。':''));
      }finally{pending=false;paint();}
    }
    async function runRecovery(){
      if(pending||!recoveryAvailable())return;
      clearRecovery();recoveryScope=captureRecoveryScope();const epoch=recoveryEpoch;
      pending=true;paint();setText('#dkaiPeerMcpRecoveryState','正在诊断…');
      try{
        // Exact read-only local command. No pairing scan, generic MCP status
        // refresh, listener/start retry, settings write or token exposure.
        const result=await runHot(()=>invoke({action:'mcp_run_recovery'}));
        presentRecovery(result,epoch);
      }catch{if(epoch===recoveryEpoch&&recoveryAvailable())setText('#dkaiPeerMcpRecoveryState','恢复诊断暂不可用');}
      finally{pending=false;paint();}
    }
    async function retireUnclaimed(event){
      // The displayed diagnosis is advisory; the native owner independently
      // verifies the exact current reservation and obtains one-time consent.
      if(event?.isTrusted!==true||pending||!retireAvailable()||panel?.isConnected===false)return;
      const scope=recoveryScope;clearRecovery();recoveryScope=scope;const epoch=recoveryEpoch;
      pending=true;paint();setText('#dkaiPeerMcpRecoveryState','正在处理…');
      let retired=false;
      try{
        const result=await runHot(()=>invoke({action:'mcp_run_retire_unclaimed'}));
        if(epoch!==recoveryEpoch||!recoveryAvailable()||!scopeCurrent()||panel?.isConnected===false)return;
        if(!runRecoveryPresentation(result).ready)throw Error();
        retired=true;
        // Only a fresh local diagnosis can describe the post-retirement state.
        const refreshed=await runHot(()=>invoke({action:'mcp_run_recovery'}));
        presentRecovery(refreshed,epoch);
      }catch{
        if(epoch===recoveryEpoch&&recoveryAvailable())setText('#dkaiPeerMcpRecoveryState',retired?'预约已结束，诊断暂不可用':'未结束预约，请重新诊断');
      }finally{pending=false;paint();}
    }
    async function recoverArchive(event){
      if(event?.isTrusted!==true||pending||!archiveRecoveryAvailable()||panel?.isConnected===false)return;
      const scope=recoveryScope;clearRecovery();recoveryScope=scope;
      const job=archiveJob={epoch:recoveryEpoch,verifying:true,cancelRequested:false,cancelTask:null,cancelled:false};
      pending=true;paint();setText('#dkaiPeerMcpRecoveryState','正在核实原档案…');
      let recovered=false;
      try{
        let result;
        try{result=await runHot(()=>invoke({action:'mcp_run_recover_archive'}));}
        finally{
          // Native verification is authoritative. Even when the cancellation
          // request is acknowledged, keep the settings locked until both IPCs settle.
          job.verifying=false;paint();
          if(job.cancelTask)await job.cancelTask;
        }
        if(!archiveJobCurrent(job))return;
        if(!runRecoveryPresentation(result).ready)throw Error();
        recovered=true;
        const refreshed=await runHot(()=>invoke({action:'mcp_run_recovery'}));
        presentRecovery(refreshed,job.epoch);
      }catch{
        if(archiveJobCurrent(job))
          setText('#dkaiPeerMcpRecoveryState',recovered?'恢复已结束，诊断暂不可用':job.cancelled?'已取消核实，请重新诊断':'未结束恢复，请重新诊断');
      }finally{archiveJob=null;pending=false;paint();}
    }
    async function cancelArchiveRecovery(event){
      const job=archiveJob;
      if(event?.isTrusted!==true||!job||!job.verifying||job.cancelRequested||!archiveJobCurrent(job))return;
      job.cancelRequested=true;paint();
      setText('#dkaiPeerMcpRecoveryState','正在取消核实…');
      // Deliberately do not queue behind the outstanding verification runHot.
      // The native guarded service still enforces its own local owner/admission.
      job.cancelTask=(async()=>{
        try{
          const result=await invoke({action:'mcp_run_cancel_archive_recovery'});
          job.cancelled=!!result&&typeof result==='object'&&!Array.isArray(result)&&
            Object.keys(result).length===1&&Object.hasOwn(result,'cancelled')&&result.cancelled===true;
        }catch{/* Refusal cannot reverse a completed archival decision. */}
        if(archiveJobCurrent(job)&&job.verifying&&!job.cancelled)
          setText('#dkaiPeerMcpRecoveryState','无法取消，正在等待核实结果…');
      })();
      await job.cancelTask;
    }
    async function run(action,passive=false){
      if(pending)return;
      if(!passive)clearRecovery();pending=true;paint();
      try{
        await runHot(async()=>{
          const selected=(id,rows)=>get(id).value===''?null:rows?.[Number(get(id).value)];
          const peer=selected('Device',state.peers),iface=selected('Interface',state.interfaces);
          const request={action};
          if(action==='pair'){request.card=get('Card').value.trim();if(!request.card)throw Error();}
          if(['start','query','revoke'].includes(action)){
            if(!peer)throw Error();
            Object.assign(request,{peer:peer.id,fingerprint:peer.fingerprint,revision:state.revision});
          }
          if(action==='start'||action==='query'){
            const port=Number(get('Port').value);
            if(!iface||!Number.isInteger(port)||port<1024||port>65535||port===8766)throw Error();
            Object.assign(request,{index:iface.index,address:iface.address,port});
            if(action==='query'){request.target=get('Target').value.trim();if(!request.target)throw Error();}
          }
          if(action==='copy'){if(state.ownCard)await copyText(state.ownCard);return;}
          const next=await invoke(request);
          if(action==='query'){
            if(!Array.isArray(next?.version)||next.version.length!==3||!next.version.every(Number.isInteger)||typeof next.connected!=='boolean')throw Error();
            setText('#dkaiPeerState','对方 DKTS '+next.version.join('.')+' · '+(next.connected?'已连接':'未连接'));
          }else{
            update(next);
            await refreshScopedMcp(passive);
          }
        });
      }catch{
        clearRecovery();panel.classList.remove('hidden');
        setText('#dkaiPeerState','操作未完成。请确认本机 MCP 已启动、配对未被撤销，且两台电脑的局域网接口和端口正确。');
      }finally{pending=false;paint();}
    }
    function bind(){
      Object.entries({Refresh:'status',Initialize:'initialize',Copy:'copy',Pair:'pair',Revoke:'revoke',Start:'start',Stop:'stop',Query:'query'}).forEach(([id,action])=>dom.on(get(id),'click',()=>void run(action)));
      ['Device','Interface'].forEach(id=>dom.on(get(id),'change',paint));
      ['Target','McpPort'].forEach(id=>dom.on(get(id),'input',paint));
      dom.on(get('McpPurpose'),'change',()=>{clearRecovery();paint();});
      if(typeof window!=='undefined')dom.on(window,'dkds:project-changed',()=>{if(recoveryScope&&!scopeCurrent()){clearRecovery();paint();}});
      dom.on(get('McpRecovery'),'click',()=>void runRecovery());
      dom.on(get('McpRetireUnclaimed'),'click',event=>void retireUnclaimed(event));
      dom.on(get('McpRecoverArchive'),'click',event=>void recoverArchive(event));
      dom.on(get('McpCancelArchiveRecovery'),'click',event=>void cancelArchiveRecovery(event));
      Object.entries({Start:'mcp_start',Stop:'mcp_stop',Connect:'mcp_connect',Disconnect:'mcp_disconnect',Copy:'mcp_copy'}).forEach(([id,action])=>dom.on(get('Mcp'+id),'click',()=>void runScopedMcp(action)));
    }
    return async()=>{
      if(unsupported||pending)return;
      if(panel)return run('status',true);
      pending=true;
      try{
        await runHot(async()=>{
          const next=await invoke({action:'status'});
          if(next?.supported===false){unsupported=true;return;}
          if(next?.supported!==true)return;
          const slot=$('#dkaiPairedStatusSlot');if(!slot)return;
          panel=dom.create('section',{className:'dkai-section hidden',html:peerMarkup});
          panel.id='dkaiPeerPanel';panel.setAttribute('aria-label','配对电脑');dom.append(slot,panel);
          bind();update(next);await refreshScopedMcp();
        });
      }catch{/* Native owner is not ready; next settings refresh can retry. */}
      finally{pending=false;if(panel)paint();}
    };
  }
  function mcpPresentation(state={}){
    const url=state.remoteUrl||state.url||state.lanUrl||state.localUrl||'';
    const degraded=!!state.running&&state.mailboxAvailable===false;
    const copyUrl=state.running&&!degraded?url:'';
    const line=degraded?'MCP 转发不可用 · 点击启动 MCP 重连':state.running?`运行中${url?` · ${url}`:''}`:`未启动${state.error?` · ${state.error}`:''}`;
    const title=degraded?[line,state.error].filter(Boolean).join(' · '):state.running?`${url||'MCP Server'} · Header: ${state.tokenHeader||'x-dkds-token'}`:line;
    return {line,title,degraded,copyUrl};
  }
  function mount({$,dom,setText,setBusy,connectivity,presetById,fillPreset,targetChanged,refreshMcp,refreshAiStatus,resetHealth,copyText,runHot}){
    if(connectivity.mcp.privateServe)$('#dkaiMcpPrivate').classList.remove('hidden');
    const refreshPrivateMcp=state=>{const field=$('#dkaiMcpPrivateUrl');if(field){field.disabled=!!state.running;if(state.running)field.value=state.remoteUrl||'';}void refreshPeer();};
    const refreshPeer=mountPeer({$,dom,setText,connectivity,runHot,copyText});
    const nativeCredentials=!!connectivity.agent.nativeCredentials;
    async function refreshNativeCredential(){
      if(!nativeCredentials)return;
      const field=$('#dkaiKey'),preset=$('#dkaiPreset').value,endpoint=$('#dkaiEndpoint').value;
      const saved=await connectivity.agent.hasSecret(preset,endpoint);
      if(preset!==$('#dkaiPreset').value||endpoint!==$('#dkaiEndpoint').value)return;
      field.placeholder=saved?'已保存，留空不改':'保存在系统安全存储';
      $('#dkaiClearKey').classList.toggle('hidden',!saved);
    }
    async function loadAiSettings(){
      const settings=connectivity.agent.loadSettings(),mcpSettings=connectivity.mcp.loadSettings?.()||{};$('#dkaiPreset').value=settings.presetId||'openai';$('#dkaiEndpoint').value=settings.endpoint||'';$('#dkaiModel').value=settings.model||'';$('#dkaiAccess').value=settings.accessMode||'full';$('#dkaiKey').value=nativeCredentials?'':await connectivity.agent.getSecret(settings.presetId||'default')||'';$('#dkaiMcpToken').value=connectivity.mcp.nativeCredentials?'':mcpSettings.token||'';setText('#dkaiChatModel',settings.model||settings.presetId||'');await refreshNativeCredential();await refreshMcp();
    }
    async function saveAiSettings(){
      const previous=connectivity.agent.loadSettings(),preset=presetById($('#dkaiPreset').value),field=$('#dkaiKey'),endpoint=$('#dkaiEndpoint').value.trim();
      if(nativeCredentials&&field.value.trim()){
        await connectivity.agent.setSecret(preset.id,field.value,endpoint);
        field.value='';
      }
      const settings=connectivity.agent.saveSettings({presetId:preset.id,provider:preset.provider,endpoint,model:$('#dkaiModel').value.trim(),accessMode:$('#dkaiAccess').value});
      if(['presetId','model','endpoint','provider'].some(key=>previous[key]!==settings[key]))targetChanged();
      if(!nativeCredentials)await connectivity.agent.setSecret(settings.presetId,field.value);
      await refreshNativeCredential();
      setText('#dkaiChatModel',settings.model);resetHealth();await refreshAiStatus();return settings;
    }
    dom.on($('#dkaiPreset'),'change',()=>{
      fillPreset($('#dkaiPreset').value);
      if(nativeCredentials){$('#dkaiKey').value='';void refreshNativeCredential().catch(()=>{});}
    });
    if(nativeCredentials){
      dom.on($('#dkaiEndpoint'),'change',()=>{void refreshNativeCredential().catch(()=>{});});
      dom.on($('#dkaiClearKey'),'click',()=>setBusy('#dkaiClearKey',async()=>{
        await connectivity.agent.setSecret($('#dkaiPreset').value,'',$('#dkaiEndpoint').value);
        $('#dkaiKey').value='';targetChanged();
        await refreshNativeCredential();await refreshAiStatus();setText('#dkaiAgentState','已清除 API Key');
      }).catch(err=>setText('#dkaiAgentState',err.message)));
    }
    return Object.freeze({refreshPrivateMcp,load:loadAiSettings,save:saveAiSettings});
  }
  window.DKDSPluginModules.define('builtin.connectivity-center','agentSettings',Object.freeze({mount,privateMcpMarkup,peerMarkup,mcpPresentation}),{replace:true});
})();
