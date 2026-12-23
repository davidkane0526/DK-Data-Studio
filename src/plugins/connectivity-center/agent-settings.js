(() => {
  'use strict';
  const privateMcpMarkup=`<div id="dkaiMcpPrivate" class="dkai-field dkds-field hidden"><label for="dkaiMcpPrivateUrl">跨电脑（Tailscale Serve HTTPS，可选）</label><input id="dkaiMcpPrivateUrl" type="url" maxlength="270" autocomplete="off" placeholder="https://computer.network.ts.net/mcp"><span class="dkai-help dkds-note">留空则仅限本机。请先在本机配置 Tailscale Serve（不用 Funnel）转发至 127.0.0.1:8766，再填写 HTTPS 地址。跨电脑模式需随机 Token（至少 32 字符），重启后恢复本机模式。</span></div>
<div id="dkaiPeerPairing" class="dkai-field dkds-field hidden">
 <label>设备配对连接（仅 DKTS 连接状态）</label><span class="dkai-help dkds-note">仅指定局域网网卡，设备密钥双向验证，与上面的 Token 模式独立。不会自动启动。</span>
 <div class="dkai-line"><div class="dkai-actions dkds-toolbar"><button id="dkaiPeerInit">生成本机配对卡</button><button id="dkaiPeerCopy" data-dkds-native-copy="clipboard">复制配对卡</button><button id="dkaiPeerRefresh">刷新</button></div></div>
 <input id="dkaiPeerOwnFp" readonly aria-label="本机设备指纹" placeholder="本机设备指纹">
 <div class="dkai-line"><input id="dkaiPeerCard" class="dkai-row-grow" type="text" maxlength="2048" autocomplete="off" placeholder="粘贴另一台电脑的配对卡" aria-label="对方配对卡"><button id="dkaiPeerPair">配对</button></div>
 <div class="dkai-line"><select id="dkaiPeerSelect" class="dkai-row-grow" aria-label="已配对设备"></select><button id="dkaiPeerRevoke">撤销</button></div>
 <input id="dkaiPeerFingerprint" readonly aria-label="所选设备完整指纹" placeholder="对方设备指纹">
 <div class="dkai-line"><select id="dkaiPeerAdapter" class="dkai-row-grow" aria-label="局域网网卡"></select><input id="dkaiPeerPort" type="number" min="1024" max="65535" value="8767" aria-label="配对连接端口"><div class="dkai-actions dkds-toolbar"><button id="dkaiPeerStart" class="primary">启动</button><button id="dkaiPeerStop">停止</button></div></div>
 <div class="dkai-line"><input id="dkaiPeerTarget" class="dkai-row-grow" placeholder="对方局域网 IPv4" aria-label="对方局域网 IPv4"><button id="dkaiPeerQuery">读取连接状态</button></div>
 <span id="dkaiPeerState" class="dkai-statusline dkds-note">未启动</span>
</div>`;
  function mountPeer({$,dom,setText,setBusy,connectivity,copyText}){
 let state={supported:false},busy=0,queryBusy=0,queryEpoch=0;
 const command=request=>connectivity.mcp.pairedPeer(request),peer=()=>state.peers?.find(x=>x.id===$('#dkaiPeerSelect').value),adapter=()=>$('#dkaiPeerAdapter').selectedOptions[0];
 const validPort=()=>{const n=Number($('#dkaiPeerPort').value);return Number.isInteger(n)&&n>=1024&&n<=65535&&n!==8766;};
 function selected(){const r=peer();if(!r)throw Error('请先选择已配对设备');return {peer:r.id,fingerprint:r.fingerprint,revision:state.revision};}
 function network(){const r=adapter();if(!r?.dataset.address||!validPort())throw Error('请选择有效网卡和端口');return {index:Number(r.dataset.index),address:r.dataset.address,port:Number($('#dkaiPeerPort').value)};}
 function applyDisabled(){const ready=state.supported&&state.initialized&&!state.blocked,selectedPeer=!!peer(),selectedNet=!!adapter()?.dataset.address&&validPort();
  for(const [selector,disabled] of Object.entries({'#dkaiPeerInit':state.initialized||!state.supported||state.blocked,'#dkaiPeerCopy':!ready,'#dkaiPeerPair':!ready||!$('#dkaiPeerCard').value.trim(),'#dkaiPeerStart':!ready||!selectedPeer||!selectedNet||state.running||!state.providerAvailable,'#dkaiPeerStop':!state.running&&!queryBusy,'#dkaiPeerRevoke':!ready||!selectedPeer,'#dkaiPeerQuery':!ready||!selectedPeer||!selectedNet||!$('#dkaiPeerTarget').value.trim(),'#dkaiPeerRefresh':!state.supported})){
   const button=$(selector);button.disabled=!!disabled||button.dataset.busy==='true'||(busy>0&&selector!=='#dkaiPeerStop');}
  $('#dkaiPeerFingerprint').value=peer()?.fingerprint||'';
 }
 function render(s){state=s||{supported:false};$('#dkaiPeerPairing').classList.toggle('hidden',!state.supported);if(!state.supported){applyDisabled();return;}const p=$('#dkaiPeerSelect'),a=$('#dkaiPeerAdapter'),oldP=p.value,oldA=a.value;p.replaceChildren(new Option('选择已配对设备',''));for(const row of state.peers||[])p.add(new Option('设备 '+row.fingerprint.slice(0,12)+'…',row.id));if([...p.options].some(o=>o.value===oldP))p.value=oldP;a.replaceChildren(new Option('选择有效网卡',''));for(const row of state.interfaces||[]){const option=new Option(row.address+' · '+row.name,String(row.index)+'/'+row.address);option.dataset.index=String(row.index);option.dataset.address=row.address;a.add(option);}if([...a.options].some(o=>o.value===oldA))a.value=oldA;$('#dkaiPeerOwnFp').value=state.ownFingerprint||'';setText('#dkaiPeerState',state.running?'运行中 · '+state.address:state.providerAvailable?'未启动':'本机无已确认的官方 DKTS 状态源，仅可连接已配对电脑。');applyDisabled();}
 async function refresh(){try{render(await command({action:'status'}));}catch(error){render({supported:true,initialized:false,providerAvailable:false,blocked:true});setText('#dkaiPeerState',error.message);}}
 function action(selector,fn){dom.on($(selector),'click',event=>{if(!event?.isTrusted||$(selector).disabled)return;busy++;const isQuery=selector==='#dkaiPeerQuery';if(isQuery)queryBusy++;const q=isQuery?++queryEpoch:0;applyDisabled();return setBusy(selector,()=>fn(q)).catch(error=>{if(!isQuery||q===queryEpoch)setText('#dkaiPeerState',error.message);}).finally(()=>{if(isQuery)queryBusy--;busy--;applyDisabled();});});}
 action('#dkaiPeerRefresh',refresh);action('#dkaiPeerInit',async()=>render(await command({action:'initialize'})));action('#dkaiPeerCopy',async()=>{if(state.ownCard)await copyText(state.ownCard);});action('#dkaiPeerPair',async()=>{const field=$('#dkaiPeerCard');render(await command({action:'pair',card:field.value.trim()}));field.value='';});for(const id of ['#dkaiPeerSelect','#dkaiPeerAdapter'])dom.on($(id),'change',applyDisabled);for(const id of ['#dkaiPeerCard','#dkaiPeerTarget','#dkaiPeerPort'])dom.on($(id),'input',applyDisabled);
 action('#dkaiPeerStart',async()=>render(await command({action:'start',...selected(),...network()})));action('#dkaiPeerStop',async()=>{queryEpoch++;render(await command({action:'stop'}));});action('#dkaiPeerRevoke',async()=>render(await command({action:'revoke',...selected()})));action('#dkaiPeerQuery',async(q)=>{const v=await command({action:'query',...selected(),...network(),target:$('#dkaiPeerTarget').value.trim()});if(q===queryEpoch)setText('#dkaiPeerState','对方 DKTS '+v.version.join('.')+' · '+(v.connected?'已连接仪器':'未连接仪器'));});applyDisabled();return Object.freeze({refresh});
}
  function mcpPresentation(state={}){
    const url=state.remoteUrl||state.url||state.lanUrl||state.localUrl||'';
    const degraded=!!state.running&&state.mailboxAvailable===false;
    const copyUrl=state.running&&!degraded?url:'';
    const line=degraded?'MCP 转发不可用 · 点击启动 MCP 重连':state.running?`运行中${url?` · ${url}`:''}`:`未启动${state.error?` · ${state.error}`:''}`;
    const title=degraded?[line,state.error].filter(Boolean).join(' · '):state.running?`${url||'MCP Server'} · Header: ${state.tokenHeader||'x-dkds-token'}`:line;
    return {line,title,degraded,copyUrl};
  }
  function mount({$,dom,setText,setBusy,connectivity,presetById,fillPreset,targetChanged,refreshMcp,refreshAiStatus,resetHealth,copyText}){
    const paired=mountPeer({$,dom,setText,setBusy,connectivity,copyText});
    if(connectivity.mcp.privateServe)$('#dkaiMcpPrivate').classList.remove('hidden');
    const refreshPrivateMcp=state=>{const field=$('#dkaiMcpPrivateUrl');if(!field)return;field.disabled=!!state.running;if(state.running)field.value=state.remoteUrl||'';};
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
      const settings=connectivity.agent.loadSettings(),mcpSettings=connectivity.mcp.loadSettings?.()||{};$('#dkaiPreset').value=settings.presetId||'openai';$('#dkaiEndpoint').value=settings.endpoint||'';$('#dkaiModel').value=settings.model||'';$('#dkaiAccess').value=settings.accessMode||'full';$('#dkaiKey').value=nativeCredentials?'':await connectivity.agent.getSecret(settings.presetId||'default')||'';$('#dkaiMcpToken').value=connectivity.mcp.nativeCredentials?'':mcpSettings.token||'';setText('#dkaiChatModel',settings.model||settings.presetId||'');await refreshNativeCredential();await refreshMcp();await paired.refresh();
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
  window.DKDSPluginModules.define('builtin.connectivity-center','agentSettings',Object.freeze({mount,privateMcpMarkup,mountPeer,mcpPresentation}),{replace:true});
})();
