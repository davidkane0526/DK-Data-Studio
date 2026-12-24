'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require.resolve('../src/plugins/connectivity-center/agent-settings.js'),'utf8');
function peerHarness(nativeCredentials,supported=true){
  // Include the actual markup constant used by the lazy mounting path.
  const peerSource=src.slice(src.indexOf('  const peerMarkup='),src.indexOf('  function mcpPresentation('));
  const mount=vm.runInNewContext(peerSource+'\nmountPeer');
  const elements=new Map(),handlers=new Map(),requests=[],messages=[],lookups=[];
  const el=id=>({id,value:'',classList:{toggle(){},remove(){}},replaceChildren(){this.value='';},ownerDocument:{createElement:()=>({})},setAttribute(){}});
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
    },setText:(_,s)=>messages.push(s),runHot:async f=>f(),copyText:async()=>{},
    connectivity:{mcp:{nativeCredentials,pairedPeer:async request=>{
      requests.push(JSON.parse(JSON.stringify(request)));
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
  return {refresh,query,requests,messages,handlers,click,element,lookups, mounted:()=>mounted};
}
test('native opening queries capabilities only; an explicit query carries only selected scope',async()=>{
  const h=peerHarness(true);
  await h.refresh();
  assert.equal(h.mounted(),1);
  assert.deepEqual(h.requests,[{action:'status'}]);
  await h.query('192.168.0.3','8766');
  assert.equal(h.requests.length,1);
  await h.query('192.168.0.3','8767');
  assert.deepEqual(h.requests[1],{action:'query',peer:'peer',fingerprint:'fp',revision:3,index:5,address:'192.168.0.2',port:8767,target:'192.168.0.3'});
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
  assert.equal(h.requests.length,1);
  await h.click('Pair');
  assert.deepEqual(h.requests.at(-1),{action:'pair',card:'peer card'});
  // Native can return unchanged book on Cancel.
  assert.equal(h.element('#dkaiPeerCard').value,'peer card');
  await h.click('Revoke');
  assert.deepEqual(h.requests.at(-1),{action:'revoke',peer:'peer',fingerprint:'fp',revision:3});
  await h.click('Stop');
  assert.deepEqual(h.requests.at(-1),{action:'stop'});
});
