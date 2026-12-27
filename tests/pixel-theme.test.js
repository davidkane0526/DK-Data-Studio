'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const C=require('../sdk/theme-contract');
const dir=path.join(__dirname,'..','src','plugins','pixel-theme');
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'plugin.json'),'utf8'));
const source=fs.readFileSync(path.join(dir,'plugin.js'),'utf8');
function contrast(a,b){
  function lum(h){const [r,g,b]=h.slice(1).match(/../g).map(n=>parseInt(n,16)/255).map(n=>n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4);return 0.2126*r+0.7152*g+0.0722*b;}
  const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
(async()=>{
  let definition,activate;vm.runInNewContext(source,{DKDSPlugins:{define(m,f){definition=m;activate=f;}}});
  assert.deepEqual(JSON.parse(JSON.stringify(definition)),manifest);assert.equal(manifest.name,'Pixel');
  assert.equal(manifest.id,'com.dkds.theme.pixel');assert.deepEqual(manifest.capabilities,['ui.theme']);
  for(let flags=0;flags<4;flags++){
    let profile,registrations=0,disposals=0;
    const provider=await activate({manifest,ui:{theme:{
      supports:k=>(k==='contract.appearance.components.treeRow'&&Boolean(flags&1))||(k==='contract.appearance.role-depth'&&Boolean(flags&2)),
      register(id,spec){assert.equal(id,'default');registrations++;profile=C.validateProfile(spec);return {dispose(){disposals++;}};}
    }}});
    assert.equal(registrations,1);
    const {tokens:t,appearance:{components:c,roles},scientific}=C.resolveProfile(profile,'light'),dark=C.resolveProfile(profile,'dark');
    assert.equal(c.toolbarAction.surface,'#FF96D1');assert.equal(c.toolbarAction.variants.quiet.surface,'#FFE7A2');
    assert.equal(c.toolbarAction.variants.secondary.surface,'#DBCCF3');assert.equal(t.disabledSurface,'#EFE1ED');
    assert.equal(Boolean(c.treeRow),Boolean(flags&1));assert.equal(roles.surface.surface,'#FFFAED');
    for(const [id,part] of Object.entries(c)){
      for(const [name,v] of Object.entries({normal:part,...part.variants})){
        for(const [fg,bg] of [['text','surface'],['text','surfaceHover'],['textActive','surfaceActive'],['textSelected','surfaceSelected']])
          assert.ok(contrast(v[fg],v[bg])>=4.5,id+'/'+name+' '+fg+' on '+bg);
      }
    }
    assert.ok(contrast(t.disabledText,t.disabledSurface)>=4.5);assert.ok(contrast(t.focus,t.surface)>=3);
    assert.deepEqual(scientific.seriesPalette,[]);assert.deepEqual(dark.scientific.seriesPalette,[]);
    assert.deepEqual(dark.tokens,{});assert.deepEqual(dark.appearance,{roles:{},components:{}});
    assert.deepEqual(dark.motion,{});assert.deepEqual(dark.material.base,{});assert.deepEqual(dark.effects,{});
    provider.deactivate();assert.equal(disposals,1);
  }
  const built=require('../scripts/generate-plugin-index').buildPluginIndexSource();
  const rows=built.plugins.filter(p=>p.id===manifest.id);assert.equal(rows.length,1);assert.equal(rows[0].source,'builtin');
  assert.deepEqual(rows[0].styleSources,[]);assert.equal(rows[0].manifest.pluginType,'theme');
  assert.ok(!built.plugins.some(p=>p.id==='com.dkds.theme.control-inspector'));
  console.log('PASS Pixel opt-in, palette / text contrast across 4 capability combinations, independent diagnostic, neutral dark');
})().catch(e=>{console.error(e);process.exitCode=1;});
