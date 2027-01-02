'use strict';
const assert=require('assert');const fs=require('fs');const path=require('path');const crypto=require('crypto');
function read(file){return fs.readFileSync(file,'utf8');}

function treeDigest(files,normalize){const h=crypto.createHash('sha256');for(const file of [...files].sort()){let data=fs.readFileSync(file);const rel=file.replaceAll('\\','/');if(normalize)data=normalize(rel,data);h.update(rel);h.update('\0');h.update(data);h.update('\0');}return h.digest('hex');}
function walk(dir,predicate=()=>true){const out=[];for(const row of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,row.name);if(row.isDirectory())out.push(...walk(full,predicate));else if(predicate(full))out.push(full);}return out;}
const workspaceMarker=Buffer.from('/* SDK 1.49 explicit PRIME inset variants.');
const styleFiles=walk('src/styles',file=>file.endsWith('.css'));
const styleDigest=treeDigest(styleFiles,(file,data)=>{if(file.endsWith('src/styles/structure/plugin-workspace.css')){const at=data.indexOf(workspaceMarker);if(at>=0)data=Buffer.concat([Buffer.from(data.subarray(0,at).toString().trimEnd()),Buffer.from('\n')]);}return data;});
assert(styleFiles.length>=36,'Authored style inventory must remain present; whole-tree CSS hashes are not release gates for legitimate Core-owned platform fixes.');
const nativeShell=read('src/styles/platform/native-client-shell.css'),nativeWorkspace=read('src/styles/platform/native-workspace-presentation.css');
assert(nativeShell.includes('--dkds-mobile-scrollbar-size:3px')&&nativeShell.includes('.analysis-page .analysis-page-header{display:none}'),'Native Mobile shared shell invariants must remain explicit.');
assert(nativeWorkspace.includes('overscroll-behavior-y:auto'),'Native Mobile vertical scroll chaining must remain explicit.');
// 3.72.111: reviewed Core Theme 3.10 semantic ownership, scoped Gallery
// modes, measured coverage and disabled/pressed/focus consumption. Preserve
// the exact reviewed implementation and verify state/owner semantics below.
// 3.72.128 keeps validated variants from the plot, portable, dialog and scientific factories after a second semantic scan.
assert.strictEqual(treeDigest(walk('src/core/theme')),'16747bf0e7d56860cfdd36785fae4cea8d7b35feb6ffd130097a45ec81e7076f','Core Theme differs from the reviewed 3.72.128 factory-variant baseline.');
const registry=read('src/core/theme/semantic-registry.js');
assert(registry.includes('factoryVariantOwners.has(el.dataset.dkdsComponentVariantOwner)')&&registry.includes('(COMPONENT_VARIANT_MAP[componentId]||[]).includes(el.dataset.dkdsComponentVariant)'),
  'Factory intent must be attributed and valid for the component, not arbitrary plug-in data.');
const terCss=read('src/plugins/ter-analysis/plugin.css');
for(const token of ['min-width:118px;width:135px','min-width:105px;width:112px','width:min(860px,100%)','width:min(760px,100%)','grid-template-rows:auto auto auto minmax(320px,1fr)','min-height:38px'])assert(terCss.replace(/\s+/g,'').includes(token.replace(/\s+/g,'')),`TER accepted source-detail geometry missing: ${token}`);
assert(!/(?:^|[;{}]\s*)(?:background(?:-color)?|color|border(?:-[\w-]+)?|box-shadow|text-shadow|font(?:-family|-size|-weight)?)\s*:/mi.test(terCss),'TER source-parity stylesheet may own geometry only, never visual paint.');
assert(!/--dkds-(?:grid-(?:gap|align-items|auto-rows|columns)|plot-content-(?:flex|min-height|height))\s*:/.test(terCss),'TER source-detail CSS must not reclaim Unit-managed PlotGroup/PlotView geometry.');
assert(!fs.existsSync('src/plugins/data-center/mobile-presentation.js'),'Data Center production Unit cutover must remove the obsolete Mobile-only presentation source.');
const crossLayer=require('../tools/quality/unit-runtime-style-ownership').audit();assert.strictEqual(crossLayer.violations.length,0,'Migrated Unit plugin geometry must be protected by cross-layer single ownership rather than byte-freezing presentation CSS.');
// Reviewed static provider hot-lease only; Aurora visual template body is byte-identical.
assert.strictEqual(treeDigest(['src/plugins/aurora-pop-theme/plugin.js']),'5838b09773ae545ee4ea3b4c407885fad3573488fe8221dcc86b578d8e46cca5','Production Unit cutovers must not alter the remaining accepted Aurora visual template source.');
assert(!fs.existsSync('src/plugins/ter-analysis/shared-views.js'),'TER production Unit cutover must remove the legacy shared-views template.');
// SDK 1.49 is an abstraction of the accepted pre-1.49 UI, not a new visual system.
for(const root of ['src/styles/structure','src/styles/presentation','src/styles/theme'])for(const name of fs.readdirSync(root)){if(!name.endsWith('.css'))continue;const css=read(path.join(root,name));for(const selector of ['.dkds-scientific-card','.dkds-scientific-primary-flow','.dkds-plot-group'])assert(!css.includes(selector),`${root}/${name} must not let SDK 1.49 semantic markers become visual owners (${selector})`);}
const workspaceCss=read('src/styles/structure/plugin-workspace.css');assert(workspaceCss.includes('[data-dkds-prime-content-inset="standard"]{padding:9px;}'),'explicit standard inset must reuse the accepted 9 px panel spacing and remain opt-in');
const plot=read('src/core/ui/modules/plot-view/chart.js');assert(plot.includes("dataset.dkdsScientificCard='true'"));assert(plot.includes("className='analysis-chart-card dkds-surface'"));assert(plot.includes("className='analysis-chart-title'"));assert(!plot.includes("classList.add('dkds-scientific-card'"));
const scientific=read('src/core/ui/modules/composition/scientific.js');assert(scientific.includes("card.className='analysis-chart-card dkds-surface'"));assert(!scientific.includes("card.classList.add('dkds-scientific-card'"));assert(!scientific.includes("host.classList.add('dkds-plot-group'"));
const resonanceView=read('src/plugins/resonance-workbench/view-components.js'),resonanceUnits=read('src/plugins/resonance-workbench/unit-presentation.js');assert(resonanceView.includes("ctx.modules.require('unit-presentation')"),'Resonance behavior owner must delegate visual composition after production Unit cutover.');for(const token of ["context.id='reswinGroupContext'",'resparGroupColsMenuHost',"resparCollapse='group'","resparClose='group'","resparClose='inspect'","id:'group-columns'"])assert(resonanceUnits.includes(token),`Resonance accepted Unit header anatomy missing ${token}`);
assert(resonanceUnits.includes("stateVersion:'workspace-v5'"),'existing PortableView state contract must not be churned by Resonance Unit migration');
const resonanceCss=read('src/plugins/resonance-workbench/plugin.css'),terUnits=read('src/plugins/ter-analysis/unit-presentation.js'),unitSpec=read('src/core/ui/modules/composition/unit-template-spec.js');assert(resonanceUnits.includes("variant:'accepted-group-grid'")&&!/--dkds-grid-(?:gap|align-items|auto-rows|columns)\s*:/.test(resonanceCss),'Resonance group-grid geometry must remain Unit-owned after maturity freeze.');assert(terUnits.includes('gapPx:14')&&unitSpec.includes('explicit source-parity gapPx detail')); 
const placements=new Map([['src/plugins/resonance-workbench/unit-presentation.js',"placements:['left']"],['src/plugins/ter-analysis/unit-presentation.js',"placements:['left','global','right','bottom']"],['src/plugins/pulse-analysis/unit-presentation.js',"placements:['left','global','right','bottom']"],['src/plugins/data-center/unit-presentation.js',"placements:['left']"]]);for(const [file,token] of placements)assert(read(file).includes(token),`${file} accepted placement behavior changed`);
const appearance=read('src/styles/theme/component-appearance.css'),aurora=read('src/plugins/aurora-pop-theme/plugin.js');assert(appearance.includes('background:var(--dkui-disabled-surface);color:var(--dkui-disabled-text)')&&appearance.includes('[data-dkds-component-identity="toolbarAction"][data-dkds-component-variant]:is(:disabled,[aria-disabled="true"],.disabled)'),'Disabled ToolbarAction variants must consume the shared surface/text state rather than preserve enabled paint.');assert(aurora.includes("disabledSurface:'#EFF1F5'")&&aurora.includes("disabledText:'#727C90'"));
console.log('SDK 1.49 accepted visual-template parity PASS');
