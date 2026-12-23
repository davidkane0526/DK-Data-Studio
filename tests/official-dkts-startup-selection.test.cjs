'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {create,ID}=require('../desktop/main-modules/official-dkts-startup-selection');
const pkg=(version,body='signed')=>({manifest:{id:ID,version},files:{'plugin.js':body}}),signed=p=>({revision:{id:ID,version:p.manifest.version},bytes:Buffer.from(JSON.stringify(p))}),reader=b=>JSON.parse(b.toString());
test('native signed selection preserves effective newer or same-version differing legacy package, never silently replaces user plugin',()=>{
 for(const [legacy,expected,mode] of [[{state:'valid',pkg:pkg('0.8.266','legacy')},'0.8.266','legacy-active'],[{state:'valid',pkg:pkg('0.8.265','legacy')},'0.8.265','legacy-active'],[{state:'valid',pkg:pkg('0.8.265')},'0.8.265','signed'],[{state:'valid',pkg:pkg('0.8.263','old')},'0.8.265','signed'],[{state:'unverified'},'0.8.265','legacy-unverified']]){
 const p=create({baselineVersion:'0.8.264',signedSelection:signed(pkg('0.8.265')),legacy,readPackage:reader,writer:true});
 assert.equal(p.mode(),mode);assert.equal(p.current().manifest.version,expected);assert.equal(p.preserveLegacy,true);assert.equal(p.writer,mode==='signed');
 assert.equal(p.blockUnsigned(),mode==='signed');if(mode==='legacy-active')assert.equal(p.current().files['plugin.js'],'legacy');
 }
});
test('signed selection only changes in exact writer publication, secondary remains pinned, baseline is not duplicate override',()=>{
 const baseline=pkg('0.8.264'),next=pkg('0.8.265'),legacy={state:'absent'};
 const opts={baselineVersion:'0.8.264',signedSelection:signed(baseline),legacy,readPackage:reader};
 const p=create({...opts,writer:true}),secondary=create({...opts,writer:false});
 assert.equal(p.selectedOverride(),null);assert.equal(p.publish(pkg('0.8.265','wrong'),signed(next)),false);
 assert.equal(p.publish(next,signed(next)),true);assert.equal(p.selectedOverride().manifest.version,'0.8.265');
 assert.equal(secondary.publish(next,signed(next)),false);assert.equal(secondary.selectedOverride(),null);
 assert.equal(secondary.blockUnsigned(),true);
});

test('historical lower signed version is recovery-only writer, never an ordinary downgrade or shadowed by legacy',()=>{
 const old=pkg('0.8.264'),legacy={state:'valid',pkg:pkg('0.8.267','legacy')},opts={baselineVersion:'0.8.266',signedSelection:{...signed(old),recoveryRequired:true},legacy,readPackage:reader};
 const recovery=create({...opts,writer:true});assert.equal(recovery.mode(),'signed');assert.equal(recovery.selectedOverride().manifest.version,'0.8.264');assert.equal(recovery.preserveLegacy,true);
 assert.throws(()=>create({...opts,writer:false}),/historical recovery owner unavailable/);
 assert.throws(()=>create({...opts,signedSelection:signed(old),writer:true}),/historical recovery owner unavailable/);
});
