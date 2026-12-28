'use strict';
// Opt-in Field widthPolicy (content width between min and max) and density:'compact' (spec §3.4).
// Defaults stay unchanged: a Field without them gets no new attribute, token or rule.
const assert=require('assert'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const {fieldWidthPolicy}=require(path.join(root,'src/core/ui/modules/composition/unit-content-width.js'));
const bad=(raw,pattern)=>assert.throws(()=>fieldWidthPolicy(raw),pattern);

assert.deepStrictEqual({...fieldWidthPolicy({})},{mode:'content',min:undefined,max:undefined});
assert.deepStrictEqual({...fieldWidthPolicy({mode:'content',min:'6ch',max:'14ch'})},{mode:'content',min:'6ch',max:'14ch'});
assert.deepStrictEqual({...fieldWidthPolicy({min:48,max:'120'})},{mode:'content',min:'48px',max:'120px'},'bare numbers are CSS px');
assert.strictEqual(fieldWidthPolicy({min:'2.5em'}).min,'2.5em');
assert.strictEqual(fieldWidthPolicy({min:'80px',max:'10ch'}).max,'10ch','different units are not compared');
bad(null,/object required/);bad([],/object required/);
bad({mode:'fill'},/mode:fill/);
bad({grow:1},/grow belongs to Layout content-row/);
bad({shrink:1},/shrink belongs to Layout content-row/);
bad({preferred:'8ch'},/preferred belongs to Layout content-row/);
bad({width:'10px'},/INVALID: width$/);
bad({min:'10%'},/min:10%/);bad({max:'calc(1px)'},/max:calc/);bad({min:'content'},/min:content/);bad({min:-4},/min:-4/);
bad({max:'5000px'},/max:5000px/);
bad({min:'14ch',max:'6ch'},/min:14ch>max:6ch/);

const foundation=read('src/core/ui/modules/composition/unit-template-foundation.js');
assert.match(foundation,/require\('\.\/unit-content-width'\)/);
assert.match(foundation,/UNIT_FIELD_DENSITY_INVALID/);
assert.match(foundation,/wrap\.dataset\.dkdsFieldDensity='compact'/);
assert.match(foundation,/displaySet\(wrap,'--dkds-field-content-min-width',width\.min\)/,'bounds go through StyleGate');
assert.match(foundation,/displaySet\(wrap,'--dkds-field-content-max-width',width\.max\);wrap\.dataset\.dkdsFieldWidthMax=''/);
assert.match(foundation,/controlOnly field has no wrapper/);
assert.ok(Buffer.byteLength(foundation)<=48*1024,'foundation module stays within 48 KiB');

const css=read('src/styles/structure/sdk-semantic-surfaces.css');
assert.match(css,/\.dkds-field\[data-dkds-field-size="content"\]>\.dkds-field-control\{field-sizing:content;min-width:var\(--dkds-field-content-min-width,4em\)\}/,'the existing content rule is unchanged');
assert.match(css,/\.dkds-field\[data-dkds-field-size="content"\]\[data-dkds-field-width-max\]>\.dkds-field-control\{max-width:var\(--dkds-field-content-max-width\)\}/,'the cap applies only where a max is declared');
const parts=read('src/styles/unit/parts-base.css');
assert.match(parts,/:is\(\[data-dkds-fields="compact"\] \.dkds-compact-field,\.dkds-field\[data-dkds-field-density="compact"\]\)\{\s*min-width:0;gap:3px;--dkds-field-control-min-height:28px;--dkds-field-control-padding-block:3px;\s*--dkds-field-control-padding-inline:6px/,'compact density reuses the Parts compact field values');

const spec=read('src/core/ui/modules/composition/unit-template-spec.js');
assert.match(spec,/'widthPolicy \(content width, min\/max bounds\)','density \(compact\)'/);
const doc=read('sdk/UNIT_TEMPLATES.md');
assert.match(doc,/### Content-width Field and compact density/);
console.log('unit field width ok');

// Spec §3.5 grading: static issues are ERROR and decide ok; a raw control width is a WARNING that
// points to the public widthPolicy and never changes ok.
{
  const {inspectPluginCss}=require(path.join(root,'sdk/visual-contract.js'));
  const r=inspectPluginCss('.p input{width:80px}.q select{max-inline-size:12ch}.r .box{width:10px}');
  assert.strictEqual(r.ok,true,'a width warning does not block');
  assert.deepStrictEqual(r.warnings.map(w=>[w.severity,w.code,w.property]),[['WARNING','PLUGIN_SIZES_CONTROL_WIDTH','width'],['WARNING','PLUGIN_SIZES_CONTROL_WIDTH','max-inline-size']]);
  const e=inspectPluginCss('.q button{height:2px}');
  assert.strictEqual(e.ok,false);assert.strictEqual(e.issues[0].severity,'ERROR');
  const contract=read('sdk/visual-contract.js');
  assert.match(contract,/report\('INFO','UNIT_DECLARED_FIELD_TUNING'/,'declared Field tuning is INFO in the mounted audit, not a dual writer');
  assert.match(read('sdk/tools/dkds-plugin.js'),/for\(const warning of ownership\.warnings\|\|\[\]\)console\.warn/);
}
console.log('unit field width grading ok');
{
  const layout=read('src/core/ui/modules/composition/unit-template-layout.js');
  assert.match(layout,/mo=new MutationObserver\(soon\);mo\.observe\(node,needsNatural\?\{childList:true,subtree:true,characterData:true\}:\{childList:true\}\)/,'All rows observe direct child changes; only naturally sized rows observe descendant text, through the coalesced refresh');
  assert.match(layout,/if\(needsNatural\)\{node\.addEventListener\('input',soon\);node\.addEventListener\('change',soon\);\}/,'and while a content-sized child is edited');
  assert.match(layout,/try\{mo\?\.disconnect\?\.\(\);\}catch\{\}node\.removeEventListener\('input',soon\);node\.removeEventListener\('change',soon\);/,'and releases both on dispose');
}
console.log('content-row refresh ok');
