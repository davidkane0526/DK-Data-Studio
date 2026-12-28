'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require.resolve('../src/plugins/connectivity-center/agent-settings.js'),'utf8');
function peerHarness(nativeCredentials,supported=true,scopedSupported=false,contextSupported=false,runControlSupported=false){
  // Include the actual markup constant used by the lazy mounting path.
  const peerSource=src.slice(src.indexOf('  const peerMarkup='),src.indexOf('  function mcpPresentation('));
  const mount=vm.runInNewContext(peerSource+'\nmountPeer',{window:{id:'window'}});
  const elements=new Map(),handlers=new Map(),requests=[],messages=[],lookups=[],copies=[];
  const mcp={supported:scopedSupported,contextSupported,runControlSupported,providerAvailable:true,serving:null,client:null};
  const fixture={recovery:null,retire:null,archive:null,cancelArchive:null,exclusiveHot:false,failStart:false,scopeEpoch:1,scopeAvailable:true,failStatus:false};
  let hotInFlight=0;
  const el=id=>{
    const node={id,value:id==='dkaiPeerMcpPort'?'8769':id==='dkaiPeerMcpPurpose'?'status':'',hidden:false,options:[],replaceChildren(...rows){this.value='';this.options=rows;},ownerDocument:{createElement:()=>({})},setAttribute(){}};
    node.classList={toggle(name,v){if(name==='hidden')node.hidden=v;},remove(name){if(name==='hidden')node.hidden=false;}};
    return node;
  };
  // The only peer-adjacent node present prior to mounting.
  elements.set('#dkaiPairedStatusSlot',el('dkaiPairedStatusSlot'));
  const element=id=>{lookups.push(id);return elements.get(id)||null;};
  let mounted=0;
  const refresh=mount({$:element,dom:{
      create:(tag,config)=>{assert.equal(tag,'section');return {...el(''),html:config.html};},
      append:(slot,panel)=>{assert.equal(slot,elements.get('#dkaiPairedStatusSlot'));assert.equal(panel.id,'dkaiPeerPanel');mounted++;elements.set('#'+panel.id,panel);
        for(const m of panel.html.matchAll(/id="(dkaiPeer[^"]+)"/g)){assert(!elements.has('#'+m[1]));elements.set('#'+m[1],el(m[1]));}
      },
      on:(node,event,fn)=>{assert(node);handlers.set(node.id+event,fn);}
    },setText:(id,s)=>{messages.push(s);const e=elements.get(id);if(e)e.textContent=s;},runHot:async f=>{if(fixture.exclusiveHot&&hotInFlight)throw Error('queued behind verification');hotInFlight++;try{return await f();}finally{hotInFlight--; }},copyText:async v=>copies.push(v),
    connectivity:{agent:{captureProjectScope:()=>{if(!fixture.scopeAvailable)return null;const epoch=fixture.scopeEpoch;return ()=>fixture.scopeEpoch===epoch&&fixture.scopeAvailable;}},mcp:{nativeCredentials,pairedPeer:async request=>{
      requests.push(JSON.parse(JSON.stringify(request)));
      if(request.action==='mcp_status'&&fixture.failStatus)throw Error('status unavailable');
      if(request.action.startsWith('mcp_')){
        if(request.action==='mcp_run_recovery'){if(fixture.recovery instanceof Error)throw fixture.recovery;return fixture.recovery;}
        if(request.action==='mcp_run_retire_unclaimed'){if(fixture.retire instanceof Error)throw fixture.retire;return typeof fixture.retire==='function'?fixture.retire():fixture.retire;}
        if(request.action==='mcp_run_recover_archive'||request.action==='mcp_run_cancel_archive_recovery'){
          const value=request.action==='mcp_run_recover_archive'?fixture.archive:fixture.cancelArchive;
          if(value instanceof Error)throw value;return typeof value==='function'?value():value;
        }
        if(request.action==='mcp_start'&&fixture.failStart)throw Error('private native detail not for UI');
        if(request.action==='mcp_start')mcp.serving={peer:request.peer,address:request.address+':'+request.port,purpose:request.purpose||'status'};
        if(request.action==='mcp_connect')mcp.client={peer:request.peer,target:request.target,address:'http://127.0.0.1:55000/mcp',purpose:request.purpose||'status'};
        if(request.action==='mcp_stop')mcp.serving=null;
        if(request.action==='mcp_disconnect')mcp.client=null;
        if(request.action==='mcp_copy')return {url:mcp.client.address,token:'synthetic-token-only-copy'};
        return {...mcp};
      }
      if(request.action==='query')return {version:[0,8,259],connected:false};
      if(!supported)return {supported:false};
      return {supported:true,initialized:true,revision:3,peers:[{id:'peer',fingerprint:'fp'}],interfaces:[{index:5,address:'192.168.0.2'}],providerAvailable:true,running:true,address:'192.168.0.2:8767',activePeer:'peer'};
    }}}});
  const click=async (id,event={isTrusted:true})=>{
    const handler=handlers.get('dkaiPeer'+id+'click');
    assert.equal(typeof handler,'function','control must have mounted: '+id);
    handler(event);await new Promise(setImmediate);
  };
  async function query(target, port){
    element('#dkaiPeerTarget').value=target;
    element('#dkaiPeerPort').value=port;
    await click('Query');
  }
  return {refresh,query,requests,messages,handlers,click,element,lookups,copies,mcp,fixture, mounted:()=>mounted};
}
test('native opening queries capabilities only; an explicit query carries only selected scope',async()=>{
  const h=peerHarness(true);
  await h.refresh();
  assert.equal(h.mounted(),1);
  assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
  await h.query('192.168.0.3','8766');
  assert.equal(h.requests.length,2);
  await h.query('192.168.0.3','8767');
  assert.deepEqual(h.requests[2],{action:'query',peer:'peer',fingerprint:'fp',revision:3,index:5,address:'192.168.0.2',port:8767,target:'192.168.0.3'});
  assert.match(h.messages.at(-1),/0\.8\.259.*未连接/);
  await h.refresh();
  assert.equal(h.mounted(),1);
});
test('Electron keeps the existing MCP route; no paired action binds',async()=>{
  const h=peerHarness(false);
  await h.refresh();
  assert.equal(h.mounted(),0);
  assert.equal(h.handlers.size,0);
  assert.deepEqual(h.lookups,[]);
  assert.deepEqual(h.requests,[]);
});
test('unsupported native feature probes once, never looks up or binds peer controls',async()=>{
  const h=peerHarness(true,false);await h.refresh();await h.refresh();
  assert.deepEqual(h.requests,[{action:'status'}]);
  assert.equal(h.mounted(),0);
  assert.deepEqual(h.lookups,[]);
  assert.equal(h.handlers.size,0);
});
test('pairing, revoking and stopping use explicit native action; canceled Pair keeps draft',async()=>{
  const h=peerHarness(true);await h.refresh();
  assert.equal(h.element('#dkaiPeerSelectedFingerprint').value,'fp');
  h.element('#dkaiPeerCard').value='peer card';
  assert.equal(h.requests.length,2);
  await h.click('Pair');
  assert.deepEqual(h.requests.at(-1),{action:'pair',card:'peer card'});
  // Native can return unchanged book on Cancel.
  assert.equal(h.element('#dkaiPeerCard').value,'peer card');
  await h.click('Revoke');
  assert.deepEqual(h.requests.at(-1),{action:'revoke',peer:'peer',fingerprint:'fp',revision:3});
  await h.click('Stop');
  assert.deepEqual(h.requests.at(-1),{action:'stop'});
});

test('independent scoped MCP is disabled by default when unavailable',async()=>{
  const h=peerHarness(true);await h.refresh();
  for(const name of ['Start','Stop','Connect','Disconnect','Copy','Port'])assert.equal(h.element('#dkaiPeerMcp'+name).disabled,true);
  await h.click('McpStart');await h.click('McpConnect');await h.click('McpCopy');
  assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
});
test('only explicit status-scope actions use selected pairing, independent port and client config',async()=>{
  const h=peerHarness(true,true,true);
  await h.refresh();
  assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
  assert.equal(h.element('#dkaiPeerMcpStart').disabled,false);
  assert.equal(h.element('#dkaiPeerMcpConnect').disabled,true);
  assert.equal(h.element('#dkaiPeerMcpPort').value,'8769');
  const scope={peer:'peer',fingerprint:'fp',revision:3,index:5,address:'192.168.0.2',port:8769};
  await h.click('McpStart');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_start',...scope});
  assert.equal(h.element('#dkaiPeerMcpStart').disabled,true);
  assert.equal(h.element('#dkaiPeerMcpStop').disabled,false);
  h.element('#dkaiPeerTarget').value='192.168.0.3';
  h.element('#dkaiPeerMcpPort').value='8767';
  await h.click('McpConnect');
  assert.equal(h.requests.at(-1).action,'mcp_status');
  h.element('#dkaiPeerMcpPort').value='8769';
  await h.click('McpConnect');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_connect',...scope,target:'192.168.0.3'});
  assert.equal(h.element('#dkaiPeerMcpAddress').value,'http://127.0.0.1:55000/mcp');
  assert.equal(h.copies.length,0);
  await h.click('McpCopy');
  assert.deepEqual(h.requests.at(-1),{action:'mcp_copy'});
  assert.deepEqual(JSON.parse(h.copies[0]),{mcpServers:{'dkts-paired-status':{url:'http://127.0.0.1:55000/mcp',headers:{'x-dkds-token':'synthetic-token-only-copy'}}}});
  assert(!h.messages.some(m=>m.includes('synthetic-token-only-copy')));
  await h.click('McpDisconnect');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_disconnect'});
  assert.equal(h.element('#dkaiPeerMcpAddress').value,'');
  assert.equal(h.element('#dkaiPeerMcpCopy').disabled,true);
  await h.click('McpStop');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_stop'});
  assert.equal(h.element('#dkaiPeerMcpStop').disabled,true);
});


test('status-only native hosts hide purpose selection and never send unsupported context',async()=>{
  const h=peerHarness(true,true,true,false);await h.refresh();
  assert.equal(h.element('#dkaiPeerMcpPurposeField').hidden,true);
  assert.equal(h.element('#dkaiPeerMcpPurpose').disabled,true);
  h.element('#dkaiPeerMcpPurpose').value='current-test'; // a stale renderer draft is discarded
  await h.click('McpStart');
  assert.equal(h.requests.at(-2).action,'mcp_start');
  assert.equal(h.requests.at(-2).purpose,undefined);
  assert.equal(h.element('#dkaiPeerMcpPurpose').value,'status');
  assert(h.messages.includes('开放 MCP 状态'));
  assert(h.messages.includes('连接对方 MCP'));
});
test('current-test purpose is explicit, independent, and copies the actual connected scope',async()=>{
  const h=peerHarness(true,true,true,true);await h.refresh();
  const selector=h.element('#dkaiPeerMcpPurpose');
  assert.equal(h.element('#dkaiPeerMcpPurposeField').hidden,false);
  assert.equal(selector.value,'status');
  assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
  selector.value='current-test';h.handlers.get('dkaiPeerMcpPurposechange')();
  assert(h.messages.includes('开放当前测试 MCP'));
  assert(h.messages.includes('连接当前测试 MCP'));
  assert.equal(h.requests.length,2); // selection never opens or connects
  await h.click('McpStart');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_start',peer:'peer',fingerprint:'fp',revision:3,index:5,address:'192.168.0.2',port:8769,purpose:'current-test'});
  assert(h.messages.some(m=>m.startsWith('已开放 · 当前测试')));
  h.element('#dkaiPeerTarget').value='192.168.0.3';
  await h.click('McpConnect');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_connect',peer:'peer',fingerprint:'fp',revision:3,index:5,address:'192.168.0.2',port:8769,purpose:'current-test',target:'192.168.0.3'});
  assert(h.messages.some(m=>m.startsWith('对方：当前测试')));
  selector.value='status';h.handlers.get('dkaiPeerMcpPurposechange')();
  await h.click('McpCopy'); // switching the draft does not relabel the existing authorized channel
  assert.deepEqual(JSON.parse(h.copies[0]),{mcpServers:{'dkts-paired-current-test':{url:'http://127.0.0.1:55000/mcp',headers:{'x-dkds-token':'synthetic-token-only-copy'}}}});
  assert(!h.messages.some(m=>m.includes('synthetic-token-only-copy')));
  await h.click('McpDisconnect');await h.click('McpStop');
  assert.equal(h.element('#dkaiPeerMcpCopy').disabled,true);
});


test('selected-routine synthetic scope cannot appear or dispatch on normal native hosts',async()=>{
  const h=peerHarness(true,true,true,true,false);await h.refresh();
  const scope=h.element('#dkaiPeerMcpPurpose');
  assert.deepEqual([...scope.options].map(o=>o.value),['status','current-test']);
  scope.value='selected-routine'; // simulated stale or injected renderer draft
  await h.click('McpStart');
  assert.equal(scope.value,'status');
  assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
  assert(!h.messages.includes('开放选定流程 MCP'));
});
test('explicit synthetic selected-routine action carries only exact scope; config follows actual session',async()=>{
  const h=peerHarness(true,true,true,true,true);await h.refresh();
  const scope=h.element('#dkaiPeerMcpPurpose');
  assert.equal(scope.value,'status');
  assert.deepEqual([...scope.options].map(o=>o.value),['status','current-test','selected-routine']);
  assert.equal(scope.options[2].textContent,'选定流程控制（合成验收）');
  scope.value='selected-routine';h.handlers.get('dkaiPeerMcpPurposechange')();
  assert(h.messages.includes('开放选定流程 MCP'));assert(h.messages.includes('连接选定流程 MCP'));
  assert(h.messages.some(m=>m.includes('不连接或操作真实仪器')));
  assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
  await h.click('McpStart');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_start',peer:'peer',fingerprint:'fp',revision:3,index:5,address:'192.168.0.2',port:8769,purpose:'selected-routine'});
  assert(h.messages.some(m=>m.startsWith('已开放 · 选定流程（合成验收）')));
  h.element('#dkaiPeerTarget').value='192.168.0.3';await h.click('McpConnect');
  assert.deepEqual(h.requests.at(-2),{action:'mcp_connect',peer:'peer',fingerprint:'fp',revision:3,index:5,address:'192.168.0.2',port:8769,purpose:'selected-routine',target:'192.168.0.3'});
  assert(h.messages.some(m=>m.startsWith('对方：选定流程（合成验收）')));
  scope.value='status';h.handlers.get('dkaiPeerMcpPurposechange')();
  await h.click('McpCopy');
  assert.deepEqual(JSON.parse(h.copies[0]),{mcpServers:{'dkts-paired-selected-routine':{url:'http://127.0.0.1:55000/mcp',headers:{'x-dkds-token':'synthetic-token-only-copy'}}}});
  assert(!h.messages.some(m=>m.includes('synthetic-token-only-copy')));
  await h.click('McpDisconnect');await h.click('McpStop');
  assert.equal(h.element('#dkaiPeerMcpCopy').disabled,true);
});
test('synthetic-only native host does not advertise unsupported current-test purpose',async()=>{
  const h=peerHarness(true,true,true,false,true);await h.refresh();
  const scope=h.element('#dkaiPeerMcpPurpose');
  assert.deepEqual([...scope.options].map(o=>o.value),['status','selected-routine']);
  assert.equal(scope.value,'status');
  assert.equal(h.element('#dkaiPeerMcpPurposeField').hidden,false);
});
const diagnosis=(state='pending',stage='terminal-archive-pending',overrides={})=>({
 schema:1,state,stage,counts:{pending:state==='pending'?1:0,archived:state==='pending'||state==='ready'?2:0},
 currentProjectMatch:state==='pending'?false:null,runLinked:state==='pending'?true:null,...overrides
});
function selectPurpose(h,value){h.element('#dkaiPeerMcpPurpose').value=value;h.handlers.get('dkaiPeerMcpPurposechange')();}
function recoveryHost(){const h=peerHarness(true,true,true,true,true);Object.assign(h.mcp,{runControlProduct:true,runControlRecoverySupported:true,runControlProviderAvailable:true});return h;}
test('recovery is default off; only explicit true product recovery feature and selected-routine scope can diagnose',async()=>{
 for(const flags of [
  {runControlProduct:false,runControlRecoverySupported:true},
  {runControlProduct:true}, {runControlProduct:true,runControlRecoverySupported:false},
  {runControlProduct:true,runControlRecoverySupported:true,runControlSupported:false},
 ]){
  const h=peerHarness(true,true,true,true,true);Object.assign(h.mcp,flags);await h.refresh();
  selectPurpose(h,'selected-routine');assert.equal(h.element('#dkaiPeerMcpRecoveryRow').hidden,true);
  assert.equal(h.element('#dkaiPeerMcpRecovery').disabled,true);await h.click('McpRecovery');
  assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
 }
 const h=recoveryHost();await h.refresh();const row=h.element('#dkaiPeerMcpRecoveryRow');
 assert.equal(row.hidden,true);await h.click('McpRecovery');
 selectPurpose(h,'current-test');assert.equal(row.hidden,true);await h.click('McpRecovery');
 selectPurpose(h,'selected-routine');assert.equal(row.hidden,false);
 assert.equal(h.element('#dkaiPeerMcpRecovery').disabled,false);
 assert.deepEqual(h.requests,[{action:'status'},{action:'mcp_status'}]);
});
test('native start rejection offers same-settings explicit read-only diagnosis; no automatic scan or start retry',async()=>{
 const h=recoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.failStart=true;await h.click('McpStart');
 assert(h.messages.some(x=>x.includes('可查看恢复诊断')));
 assert(!h.messages.some(x=>x.includes('private native detail')));
 assert.equal(h.requests.filter(x=>x.action==='mcp_run_recovery').length,0);
 const scopeBefore=h.requests.slice();h.fixture.recovery=diagnosis();await h.click('McpRecovery');
 assert.deepEqual(h.requests,[...scopeBefore,{action:'mcp_run_recovery'}]);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'终态等待原工程归档 · 1 条待处理 · 当前工程不匹配');
 assert.equal(h.element('#dkaiPeerMcpPurpose').value,'selected-routine');assert.equal(h.element('#dkaiPeerDevice').value,'0');
 assert.equal(h.requests.filter(x=>x.action==='mcp_start').length,1);
 selectPurpose(h,'status');assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'');
 assert.equal(h.element('#dkaiPeerMcpRecoveryRow').hidden,true);
});
test('bounded native stages and states get concise local labels only, no raw run identity',async()=>{
 const h=recoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 for(const [value,expected] of [
  [diagnosis('none',null),'无未完成的恢复记录'],
  [diagnosis('ready',null),'无待恢复流程 · 可重新申请授权'],
  [diagnosis('ready',null,{counts:{pending:0,archived:0}}),'无待恢复流程 · 可重新申请授权'],
  [diagnosis('busy',null),'本机流程正在处理'],
  [diagnosis('unavailable',null),'恢复诊断暂不可用'],
  [diagnosis('pending','unclaimed-reservation',{runLinked:false,currentProjectMatch:true}),'有未领取的启动预约 · 1 条待处理 · 当前工程匹配'],
  [diagnosis('pending','committed-uncertain',{runLinked:false,currentProjectMatch:null}),'启动提交状态待核对 · 1 条待处理 · 工程尚未核对'],
  [diagnosis('pending','bound-uncertain'),'运行结果待核对 · 1 条待处理 · 当前工程不匹配'],
  [diagnosis('pending','shutdown-blocked',{runLinked:null}),'关断状态待确认 · 1 条待处理 · 当前工程不匹配'],
 ]){
  h.fixture.recovery=value;const before=h.requests.length;await h.click('McpRecovery');
  assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recovery'}]);
  assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,expected);
 }
});
test('malformed, unbounded, private, ambiguous or unavailable recovery responses fail closed without leaking payload',async()=>{
 const h=recoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 for(const bad of [
  {...diagnosis(),runToken:'private-token'},
  {...diagnosis(),counts:{pending:1,archived:2,rawPath:'private-path'}},
  {...diagnosis(),schema:2},
  {...diagnosis(),counts:{pending:2,archived:0}},
  {...diagnosis(),counts:{pending:1,archived:4294967296}},
  {...diagnosis(),stage:'private-remote-name'},
  {...diagnosis(),currentProjectMatch:'file://private-path'},
  {...diagnosis(),runLinked:null},
  diagnosis('pending','unclaimed-reservation',{runLinked:true}),
  diagnosis('busy',null,{counts:{pending:1,archived:0}}),
  diagnosis('ready',null,{currentProjectMatch:true}),
  diagnosis('ready',null,{runLinked:false}),
  diagnosis('none',null,{counts:{pending:0,archived:1}}),
  new Error('private filesystem detail'),
 ]){
  h.fixture.recovery=bad;const before=h.requests.length;await h.click('McpRecovery');
  assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recovery'}]);
  assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'恢复诊断暂不可用');
 }
 assert(!h.messages.some(x=>/private-token|private-path|private-remote-name|private filesystem detail/.test(x)));
});

const unclaimed=()=>diagnosis('pending','unclaimed-reservation',{currentProjectMatch:true,runLinked:false});
function retirementHost(){const h=recoveryHost();h.mcp.runControlRetireUnclaimedSupported=true;return h;}
test('retirement UI requires explicit capability and an exact unique unlinked unclaimed matching reservation',async()=>{
 const h=retirementHost();await h.refresh();const button=h.element('#dkaiPeerMcpRetireUnclaimed');
 assert.equal(button.hidden,true);await h.click('McpRetireUnclaimed');
 selectPurpose(h,'selected-routine');await h.click('McpRetireUnclaimed');
 assert.equal(button.hidden,true);
 for(const value of [
   {...unclaimed(),rawPath:'private-path'}, {...unclaimed(),counts:{pending:2,archived:0}},
   {...unclaimed(),currentProjectMatch:false},{...unclaimed(),currentProjectMatch:null},{...unclaimed(),runLinked:true},
   diagnosis('pending','committed-uncertain',{currentProjectMatch:true,runLinked:false}),
   diagnosis('pending','bound-uncertain',{currentProjectMatch:true}),
   diagnosis('pending','terminal-archive-pending',{currentProjectMatch:true}),
   diagnosis('pending','shutdown-blocked',{currentProjectMatch:true,runLinked:null}),
   diagnosis('ready',null),
 ]) {
   h.fixture.recovery=value;await h.click('McpRecovery');
   assert.equal(button.hidden,true);assert.equal(button.disabled,true);await h.click('McpRetireUnclaimed');
 }
 h.fixture.recovery=unclaimed();await h.click('McpRecovery');
 assert.equal(button.hidden,false);assert.equal(button.disabled,false);
 await h.click('McpRetireUnclaimed',{isTrusted:false});await h.click('McpRetireUnclaimed',{});
 assert.equal(h.requests.filter(x=>x.action==='mcp_run_retire_unclaimed').length,0);
 const legacy=recoveryHost();await legacy.refresh();selectPurpose(legacy,'selected-routine');
 legacy.fixture.recovery=unclaimed();await legacy.click('McpRecovery');
 assert.equal(legacy.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);await legacy.click('McpRetireUnclaimed');
 assert.equal(legacy.requests.filter(x=>x.action==='mcp_run_retire_unclaimed').length,0);
});
test('one trusted local retirement request, one fresh diagnosis; no repeat, startup, scope or network payload',async()=>{
 const h=retirementHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.recovery=unclaimed();await h.click('McpRecovery');const before=h.requests.length;
 let resolve;
 h.fixture.retire=()=>new Promise(r=>{resolve=r;});
 const click=h.click('McpRetireUnclaimed');await h.click('McpRetireUnclaimed');
 assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_retire_unclaimed'}]);
 h.fixture.recovery=diagnosis('ready',null);resolve(h.fixture.recovery);await click;await new Promise(setImmediate);
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_retire_unclaimed'},{action:'mcp_run_recovery'}]);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'无待恢复流程 · 可重新申请授权');
 assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);await h.click('McpRetireUnclaimed');
 assert.equal(h.requests.length,before+2);
});
test('native refusal, malformed response and stale diagnostic never re-enable or repeat retirement',async()=>{
 const h=retirementHost();await h.refresh();selectPurpose(h,'selected-routine');
 for(const rejected of [new Error('private reservation'),unclaimed(),{...diagnosis('ready',null),token:'private-token'}]){
   h.fixture.recovery=unclaimed();await h.click('McpRecovery');const before=h.requests.length;
   h.fixture.retire=rejected;await h.click('McpRetireUnclaimed');
   assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'未结束预约，请重新诊断');
   assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);await h.click('McpRetireUnclaimed');
   assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_retire_unclaimed'}]);
 }
 assert(!h.messages.some(x=>/private reservation|private-token/.test(x)));
 h.fixture.recovery=unclaimed();await h.click('McpRecovery');
 selectPurpose(h,'status');selectPurpose(h,'selected-routine');
 await h.click('McpRetireUnclaimed');assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);
 h.fixture.recovery=unclaimed();await h.click('McpRecovery');await h.click('Refresh');
 assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);
});
test('delayed diagnostic and delayed retirement results are discarded after scope invalidation',async()=>{
 const h=retirementHost();await h.refresh();selectPurpose(h,'selected-routine');
 let resolve;
 h.fixture.recovery=new Promise(r=>{resolve=r;});const pending=h.click('McpRecovery');
 selectPurpose(h,'status');selectPurpose(h,'selected-routine');resolve(unclaimed());await pending;await new Promise(setImmediate);
 assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'');
 h.fixture.recovery=unclaimed();await h.click('McpRecovery');
 h.fixture.retire=()=>new Promise(r=>{resolve=r;});const before=h.requests.length;
 const retiring=h.click('McpRetireUnclaimed');selectPurpose(h,'current-test');selectPurpose(h,'selected-routine');
 resolve(diagnosis('ready',null));await retiring;await new Promise(setImmediate);
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_retire_unclaimed'}]);
 assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'');
});

test('confirmed retirement with a failed refresh is not misreported as failure or retried',async()=>{
 const h=retirementHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.recovery=unclaimed();await h.click('McpRecovery');
 h.fixture.retire=()=>{h.fixture.recovery=new Error('refresh unavailable');return diagnosis('ready',null);};
 const before=h.requests.length;await h.click('McpRetireUnclaimed');await h.click('McpRetireUnclaimed');
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_retire_unclaimed'},{action:'mcp_run_recovery'}]);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'预约已结束，诊断暂不可用');
 assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);
});

const archiveDiagnosis=(stage='terminal-archive-pending',overrides={})=>diagnosis('pending',stage,{currentProjectMatch:true,runLinked:true,archiveRecoveryEligible:true,...overrides});
function archiveRecoveryHost(){const h=retirementHost();h.mcp.runControlVerifiedArchiveRecoverySupported=true;return h;}
const archiveButton=h=>h.element('#dkaiPeerMcpRecoverArchive');
const cancelArchiveButton=h=>h.element('#dkaiPeerMcpCancelArchiveRecovery');
test('archive recovery needs exact extended diagnosis eligibility, capability, matching linked original and supported stages',async()=>{
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 assert.equal(archiveButton(h).hidden,true);assert.equal(cancelArchiveButton(h).hidden,true);
 await h.click('McpRecoverArchive');await h.click('McpCancelArchiveRecovery');
 for(const bad of [
  diagnosis('pending','terminal-archive-pending',{currentProjectMatch:true,runLinked:true}), // old native has no safe witness
  archiveDiagnosis('terminal-archive-pending',{archiveRecoveryEligible:false}), // unknown or failed shutdown
  archiveDiagnosis('terminal-archive-pending',{archiveRecoveryEligible:'true'}),
  archiveDiagnosis('terminal-archive-pending',{archiveRecoveryEligible:true,rawPath:'private-path'}),
  archiveDiagnosis('terminal-archive-pending',{counts:{pending:2,archived:0}}),
  archiveDiagnosis('terminal-archive-pending',{currentProjectMatch:false}),
  archiveDiagnosis('terminal-archive-pending',{currentProjectMatch:null}),
  archiveDiagnosis('terminal-archive-pending',{runLinked:false}),
  archiveDiagnosis('shutdown-blocked'),
  archiveDiagnosis('unclaimed-reservation',{runLinked:false}),
  diagnosis('ready',null,{archiveRecoveryEligible:true})
 ]){
   h.fixture.recovery=bad;await h.click('McpRecovery');
   assert.equal(archiveButton(h).hidden,true);assert.equal(archiveButton(h).disabled,true);
   assert.equal(cancelArchiveButton(h).hidden,true);await h.click('McpRecoverArchive');
 }
 h.fixture.recovery={...unclaimed(),archiveRecoveryEligible:false};await h.click('McpRecovery');
 assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,false);assert.equal(archiveButton(h).hidden,true);
 for(const stage of ['committed-uncertain','bound-uncertain','terminal-archive-pending']){
   h.fixture.recovery=archiveDiagnosis(stage);await h.click('McpRecovery');
   assert.equal(archiveButton(h).hidden,false);assert.equal(archiveButton(h).disabled,false);
   assert.equal(h.element('#dkaiPeerMcpRetireUnclaimed').hidden,true);
   await h.click('McpRecoverArchive',{isTrusted:false});await h.click('McpRecoverArchive',{});
 }
 assert.equal(h.requests.filter(x=>x.action==='mcp_run_recover_archive').length,0);
 assert(!h.messages.some(x=>x.includes('private-path')));
 const older=retirementHost();await older.refresh();selectPurpose(older,'selected-routine');
 older.fixture.recovery=archiveDiagnosis();await older.click('McpRecovery');
 assert.equal(archiveButton(older).hidden,true);await older.click('McpRecoverArchive');
 assert.equal(older.requests.filter(x=>x.action==='mcp_run_recover_archive').length,0);
});
test('successful native archive recovery sends only one exact local request and fresh diagnosis; no other action or retry',async()=>{
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');const before=h.requests.length;
 let complete;
 h.fixture.archive=()=>new Promise(r=>{complete=r;});
 const current=h.click('McpRecoverArchive');await h.click('McpRecoverArchive');
 assert.equal(archiveButton(h).hidden,true);assert.equal(cancelArchiveButton(h).hidden,false);
 assert.equal(h.element('#dkaiPeerMcpRecovery').disabled,true);
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recover_archive'}]);
 h.fixture.recovery=diagnosis('ready',null,{archiveRecoveryEligible:false});
 complete(h.fixture.recovery);await current;await new Promise(setImmediate);
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recover_archive'},{action:'mcp_run_recovery'}]);
 assert.equal(cancelArchiveButton(h).hidden,true);assert.equal(archiveButton(h).hidden,true);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'无待恢复流程 · 可重新申请授权');
 await h.click('McpCancelArchiveRecovery');await h.click('McpRecoverArchive');assert.equal(h.requests.length,before+2);
});
test('cancellation bypasses an outstanding runHot, exact one trusted request; main controls stay locked until native verification settles',async()=>{
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');
 h.fixture.exclusiveHot=true;
 let fail;h.fixture.archive=()=>new Promise((_r,j)=>{fail=j;});h.fixture.cancelArchive={cancelled:true};
 const before=h.requests.length;await h.click('McpRecoverArchive');
 await h.click('McpCancelArchiveRecovery',{isTrusted:false});
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recover_archive'}]);
 await h.click('McpCancelArchiveRecovery');await h.click('McpCancelArchiveRecovery');await h.click('McpRecovery');await h.click('McpStart');
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recover_archive'},{action:'mcp_run_cancel_archive_recovery'}]);
 assert.equal(cancelArchiveButton(h).disabled,true);assert.equal(h.element('#dkaiPeerMcpRecovery').disabled,true);
 fail(Error('private verifier details'));await new Promise(setImmediate);
 assert.equal(h.element('#dkaiPeerMcpRecovery').disabled,false);assert.equal(cancelArchiveButton(h).hidden,true);assert.equal(archiveButton(h).hidden,true);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'已取消核实，请重新诊断');
 assert(!h.messages.some(x=>x.includes('private verifier details')));
});
test('late cancellation acknowledgement cannot unlock another operation or undo already verified recovery',async()=>{
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');
 let done,cancelDone;h.fixture.archive=()=>new Promise(r=>{done=r;});h.fixture.cancelArchive=()=>new Promise(r=>{cancelDone=r;});
 const before=h.requests.length;await h.click('McpRecoverArchive');await h.click('McpCancelArchiveRecovery');
 h.fixture.recovery=diagnosis('ready',null,{archiveRecoveryEligible:false});done(h.fixture.recovery);await new Promise(setImmediate);
 assert.equal(h.element('#dkaiPeerMcpRecovery').disabled,true);assert.equal(cancelArchiveButton(h).hidden,true);
 await h.click('McpRecovery');assert.equal(h.requests.length,before+2);
 cancelDone({cancelled:false});await new Promise(setImmediate);
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recover_archive'},{action:'mcp_run_cancel_archive_recovery'},{action:'mcp_run_recovery'}]);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'无待恢复流程 · 可重新申请授权');
 assert.equal(h.element('#dkaiPeerMcpRecovery').disabled,false);
});
test('archive rejection, cancellation refusal/malformed ack and stale scope results fail closed without misleading success',async()=>{
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 for(const rejection of [new Error('private archive'),archiveDiagnosis(),{...diagnosis('ready',null),token:'private-token'}]){
   h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');h.fixture.archive=rejection;
   const before=h.requests.length;await h.click('McpRecoverArchive');
   assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recover_archive'}]);
   assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'未结束恢复，请重新诊断');
   assert.equal(archiveButton(h).hidden,true);assert.equal(cancelArchiveButton(h).hidden,true);
 }
 for(const refusal of [new Error('private cancellation'),{cancelled:true,rawPath:'private-path'},{cancelled:false}]){
  h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');let fail;
  h.fixture.archive=()=>new Promise((_r,j)=>{fail=j;});h.fixture.cancelArchive=refusal;
  await h.click('McpRecoverArchive');await h.click('McpCancelArchiveRecovery');
  assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'无法取消，正在等待核实结果…');
  fail(Error('archive refusal'));await new Promise(setImmediate);
  assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'未结束恢复，请重新诊断');
 }
 h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');let done;
 h.fixture.archive=()=>new Promise(r=>{done=r;});const before=h.requests.length;
 await h.click('McpRecoverArchive');selectPurpose(h,'status');selectPurpose(h,'selected-routine');
 await h.click('McpCancelArchiveRecovery');done(diagnosis('ready',null));await new Promise(setImmediate);
 assert.deepEqual(h.requests.slice(before),[{action:'mcp_run_recover_archive'}]);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'');assert.equal(archiveButton(h).hidden,true);assert.equal(cancelArchiveButton(h).hidden,true);
 assert(!h.messages.some(x=>/private archive|private-token|private cancellation|private-path/.test(x)));
});
test('native ready followed by failed diagnostic refresh reports completed recovery, not a false failure',async()=>{
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');
 h.fixture.archive=()=>{h.fixture.recovery=new Error('local refresh failed');return diagnosis('ready',null,{archiveRecoveryEligible:false});};
 await h.click('McpRecoverArchive');
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,'恢复已结束，诊断暂不可用');
 assert.equal(archiveButton(h).hidden,true);assert.equal(cancelArchiveButton(h).hidden,true);
});

test('stable ordinary connectivity refresh preserves exact diagnosis without a new read-only scan',async()=>{
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');
 const before=h.requests.length,text=h.element('#dkaiPeerMcpRecoveryState').textContent;
 assert.equal(archiveButton(h).hidden,false);
 for(let i=0;i<3;i++)await h.refresh();
 assert.deepEqual(h.requests.slice(before),Array.from({length:3},()=>[{action:'status'},{action:'mcp_status'}]).flat());
 assert.equal(archiveButton(h).hidden,false);assert.equal(archiveButton(h).disabled,false);
 assert.equal(h.element('#dkaiPeerMcpRecoveryState').textContent,text);
});
test('passive state changes and real project generation event invalidate old diagnosis; no stale operation',async()=>{
 for(const change of [
  h=>{h.mcp.runControlVerifiedArchiveRecoverySupported=false;},h=>{h.mcp.runControlRecoverySupported=false;},
  h=>{h.mcp.serving={peer:'peer',address:'192.168.0.2:8769',purpose:'status'};},
  h=>{h.mcp.runControlProviderAvailable=false;},h=>{h.fixture.failStatus=true;},
  h=>{h.fixture.scopeEpoch++;},
 ]){
  const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');
  change(h);await h.refresh();assert.equal(archiveButton(h).hidden,true);await h.click('McpRecoverArchive');
  assert(!h.requests.some(x=>x.action==='mcp_run_recover_archive'));
 }
 const h=archiveRecoveryHost();await h.refresh();selectPurpose(h,'selected-routine');
 h.fixture.recovery=archiveDiagnosis();await h.click('McpRecovery');
 h.handlers.get('windowdkds:project-changed')(); // same mount event does not clear
 assert.equal(archiveButton(h).hidden,false);
 h.fixture.scopeEpoch++;h.handlers.get('windowdkds:project-changed')();
 assert.equal(archiveButton(h).hidden,true);
 await h.click('McpRecoverArchive');assert(!h.requests.some(x=>x.action==='mcp_run_recover_archive'));
 h.fixture.scopeAvailable=false;await h.click('McpRecovery');assert.equal(archiveButton(h).hidden,true);
});
