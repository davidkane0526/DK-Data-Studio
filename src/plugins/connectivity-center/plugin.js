(() => {
  const requiresCore=['runtime','status','io','services','capabilities','data.import-workbench','ui.dom','ui.menus','ui.status-bar','ui.workspace','events','modules'];
  const platformPresentation={desktop:{mode:'shared'},mobile:{mode:'adaptive'}};
  DKDSPlugins.define({"id":"builtin.connectivity-center","name":"Communication & Connectivity","version":"1.2.12","apiVersion":"1.19.0","requiresCore":["runtime","status","io","services","capabilities","data.import-workbench","ui.dom","ui.menus","ui.status-bar","ui.workspace","events","modules"],"entry":"plugin.js","scripts":["hot-admission.js","interactive-tcp.js","interactive-tcp-panel.js","agent-message.js","agent-documents.js","agent-settings.js","smb-panel.js","plugin.js"],"enabled":true,"order":34,"description":"Built-in generic TCP/IP communication interface, Ethernet/Wi-Fi transport, SMB browser and AI services. No instrument-specific protocol.","capabilities":["network.smb","ai.agent.kernel","ai.chat.mentions","mcp.kernel-server","ui.status-bar","network.tcp","network.interface.generic","network.tcp.interactive"],"pluginType":"foundation","styles":["plugin.css"],"platformPresentation":{"desktop":{"mode":"shared"},"mobile":{"mode":"adaptive"}}}, async ctx => {
    const hot=ctx.modules.require('hotAdmission').create({staged:()=>ctx.runtime.hotUpdateStaged===true,native:()=>ctx.runtime.hotUpdateConnectivityReceipt,localIdle:witness=>localHotReason(witness)===null,localReason:localHotReason,nonce:()=>window.crypto.randomUUID(),localPreflight:target=>{if(localHotReason(null,target)!==null)return null;const local=tcpPanel.captureHotUpdatePreflight(target);return local?{verify:()=>localHotReason(null,target)===null&&local.verify()===true}:null;},acquire:(owner,witness,receipt)=>tcpPanel.acquireHotUpdate(owner,witness,receipt)});
    const dom=hot.guardedDom(ctx.ui.dom);
    const connectivity=hot.guardedServices(ctx.services.require('connectivity'));
    const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const fmt=n=>{const v=Number(n)||0;if(v<1024)return `${v} B`;if(v<1048576)return `${(v/1024).toFixed(1)} KB`;return `${(v/1048576).toFixed(1)} MB`;};
    const settingsOverlay=dom.create('div',{className:'dksvc-overlay dkds-overlay hidden',dataset:{dkdsOverlayStack:'foreground',dkdsOverlayEffect:'dim'},html:`
      <div class="dksvc-window dkai-window dkds-dialog-shell" role="dialog" aria-modal="true">
        <div class="dksvc-head dkds-surface-header"><span class="dksvc-title dkds-surface-title">AI Agent / MCP</span><span class="dksvc-sub dkds-meta">Studio Kernel 服务</span><button id="dkaiSettingsClose" class="dksvc-close dkds-icon-button dkds-panel-close-button" aria-label="关闭">×</button></div>
        <div class="dkai-settings-body" data-dkds-material-content="true">
          <section class="dkai-section"><div class="dkai-section-title">AI Agent</div><div class="dkai-grid">
            <div class="dkai-field dkds-field"><label>Provider</label><select id="dkaiPreset"></select></div><div class="dkai-field dkds-field"><label>模型</label><input id="dkaiModel" placeholder="model id"></div>
            <div class="dkai-field dkds-field full"><label>Endpoint</label><input id="dkaiEndpoint" placeholder="https://.../chat/completions"></div>
            <div class="dkai-field dkds-field"><label>API Key</label><input id="dkaiKey" type="password" autocomplete="off" placeholder="保存在系统安全存储"></div><div class="dkai-field dkds-field"><label>权限</label><select id="dkaiAccess"><option value="full">完整内核（推荐）</option><option value="read-only">只读分析</option></select></div>
          </div><div class="dkai-actions dkds-toolbar"><button id="dkaiSave" class="primary">保存</button><button id="dkaiTest">测试连接</button><button id="dkaiClearKey" class="hidden" type="button">清除 Key</button><span id="dkaiAgentState" class="dkai-statusline dkds-chip quiet" title="未测试">未测试</span></div></section>
          <section class="dkai-section"><div class="dkai-section-title">MCP Server</div><div class="dkai-line"><input id="dkaiMcpToken" type="password" class="dkai-row-grow" autocomplete="off" aria-label="访问 Token" placeholder="访问 Token（任意非空）"><div class="dkai-actions dkds-toolbar"><button id="dkaiMcpStart" class="primary">启动 MCP</button><button id="dkaiMcpStop">停止</button><button id="dkaiMcpCopy" data-dkds-native-copy="clipboard">复制地址</button><span id="dkaiMcpState" class="dkai-mcp-state dkai-statusline dkds-chip quiet" title="检查中…">检查中…</span></div></div>
            ${ctx.modules.require('agentSettings').privateMcpMarkup}
            <div id="dkaiGrant" class="dkai-section hidden"><div id="dkaiGrantTitle" class="dkai-section-title">测量授权</div><div class="dkai-line"><label class="dkai-inline-field" for="dkaiGrantRuns">次数<select id="dkaiGrantRuns"></select></label><label class="dkai-inline-field" for="dkaiGrantMinutes">分钟<select id="dkaiGrantMinutes"></select></label><div class="dkai-actions dkds-toolbar"><button id="dkaiGrantStart" class="primary">授权</button><button id="dkaiGrantStop">结束授权</button><span id="dkaiGrantState" class="dkai-statusline dkds-chip quiet" title="未授权">未授权</span></div></div></div></section>
          <section class="dkai-section dkai-help dkds-note">AI Agent 与 MCP 共用 Studio Kernel Registry。完整模式可以读取/清洗数据、分析与绘制数据图、运行算法与 Workflow、访问文件/SMB、编写/验证/安装插件。本机 Token 不能为空，也不能超过 256 字符。</section>
        </div>
      </div>`});
    dom.append(dom.query('body'),settingsOverlay);

    const docModule=ctx.modules.require('agentDocuments');
    const chat=dom.create('section',{className:'dkai-chat dkds-floating-surface hidden',html:`
      <div class="dkai-chat-head dkds-surface-header"><span id="dkaiChatDot" class="dkai-chat-dot dkds-status-dot"></span><span class="dkai-chat-title dkds-surface-title">AI Agent</span><span id="dkaiChatModel" class="dkai-chat-model dkds-meta"></span><button type="button" id="dkaiMemory" title="项目记忆与任务" aria-label="项目记忆与任务">任务</button><button id="dkaiChatSettings" class="dkds-icon-button" aria-label="AI / MCP 设置">⚙</button><button id="dkaiChatClose" class="dkds-icon-button dkds-panel-close-button" aria-label="收起">×</button></div>
      <div id="dkaiMessages" class="dkai-messages"><div class="dkai-msg dkds-message assistant">可以直接让我分析、清洗、绘图、调用插件或编写插件。输入 <strong>@</strong> 可引用当前数据、数据图和插件结果。</div></div>
      <div id="dkaiRefs" class="dkai-refbar"></div>
      <div class="dkai-compose dkds-surface-muted"><div id="dkaiMentions" class="dkai-mentions dkds-surface-elevated hidden"></div>${docModule.chip}<div class="dkai-compose-row"><textarea id="dkaiInput" class="dkai-input dkds-field-control" placeholder="给 AI Agent 发消息；输入 @ 引用 Studio 对象"></textarea><button id="dkaiSend" class="dkai-send primary" aria-label="发送">↑</button></div><div class="dkai-compose-hint dkds-meta">
${docModule.picker}        <span id="dkaiChatHint" title="@ 数据 / 数据图 / 插件结果 / 文档引用">Enter 发送 · Shift+Enter 换行 · @ 工程对象</span></div></div>
${docModule.panel}
`});
    dom.append(dom.query('body'),chat);

    const $=sel=>dom.query(sel);
    const settingsMove=ctx.ui.layout.move({id:'agent-settings-dialog',target:$('.dkai-window'),handle:$('.dkai-window .dksvc-head'),bounds:settingsOverlay});
    const setText=(sel,value)=>{const el=$(sel);if(el){const text=String(value??'');el.textContent=text;if(el.classList?.contains('dkai-statusline'))el.title=text;}};
    const hide=el=>el?.classList.add('hidden');
    const show=el=>el?.classList.remove('hidden');
    const setBusy=(sel,fn,label='处理中')=>hot.run(async()=>{const button=$(sel),original=button?.textContent||'';if(button){button.disabled=true;button.dataset.busy='true';button.textContent=label;}try{return await fn();}finally{if(button){button.disabled=false;button.dataset.busy='false';button.textContent=original;}}})||Promise.resolve(false);

    // The first-party communication plugin owns a protocol-neutral transport API.
    const tcp=connectivity.tcp;
    ctx.services.register('communication.tcp',tcp,{replace:true,metadata:{transport:'tcp',generic:true}});
    ctx.capabilities.register('network.tcp',{kind:'network.transport',title:'Generic TCP transport',tags:['tcp','wifi','ethernet','lan','binary'],
      methods:{open:params=>tcp.open(params||{}),exchange:params=>tcp.exchange(params||{}),close:params=>tcp.close(params||{})}});
    const tcpOverlay=dom.create('div',{className:'dksvc-overlay dkds-overlay hidden',html:"<section class=\"dksvc-window dktcp-window dkds-dialog-shell dkds-material-role-elevated\" role=\"dialog\" aria-label=\"通用通信接口\"><div class=\"dksvc-head dkds-surface-header\"><strong>通信接口</strong><span class=\"dksvc-sub dkds-meta\">TCP/IP · Ethernet · Wi-Fi</span><button id=\"dktcpClose\" class=\"dksvc-close dkds-icon-button dkds-panel-close-button\" type=\"button\">×</button></div><div class=\"dktcp-body\"><div class=\"dktcp-grid\"><label>目标主机<input id=\"dktcpHost\" spellcheck=\"false\" placeholder=\"IP 地址 / 主机名\"></label><label>TCP 端口<input id=\"dktcpPort\" type=\"number\" min=\"1\" max=\"65535\"></label><label>连接模式<select id=\"dktcpMode\"><option value=\"auto\">自动</option><option value=\"ethernet\">以太网</option><option value=\"wifi\">Wi-Fi</option><option value=\"interface\">指定接口</option></select></label><label>接口名称<input id=\"dktcpInterface\" placeholder=\"自动模式留空\"></label></div><div class=\"dktcp-actions\"><button id=\"dktcpToggle\" class=\"primary\" type=\"button\">连接</button><span id=\"dktcpState\" role=\"status\" aria-live=\"polite\">未连接</span></div><label class=\"dktcp-payload\">发送字节（Base64）<textarea id=\"dktcpPayload\" spellcheck=\"false\"></textarea></label><div class=\"dktcp-actions\"><button id=\"dktcpSend\" type=\"button\" disabled>发送并接收</button><span>无设备专用命令</span></div><label class=\"dktcp-payload\">接收字节（Base64）<textarea id=\"dktcpResponse\" readonly></textarea></label><p class=\"dkds-meta\">DKDS 仅提供网络会话和原始字节通信。仪器协议、测试和测量功能由外部插件提供。</p></div></section>"});
    dom.append(dom.query('body'),tcpOverlay);
    const te=id=>dom.query('#'+id,tcpOverlay);
    const tcpPanel=ctx.modules.require('interactiveTcpPanel').attach({ctx,dom,te,tcp,tcpOverlay,admission:()=>!hot.blocked()});
    const {openTcp}=tcpPanel;

    const smbPanel=ctx.modules.require('smbPanel').mount({ctx,dom,connectivity,esc,fmt,$,setText,setBusy,show,hide,hot});
    const {openSmb}=smbPanel;

    // ---- AI Agent / MCP settings ----------------------------------------
    let aiHealth='idle',aiBusy=false,aiPhase='idle',lastMcp={running:false};
    const presets=connectivity.agent.presets();
    $('#dkaiPreset').innerHTML=presets.map(row=>`<option value="${esc(row.id)}">${esc(row.label)}</option>`).join('');
    function presetById(id){return presets.find(row=>row.id===id)||presets[0];}
    function fillPreset(id,{overwrite=true}={}){const row=presetById(id);if(!row)return;if(overwrite||!$('#dkaiEndpoint').value)$('#dkaiEndpoint').value=row.endpoint||'';if(overwrite||!$('#dkaiModel').value)$('#dkaiModel').value=row.models?.[0]||'';}
    const {load:loadAiSettings,save:saveAiSettings,refreshPrivateMcp}=ctx.modules.require('agentSettings').mount({
      $,dom,setText,setBusy,connectivity,presetById,fillPreset,targetChanged:()=>documents.targetChanged(),refreshMcp,refreshAiStatus,copyText:text=>ctx.io.clipboard.writeText(text),
      resetHealth:()=>{aiHealth='idle';aiPhase='idle';}
    });
    const mcpPresentation=ctx.modules.require('agentSettings').mcpPresentation;
    async function refreshMcp(){return hot.run(async()=>{try{lastMcp=await connectivity.mcp.status()||{running:false};refreshPrivateMcp(lastMcp);const field=$('#dkaiMcpToken');if(connectivity.mcp.nativeCredentials&&field)field.placeholder=lastMcp.hasToken?'已保存，留空使用':'MCP Token';const el=$('#dkaiMcpState'),view=mcpPresentation(lastMcp);setText('#dkaiMcpState',view.line);if(el)el.title=view.title;}catch(err){lastMcp={running:false,error:err.message};setText('#dkaiMcpState',`状态不可用：${err.message}`);const el=$('#dkaiMcpState');if(el)el.title=String(err.message||err);}const copy=$('#dkaiMcpCopy');if(copy)copy.disabled=!mcpPresentation(lastMcp).copyUrl;void refreshGrant();return lastMcp;});}
    // Measurement authorization: shown only while a plugin registers `studio.workflow` with `authorization`.
    // The plugin owns the wording, the wiring confirmation and the limits; this window only offers the place to grant it,
    // so AI and MCP can never grant themselves: capability calls are closed to automation while a workflow is present.
    const workflow=(method,...args)=>ctx.capabilities.invoke('studio.workflow',method,...args);
    const clock=ms=>{const date=new Date(Number(ms));return Number.isFinite(date.getTime())?`${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`:'';};
    // Choices come from the plugin; null means unlimited. The list is rebuilt only when it changes, so a pick survives refreshes.
    function fillChoices(sel,values,fallback){
      const select=$(sel);if(!select)return;
      const rows=(Array.isArray(values)&&values.length?values:[fallback??null]).map(value=>value==null?'':String(value));
      const key=rows.join('|');if(select.dataset.choices===key)return;
      const keep=select.dataset.choices?select.value:String(fallback??'');
      select.replaceChildren(...rows.map(value=>{const option=dom.create('option',{textContent:value||'不限'});option.value=value;return option;}));
      select.dataset.choices=key;select.value=rows.includes(keep)?keep:rows[0];
    }
    async function refreshGrant(){return hot.run(async()=>{
      const box=$('#dkaiGrant');if(!box)return null;
      let info=null;try{info=await workflow('authorization');}catch{info=null;}
      box.classList.toggle('hidden',!info);if(!info)return null;
      setText('#dkaiGrantTitle',info.title||'测量授权');
      const runs=info.remaining==null?'次数不限':`剩余 ${info.remaining} 次`,until=info.expiresAt==null?'时长不限':`到 ${clock(info.expiresAt)}`;
      const line=info.active?`已授权 · ${runs} · ${until}`:info.reason||(info.target?`未授权 · ${info.target}`:'未授权');
      fillChoices('#dkaiGrantRuns',info.choices?.runs,info.defaults?.runs);fillChoices('#dkaiGrantMinutes',info.choices?.minutes,info.defaults?.minutes);
      setText('#dkaiGrantState',line);
      const state=$('#dkaiGrantState');if(state)state.title=[line,info.detail].filter(Boolean).join('\n');
      const start=$('#dkaiGrantStart'),stop=$('#dkaiGrantStop');
      if(start&&start.dataset.busy!=='true')start.disabled=!!info.active||info.canAuthorize===false;
      if(stop&&stop.dataset.busy!=='true')stop.disabled=!info.active&&!info.owned;
      return info;
    });}
    async function refreshAiStatus(){
      if(hot.blocked())return;
      return hot.run(async()=>{const settings=connectivity.agent.loadSettings();let hasKey=false;try{hasKey=!!(await (connectivity.agent.hasSecret?.(settings.presetId||'default',settings.endpoint)??connectivity.agent.getSecret(settings.presetId||'default')));}catch{}await refreshMcp();
      const configured=!!(settings.endpoint&&settings.model&&hasKey);
      const state=aiPhase==='starting'?'starting':aiPhase==='waiting'?'waiting':aiPhase==='done'?'done':aiHealth==='error'||aiPhase==='error'||mcpPresentation(lastMcp).degraded?'error':lastMcp.running?'mcp':configured?'ready':'';
      const label=lastMcp.running&&!['starting','waiting','done','error'].includes(state)?'AI · MCP':'AI';
      const title=state==='starting'?'AI Agent 正在准备上下文':state==='waiting'?'AI Agent 已提交请求，等待响应':state==='done'?'AI Agent 已完成最近一次任务':state==='error'?(mcpPresentation(lastMcp).degraded?mcpPresentation(lastMcp).title:'AI Agent 最近连接或执行失败'):configured?(lastMcp.running?'AI Agent 已配置 · MCP 已开启':'AI Agent 已配置'):'AI Agent 尚未配置';
      aiStatus.update({label,title,state,icon:'✦'});$('#dkaiChatDot')?.classList.remove('ready','busy','error');if(state==='starting'||state==='waiting')$('#dkaiChatDot')?.classList.add('busy');else if(state==='error')$('#dkaiChatDot')?.classList.add('error');else if(configured||state==='done')$('#dkaiChatDot')?.classList.add('ready');return {configured,state};
    });}
    let settingsBaseline=null,settingsTouched=false;
    const settingsDraft=()=>['dkaiPreset','dkaiModel','dkaiEndpoint','dkaiKey','dkaiAccess','dkaiMcpToken','dkaiMcpPrivateUrl','dkaiPeerCard','dkaiPeerTarget','dkaiPeerPort'].map(id=>String($('#'+id)?.value||''));
    function openSettings(){if(hot.blocked())return;settingsTouched=true;show(settingsOverlay);dom.frame(()=>settingsMove.clamp({persist:false}));void hot.run(async()=>{await loadAiSettings();settingsBaseline=settingsDraft();}).catch(err=>ctx.status.set(`AI 设置读取失败：${err.message}`));}
    function closeSettings(){hide(settingsOverlay);}
    dom.on($('#dkaiSettingsClose'),'click',closeSettings);dom.on(settingsOverlay,'click',event=>{if(event.target===settingsOverlay)closeSettings();});
    dom.on($('#dkaiSave'),'click',()=>setBusy('#dkaiSave',async()=>{await saveAiSettings();settingsBaseline=settingsDraft();setText('#dkaiAgentState','已保存');ctx.status.set('AI Agent 设置已保存。');}).catch(err=>{aiHealth='error';setText('#dkaiAgentState',err.message);void refreshAiStatus();}));
    dom.on($('#dkaiTest'),'click',()=>setBusy('#dkaiTest',async()=>{const settings=await saveAiSettings();settingsBaseline=settingsDraft();setText('#dkaiAgentState','测试中…');await connectivity.agent.test(settings);aiHealth='ok';setText('#dkaiAgentState','连接正常');await refreshAiStatus();}).catch(err=>{aiHealth='error';setText('#dkaiAgentState',`失败：${err.message}`);void refreshAiStatus();}));
    dom.on($('#dkaiMcpStart'),'click',()=>setBusy('#dkaiMcpStart',async()=>{const token=$('#dkaiMcpToken').value.trim();const remoteUrl=connectivity.mcp.privateServe?$('#dkaiMcpPrivateUrl').value.trim():'';await connectivity.mcp.start(token,{remoteUrl});if(connectivity.mcp.nativeCredentials)$('#dkaiMcpToken').value='';await refreshMcp();await refreshAiStatus();settingsBaseline=settingsDraft();}).catch(err=>setText('#dkaiMcpState',`启动失败：${err.message}`)));
    dom.on($('#dkaiMcpStop'),'click',()=>setBusy('#dkaiMcpStop',async()=>{await connectivity.mcp.stop();await refreshMcp();await refreshAiStatus();settingsBaseline=settingsDraft();}).catch(err=>setText('#dkaiMcpState',`停止失败：${err.message}`)));
    const grantNumber=sel=>{const value=String($(sel)?.value||'').trim();return value?Number(value):null;};
    dom.on($('#dkaiGrantStart'),'click',()=>void setBusy('#dkaiGrantStart',()=>
      workflow('authorize',{runs:grantNumber('#dkaiGrantRuns'),minutes:grantNumber('#dkaiGrantMinutes')}))
      .then(granted=>refreshGrant().then(()=>{if(granted===false)setText('#dkaiGrantState','已取消');}),
        err=>{void refreshGrant().then(()=>setText('#dkaiGrantState',`授权失败：${err.message}`));}));
    dom.on($('#dkaiGrantStop'),'click',()=>void setBusy('#dkaiGrantStop',()=>workflow('revokeAuthorization'))
      .then(()=>refreshGrant(),err=>{setText('#dkaiGrantState',`结束失败：${err.message}`);}));
    ctx.events.on('studio:workflow-authorization',()=>{if(!settingsOverlay.classList.contains('hidden'))void refreshGrant();});
    dom.on($('#dkaiMcpCopy'),'click',()=>{const url=mcpPresentation(lastMcp).copyUrl;if(url)void ctx.io.clipboard.writeText(url);});

    // ---- Bottom status AI chat ------------------------------------------
    const smbStatus=ctx.ui.statusBar.add({id:'smb-browser',side:'right',order:31,icon:'▦',label:'SMB',title:'打开 SMB 网络文件面板',state:'',className:'compact dksmb-status',onClick:()=>openSmb('auto')});
    const aiStatus=ctx.ui.statusBar.add({id:'ai-agent',side:'right',order:32,icon:'✦',label:'AI',title:'AI Agent',state:'',colorPolicy:'semantic',className:'dkai-status',onClick:()=>toggleChat()});
    const {formatReply}=ctx.modules.require('agentMessage');
    let conversation=[],selectedRefs=[],mentionRows=[],mentionAt=-1;
    let chatScope=null;
    const aiJournal=(method,...args)=>ctx.capabilities.invoke('studio.workflow',method,...args).catch(()=>null);
    const aiWorkspace=(method,...args)=>ctx.capabilities.invoke('core.ai-workspace',method,...args);
    const pendingAiCompletions=new Map();
    const documents=docModule.mount({
      dom,$,esc,fmt,agent:connectivity.agent,aiWorkspace,operation:hot.operation,
      openSession:file=>ctx.capabilities.invoke('core.ai-context','documentSession',file),
      hasRefs:()=>!!selectedRefs.length,busy:()=>aiBusy,
      hideMentions(){mentionAt=-1;hide($('#dkaiMentions'));},
      setBusy(active,phase){
        aiBusy=active;aiPhase=phase;$('#dkaiSend').disabled=active;
        if(phase==='error')aiHealth='error';
        if(phase==='done')aiHealth='ok';
        void refreshAiStatus();
      },
      append(...turns){conversation.push(...turns);renderMessages();},
      resume(){void restoreConversation().then(resumeCompletion);}
    });
    dom.on($('#dkaiMemory'),'click',()=>void aiWorkspace('openWorkspace',{onRetrieved:documents.present}).catch(e=>ctx.status.set(e.message)));
    dom.on($('#dkaiMessages'),'click',event=>{
      const button=event.target.closest?.('[data-doc-save]');
      if(!event.isTrusted||!button)return;
      const row=conversation[Number(button.dataset.docSave)];
      if(!row?.save)return;
      try{
        const saved=row.save();
        row.savedName=saved.name;
        renderMessages();
        ctx.status.set('已另存到数据中心：'+saved.name+' · '+saved.rows+' 行。可编辑或撤销。');
      }catch(err){ctx.status.set(err.message);button.textContent=err.message;}
    });
    async function restoreConversation(reset=false){return hot.run(async()=>{
      const current=connectivity.agent.captureProjectScope();
      const stored=await aiJournal('conversation');
      if(current&&!current())return null;
      if(stored||reset){
        const turns=[...(stored?.turns||[])];
        // PDF turns are visible only in this mounted chat. Never journal them.
        if(!reset)conversation.forEach((row,index)=>{if(row.pdfTurn)turns.splice(index,0,row);});
        conversation=turns;
      }
      renderMessages();
      return stored;
    });}
    function resumeCompletion(stored){if(hot.blocked())return;
      const pending=[...pendingAiCompletions.values()].find(item=>item.token===stored?.token);
      if(!aiBusy&&!documents.handles()&&pending)void sendChat(pending);
    }
    const projectChatChanged=()=>{
      if(chatScope?.())return; // Tabs may re-render without switching the project.
      chatScope=connectivity.agent.captureProjectScope();
      pendingAiCompletions.clear();documents.reset({project:true});conversation=[];selectedRefs=[];mentionRows=[];mentionAt=-1;
      hide($('#dkaiMentions'));renderRefs();renderMessages();
      void restoreConversation(true).then(resumeCompletion);
    };
    dom.on(window,'dkds:project-changed',projectChatChanged);
    ctx.events.on('studio:ai-run-finished',item=>{
      pendingAiCompletions.set(item.runId,item);
      if(!hot.blocked()&&!aiBusy&&!documents.handles())void sendChat(item);
    });

    const typeLabel=type=>type==='plot'?'数据图':type==='result'?'插件结果':type==='reference'?'文档引用':'数据';
    function renderRefs(){$('#dkaiRefs').innerHTML=selectedRefs.map((row,i)=>`<button class="dkai-ref dkds-chip" data-ref-remove="${i}" aria-label="移除引用 ${esc(row.label)}">@${esc(row.label)} ×</button>`).join('');}
    function renderMessages(){const host=$('#dkaiMessages');const starter='<div class="dkai-msg dkds-message assistant">可以直接让我分析、清洗、绘图、调用插件或编写插件。输入 <strong>@</strong> 可引用当前数据、数据图和插件结果。</div>';host.innerHTML=starter+conversation.map((row,index)=>`<div class="dkai-msg dkds-message ${row.role==='user'?'user':row.error?'error':'assistant'}"><div class="dkai-msg-meta dkds-message-meta">${row.role==='user'?'你':'AI Agent'}${row.receipt?' · '+esc(row.receipt):''}${row.refs?.length?` · ${row.refs.map(x=>`@${esc(x.label)}`).join(' ')}`:''}</div>${row.role==='assistant'&&!row.error?formatReply(row.content,esc):esc(row.display??row.content).replace(/\n/g,'<br>')}${row.save?'<button type="button" data-doc-save="'+index+'" title="来源随结果保留，不保存附件正文">'+(row.savedName?'已保存，另存一份':'存为工程新表')+'</button>':''}</div>`).join('');host.scrollTop=host.scrollHeight;}
    async function mentionCatalog(){const catalog=await ctx.capabilities.invoke('core.ai-context','catalog');const artifacts=(catalog?.artifacts||[]).map(row=>({type:'artifact',id:String(row.id),label:String(row.name||row.id),detail:`${row.semanticType||row.kind||'artifact'} · ${row.id}`}));const resultIds=new Set((catalog?.results||[]).map(row=>String(row.id)));const results=(catalog?.results||[]).map(row=>({type:'result',id:String(row.id),label:String(row.name||row.id),detail:`${row.semanticType||row.kind||'result'} · ${row.id}`}));const plots=(catalog?.plots||[]).map(row=>({type:'plot',id:String(row.id),label:String(row.title||row.id),detail:`${row.traces?.length||0} traces · ${row.id}`}));return [...plots,...results,...artifacts.filter(row=>!resultIds.has(row.id))];}
    function renderMentions(query='',references=[]){const q=String(query||'').trim().toLowerCase(),rows=[...references,...mentionRows].filter(row=>row.type==='reference'||!q||`${row.label} ${row.detail}`.toLowerCase().includes(q)).slice(0,30);const host=$('#dkaiMentions');host.innerHTML=rows.length?rows.map((row,i)=>`<button class="dkai-mention dkds-list-item" data-mention="${i}"><span class="dkai-mention-type">${typeLabel(row.type)}</span><span class="dkai-mention-label">${esc(row.label)}</span><span class="dkai-mention-detail">${esc(row.detail)}</span></button>`).join(''):'<div class="dksmb-empty">没有匹配的 Studio 对象</div>';host._rows=rows;show(host);}
    async function updateMentionMenu(){return hot.run(async()=>{if(documents.handles()){hide($('#dkaiMentions'));return;}const current=connectivity.agent.captureProjectScope();const input=$('#dkaiInput'),pos=input.selectionStart??input.value.length,before=input.value.slice(0,pos),at=before.lastIndexOf('@');if(at<0||/\s/.test(before.slice(at+1))){hide($('#dkaiMentions'));mentionAt=-1;return;}mentionAt=at;const query=before.slice(at+1);if(!mentionRows.length)mentionRows=await mentionCatalog();
      let refs;try{refs=await ctx.capabilities.invoke('core.ai-context','references',query);}catch{}
      if(!current?.()||documents.handles()||mentionAt!==at||input.value.slice(0,input.selectionStart??input.value.length)!==before)return;
      const rows=(refs?.items||[]).map(row=>({type:'reference',id:row.id,label:row.name,detail:(row.fileFormatHint||'PDF').toUpperCase()+' · 仅引用'+(row.locator?.number?(row.fileFormatHint==='pdf'?' · p.':' · #')+row.locator.number:'')+(row.sha256?' · '+row.sha256.slice(0,12):''),scope:refs.scope,artifactRevision:row.artifactRevision}));
      renderMentions(query,rows);});}
    function chooseMention(row){
      if(!row)return;
      if(!selectedRefs.some(ref=>ref.type===row.type&&ref.id===row.id))selectedRefs.push(row);
      const input=$('#dkaiInput'),pos=input.selectionStart??input.value.length,start=mentionAt>=0?mentionAt:pos;
      // A PDF reference is a removable chip, not copied into the plain draft.
      const insertion=row.type==='reference'?'':'@'+row.label+' ';
      input.value=input.value.slice(0,start)+insertion+input.value.slice(pos);
      input.focus();input.selectionStart=input.selectionEnd=start+insertion.length;hide($('#dkaiMentions'));mentionAt=-1;renderRefs();
    }
    async function sendChat(completion=null){return hot.run(async()=>{
      const input=$('#dkaiInput'),text=completion?'自动继续：已完成测试 '+completion.runId+'。请分析这些数据 '+completion.artifactIds.join(', ')+'，并按保存的用户目标继续。':input.value.trim();
      if(!text||aiBusy||documents.handles())return;
      aiBusy=true;aiPhase='starting';
      // Take the actual clicked references before any await can change tabs.
      const refs=completion?[]:selectedRefs.map(row=>({...row}));
      const mounted=connectivity.agent.captureProjectScope();
      const saved=await restoreConversation();
      if(!mounted?.()){aiBusy=false;aiPhase='idle';return;}
      if(completion&&saved?.token!==completion.token){aiBusy=false;aiPhase='idle';return;}
      if(completion){
        pendingAiCompletions.delete(completion.runId);
        const accepted=await aiWorkspace('admitCompletion',completion).catch(()=>false);
        if(!accepted){aiBusy=false;aiPhase='idle';await refreshAiStatus();if(mounted())resumeCompletion(saved);return;}
      }
      let resolved=[];
      try{if(refs.length)resolved=await ctx.capabilities.invoke('core.ai-context','resolve',refs);}
      catch(error){aiBusy=false;aiPhase='error';ctx.status.set(String(error.message||error));await refreshAiStatus();return;}
      if(!mounted()){aiBusy=false;aiPhase='idle';return;}
      let contextText='';
      if(resolved.length){
        let raw=JSON.stringify(resolved).replace(/[<>&]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
        if(raw.length>600000)raw=raw.slice(0,600000)+'…';
        contextText='<studio-context>\n用户通过 @ 明确引用以下 Studio 对象。引用 ID 是真实内核 ID；如需更多数据请继续调用 Kernel 工具。\n'+raw+'\n</studio-context>\n';
      }
      const modelContent=contextText+'用户消息：\n'+text;
      const referenceItems=resolved.filter(row=>row.type==='reference').map(row=>({id:row.id,artifactRevision:row.reference.artifactRevision}));
      const referenceGrant=referenceItems.length?{scope:refs.find(row=>row.type==='reference')?.scope,items:referenceItems}:null;
      const referenceTurn=!!referenceGrant,journaled=!!saved&&!referenceTurn;
      const userTurn={role:'user',content:modelContent,display:text,refs:refs.map(({scope,...row})=>row),automatic:!!completion,referenceTurn};
      // A history read supplies a passive token. Only actual posted journal
      // turns opt in to the versioned lifecycle; older providers retain their
      // existing append contract. Keep the original grant even after tab change.
      const tracked=journaled&&saved.journalTurnLifecycle===1,journalToken=saved?.token;
      let turnId=null,appendAttempted=false,settled=false;
      if(tracked){
        try{turnId=window.crypto.randomUUID();if(typeof journalToken!=='string'||!journalToken||!turnId)throw Error('Missing journal turn identity.');}
        catch{aiBusy=false;aiPhase='error';ctx.status.set('无法创建 AI 消息标识。');await refreshAiStatus();return;}
      }
      const appendJournal=row=>aiJournal('appendTurn',{token:journalToken,...(tracked?{turnId}:{}),row});
      const settleJournal=async()=>{
        if(!tracked||!appendAttempted||settled)return;
        settled=true;
        const grant={token:journalToken,turnId};
        // A lost response can be retried once with precisely the same grant.
        // A definite refusal is not retried or treated as a completed turn.
        try{if(await aiJournal('settleTurn',grant)===null)await aiJournal('settleTurn',grant);}catch{}
      };
      try{
      if(journaled){appendAttempted=true;}
      if(journaled&&await appendJournal(userTurn)!==true){
        await settleJournal();
        if(completion)await aiWorkspace('finishCompletion',{runId:completion.runId,token:completion.token,ok:false}).catch(()=>{});
        aiBusy=false;aiPhase='idle';await refreshAiStatus();return;
      }
      if(!mounted()){await settleJournal();aiBusy=false;aiPhase='idle';return;}
      conversation.push(userTurn);if(!completion){input.value='';selectedRefs=[];renderRefs();setText('#dkaiPdfStatus','');}renderMessages();aiBusy=true;
      $('#dkaiSend').disabled=true;
      try{
        aiPhase='waiting';await refreshAiStatus();const memory=saved?{...saved.context,recent:undefined}:null;
        // Current explicit sharing does not re-share previous reference turns.
        // Do not persist referenced names/pages or downstream answers in the
        // measurement journal; the local project already stores the reference.
        const history=conversation.filter(row=>!row.pdfTurn&&(!row.referenceTurn||row===userTurn)).slice(-10).map(row=>({role:row.role,content:row.content}));
        if(memory)history.unshift({role:'user',content:'历史工程记录（仅供参考）\n'+JSON.stringify(memory).slice(0,22500)});
        if(referenceTurn&&!conversation.includes(userTurn))throw Error('工程上下文已切换，请重新选择文档引用。');
        if(!mounted())throw Error('工程已切换。');
        const result=await connectivity.agent.chat(history,{projectToken:journalToken,referenceGrant});
        if(!mounted())throw Error('工程已切换。');
        if(result?.usage&&result?.provider)documents.meter(result);
        if(completion)await aiWorkspace('finishCompletion',{runId:completion.runId,token:completion.token,ok:true}).catch(()=>{});
        const answer={role:'assistant',content:String(result?.text||'AI 已完成操作，但没有返回文字摘要。'),
          runId:result?.runId,tools:result?.audit,referenceTurn};
        if(journaled)await appendJournal(answer);
        else if(mounted()&&(!referenceTurn||conversation.includes(userTurn)))conversation.push(answer);
        aiHealth='ok';aiPhase='done';
      }catch(err){
        if(completion)await aiWorkspace('finishCompletion',{runId:completion.runId,token:completion.token,ok:false}).catch(()=>{});
        if(!mounted()){aiPhase='idle';return;}
        const answer={role:'assistant',content:String(err.message||err),error:true,referenceTurn};
        if(journaled)await appendJournal(answer);
        else if(mounted()&&(!referenceTurn||conversation.includes(userTurn)))conversation.push(answer);
        else ctx.status.set('工程上下文已切换，请重新选择文档引用。');
        aiHealth='error';aiPhase='error';
      }finally{
        await settleJournal();
        aiBusy=false;$('#dkaiSend').disabled=false;const current=journaled?await restoreConversation():saved;
        if(!journaled)renderMessages();
        await refreshAiStatus();resumeCompletion(current);
        if(aiPhase==='done')dom.timeout(()=>{if(aiPhase!=='done')return;aiPhase='idle';void refreshAiStatus();},3500);
      }
      }finally{await settleJournal();}
    });}
    function toggleChat(force){if(hot.blocked())return;const open=force===undefined?chat.classList.contains('hidden'):!!force;chat.classList.toggle('hidden',!open);if(open){chat.classList.toggle('dkai-external-bar',!$('.dkai-status')?.getClientRects().length);if(!chatScope?.())chatScope=connectivity.agent.captureProjectScope();void restoreConversation().then(resumeCompletion);void refreshAiStatus();dom.timeout(()=>$('#dkaiInput')?.focus(),0);}}
    dom.on($('#dkaiChatClose'),'click',()=>toggleChat(false));dom.on($('#dkaiChatSettings'),'click',openSettings);dom.on($('#dkaiSend'),'click',event=>documents.handles()?documents.send(event):sendChat());
    dom.on($('#dkaiInput'),'keydown',event=>{if(event.isComposing)return;if(documents.handles()){if(event.key==='Enter'&&(event.ctrlKey||event.metaKey||!documents.hasAttachment()&&!event.shiftKey)){event.preventDefault();return documents.send(event);}return;}if(event.key==='Enter'&&!event.shiftKey&&!$('#dkaiMentions').classList.contains('hidden'))return;if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();void sendChat();}});dom.on($('#dkaiInput'),'input',()=>void updateMentionMenu());
    dom.on($('#dkaiMentions'),'click',event=>{const hit=event.target?.closest?.('[data-mention]');if(!hit)return;chooseMention($('#dkaiMentions')._rows?.[Number(hit.dataset.mention)]);});
    dom.on($('#dkaiRefs'),'click',event=>{const hit=event.target?.closest?.('[data-ref-remove]');if(!hit)return;selectedRefs.splice(Number(hit.dataset.refRemove),1);renderRefs();});

    ctx.commands.register('connectivity.tcp.open-panel',openTcp);
    ctx.commands.register('connectivity.smb.import',()=>openSmb('data'));
    ctx.commands.register('connectivity.smb.open',()=>openSmb('auto'));
    ctx.commands.register('connectivity.ai.settings',()=>openSettings());
    ctx.commands.register('connectivity.ai.chat',()=>toggleChat(true));
    if(!ctx.runtime.isAuxiliaryWindow&&ctx.ui.menus?.add){
      ctx.ui.menus.add({id:'tcp-interface',menu:'manage',label:'通信接口（TCP/IP）…',order:33,onClick:openTcp});
      ctx.ui.menus.add({id:'smb-import',menu:'import-data',label:'SMB 网络文件…',order:20,onClick:()=>openSmb('auto')});
      ctx.ui.menus.add({id:'ai-mcp-settings',menu:'manage',label:'AI Agent / MCP…',order:35,onClick:openSettings});
    }

    const tcpStatusItem=ctx.ui.statusBar.add({id:'communication-tcp',side:'right',order:29,icon:'⇄',label:'通信',title:'内置 TCP/IP 通信接口',state:'',className:'compact dktcp-status',onClick:openTcp});
    const cancelStatusPoll=dom.interval(()=>void refreshAiStatus(),10000);
    void refreshAiStatus();
    const mcpSettings=connectivity.mcp.loadSettings?.();if(!hot.blocked()&&!connectivity.mcp.nativeCredentials&&mcpSettings?.enabled&&mcpSettings.token)void hot.run(async()=>{const state=await connectivity.mcp.status();if(!state?.running)await connectivity.mcp.start(mcpSettings.token);await refreshAiStatus();}).catch(()=>{});
    function localHotReason(witness,localTarget=null){
      if(ctx.runtime.isAuxiliaryWindow===true)return 'local-auxiliary-context';
      if(!settingsOverlay.classList.contains('hidden'))return 'local-settings-visible';
      if(!chat.classList.contains('hidden'))return 'local-chat-visible';
      if(settingsTouched&&(!settingsBaseline||JSON.stringify(settingsBaseline)!==JSON.stringify(settingsDraft())))return 'local-settings-draft';
      if(aiBusy||['starting','waiting'].includes(aiPhase))return 'local-ai-task-active';
      if(lastMcp?.running===true)return 'local-mcp-active';
      if(pendingAiCompletions.size)return 'local-ai-completion-pending';
      if(selectedRefs.length||String($('#dkaiInput')?.value||'').trim()||conversation.some(row=>row.pdfTurn||row.referenceTurn||typeof row.save==='function'))return 'local-chat-draft-or-private-turn';
      if((localTarget?tcpPanel.hotUpdatePreflightIdle(localTarget):tcpPanel.hotUpdateIdle(witness))!==true)return 'local-tcp-session-or-draft';
      if(smbPanel.hotUpdateIdle()!==true)return 'local-smb-task-or-draft';
      if(documents.hotUpdateIdle()!==true)return 'local-document-task-or-draft';
      return null;
    }
    return {prepareMainHotUpdatePreflight:(request,context)=>hot.preflight(request,context),prepareMainHotUpdate:(owner,preflightId)=>hot.prepare(owner,preflightId),verifyMainHotUpdateConnectionCandidate:()=>tcpPanel.verifyCandidate(),prepareMainHotUpdateConnectionPublication:()=>tcpPanel.prepareCandidatePublication(),prepareMainHotUpdateConnectionVisibility:()=>tcpPanel.prepareCandidateVisibility(),prepareMainHotUpdateConnectionVisibilityFinalization:()=>tcpPanel.prepareCandidateVisibilityFinalization(),publishMainHotUpdateConnectionCandidate:()=>tcpPanel.publishCandidate(),rollbackMainHotUpdateConnectionCandidate:()=>tcpPanel.rollbackCandidate(),deactivate(){documents.dispose();void tcpPanel.dispose().catch(()=>{});tcpOverlay.remove();cancelStatusPoll?.();smbPanel.dispose();settingsOverlay.remove();chat.remove();}};
  });
})();
