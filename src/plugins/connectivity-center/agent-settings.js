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
  `;
  function mountPeer({$,dom,setText,connectivity,runHot,copyText}){
    const invoke=connectivity.mcp.pairedPeer;
    if(!connectivity.mcp.nativeCredentials||typeof invoke!=='function')return async()=>{};
    const get=id=>$('#dkaiPeer'+id);
    let panel=null,state={},pending=false,unsupported=false;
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
    }
    function update(next){
      state=next||{};
      panel.classList.toggle('hidden',state.supported!==true);
      options(get('Device'),(state.peers||[]).map(row=>row.id),'选择已配对电脑');
      options(get('Interface'),(state.interfaces||[]).map(row=>row.name+' · '+row.address),'选择本机接口');
      get('Fingerprint').value=state.ownFingerprint||'';
      setText('#dkaiPeerState',state.running?'正在开放：'+state.address+' · 已配对电脑 '+state.activePeer:state.providerAvailable?'尚未开放本机状态':'本机 DKTS 状态暂不可用；仍可查询已配对电脑。');
    }
    async function run(action){
      if(pending)return;
      pending=true;paint();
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
          }
        });
      }catch{
        panel.classList.remove('hidden');
        setText('#dkaiPeerState','操作未完成。请确认本机 MCP 已启动、配对未被撤销，且两台电脑的局域网接口和端口正确。');
      }finally{pending=false;paint();}
    }
    function bind(){
      Object.entries({Refresh:'status',Initialize:'initialize',Copy:'copy',Pair:'pair',Revoke:'revoke',Start:'start',Stop:'stop',Query:'query'}).forEach(([id,action])=>dom.on(get(id),'click',()=>void run(action)));
      ['Device','Interface'].forEach(id=>dom.on(get(id),'change',paint));
    }
    return async()=>{
      if(unsupported||pending)return;
      if(panel)return run('status');
      pending=true;
      try{
        await runHot(async()=>{
          const next=await invoke({action:'status'});
          if(next?.supported===false){unsupported=true;return;}
          if(next?.supported!==true)return;
          const slot=$('#dkaiPairedStatusSlot');if(!slot)return;
          panel=dom.create('section',{className:'dkai-section hidden',html:peerMarkup});
          panel.id='dkaiPeerPanel';panel.setAttribute('aria-label','配对电脑');dom.append(slot,panel);
          bind();update(next);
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
