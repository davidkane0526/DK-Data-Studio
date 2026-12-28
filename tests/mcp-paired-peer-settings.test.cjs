'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require.resolve('../src/plugins/connectivity-center/agent-settings.js'),'utf8');
function peerHarness(nativeCredentials,supported=true,scopedSupported=false){
  // Include the actual markup constant used by the lazy mounting path.
  const peerSource=src.slice(src.indexOf('  const peerMarkup='),src.indexOf('  function mcpPresentation('));
  const mount=vm.runInNewContext(peerSource+'\nmountPeer');
  const elements=new Map(),handlers=new Map(),requests=[],messages=[],lookups=[],copies=[];
  const mcp={supported:scopedSupported,providerAvailable:true,serving:null,client:null};
  const el=id=>({id,value:id==='dkaiPeerMcpPort'?'8769':'',hidden:false,classList:{toggle(_,v){},remove(){}},replaceChildren(){this.value='';},ownerDocument:{createElement:()=>({})},setAttribute(){}});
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
    },setText:(_,s)=>messages.push(s),runHot:async f=>f(),copyText:async v=>copies.push(v),
    connectivity:{mcp:{nativeCredentials,pairedPeer:async request=>{
      requests.push(JSON.parse(JSON.stringify(request)));
      if(request.action.startsWith('mcp_')){
        if(request.action==='mcp_start')mcp.serving={peer:request.peer,address:request.address+':'+request.port};
        if(request.action==='mcp_connect')mcp.client={peer:request.peer,target:request.target,address:'http://127.0.0.1:55000/mcp'};
        if(request.action==='mcp_stop')mcp.serving=null;
        if(request.action==='mcp_disconnect')mcp.client=null;
        if(request.action==='mcp_copy')return {url:mcp.client.address,token:'synthetic-token-only-copy'};
        return {...mcp};
      }
      if(request.action==='query')return {version:[0,8,259],connected:false};
      if(!supported)return {supported:false};
      return {supported:true,initialized:true,revision:3,peers:[{id:'peer',fingerprint:'fp'}],interfaces:[{index:5,address:'192.168.0.2'}],providerAvailable:true,running:true,address:'192.168.0.2:8767',activePeer:'peer'};
    }}}});
  const click=async id=>{
    const handler=handlers.get('dkaiPeer'+id+'click');
    assert.equal(typeof handler,'function','control must have mounted: '+id);
    handler();await new Promise(setImmediate);
  };
  async function query(target, port){
    element('#dkaiPeerTarget').value=target;
    element('#dkaiPeerPort').value=port;
    await click('Query');
  }
  return {refresh,query,requests,messages,handlers,click,element,lookups,copies,mcp, mounted:()=>mounted};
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
