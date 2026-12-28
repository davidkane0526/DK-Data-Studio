'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const baseline=path.resolve(process.argv[2]||''),out=path.resolve(process.argv[3]||'');
const expected='0cd738d1ba1e0dc865db27bb1ea93bdbe90326b3';
const geometry=require('./shell-parity-contract.cjs');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.argv.length!==4||fs.existsSync(out))
  throw Error('Use a new output folder on the Windows CI runner.');
const actual=cp.execFileSync('git',['rev-parse','HEAD'],{cwd:baseline,encoding:'utf8'}).trim();
assert.equal(actual,expected);
assert.deepEqual(cp.execFileSync('git',['diff','--name-only','HEAD'],{cwd:baseline,encoding:'utf8'}).trim(),'',
  'Electron baseline must have unmodified tracked sources.');
const config=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8')).app.windows.find(w=>w.label==='main');
const electronOptions=require(path.join(baseline,'desktop/main-modules/initial-main-window-options.js'));
const declared=geometry.verifyDeclaredWindow(config,electronOptions);
const rust=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
const electron=path.join(baseline,'node_modules','electron','dist','electron.exe');
fs.mkdirSync(out);
const scratch=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-shell-parity-'));
const qa=path.join(scratch,'native-zip-fixture');
fs.mkdirSync(qa);
function run(binary,args,env,cwd){
  const p=cp.spawnSync(binary,args,{env:{...process.env,...env},cwd,timeout:60000,
    stdio:['ignore','pipe','pipe'],encoding:'utf8'});
  if(p.error)throw p.error;
  if(p.status!==0)throw Error(`Visual capture exited ${p.status}: ${p.stderr}\n${p.stdout}`);
  return p.stdout;
}
run(electron,[path.resolve('scripts/electron-shell-parity-entry.cjs')],
  {DKDS_PARITY_BASELINE:baseline,DKDS_PARITY_OUTPUT:out,DKDS_VISUAL_CLOSURE:'0'},baseline);
const tauriLog=run(rust,[],{DKDS_TOP_QA_PHASE:'shell-parity',DKDS_TOP_QA_DIR:qa,
  WEBVIEW2_USER_DATA_FOLDER:path.join(scratch,'webview')},process.cwd())
  .split(/\r?\n/);
const line=tauriLog.find(s=>s.startsWith('DKDS_SHELL_PARITY '));
assert.ok(line,'No report from real WebView2.');
const e=JSON.parse(fs.readFileSync(path.join(out,'electron.json'),'utf8'));
const t=JSON.parse(line.slice('DKDS_SHELL_PARITY '.length));
const findings=[];
function diff(stage,control,property,electron,tauri){
  if(JSON.stringify(electron)!==JSON.stringify(tauri))findings.push({stage,control,property,electron,tauri});
}
function img(name,file){
  const bytes=fs.readFileSync(file);
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a',name+' is not PNG');
  const format=[bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
  assert.ok(format[0]>=800&&format[1]>=550,name+' has unexpected dimensions.');
  return format;
}
for(const [i,stage] of ['shell','manage','data-center','workbench'].entries()){
  const a=e.samples[i],b=t.samples[i];
  assert.equal(a.stage,stage);assert.equal(b.stage,stage);
  for(const control of ['caption','brand','projectTabs','save','minimize','maximize','close','status','dataCenter']){
    assert.ok(a.controls[control]?.visible&&b.controls[control]?.visible,'Core shell missing visual anchor '+control);
  }
  assert.equal(a.controls.manageMenu.visible,stage==='manage');
  assert.equal(b.controls.manageMenu.visible,stage==='manage');
  if(stage==='data-center'){
    for(const key of ['dataBody','sample','table','workflowBody'])
      assert.ok(a.controls[key].visible&&b.controls[key].visible,'Data Center anchor missing: '+key);
    assert.equal(a.controls.selected.label,'Synthetic IV');
    assert.equal(b.controls.selected.label,'Synthetic IV');
    for(const row of [a,b]){assert.ok(row.chartWitness?.stable,'Data Center stable chart witness missing');const c=row.chartWitness.stable;assert.deepEqual(c.source,[{x:[-2,-1,0,1,2],y:[-4,-2,0,2,4]}]);assert.deepEqual(c.identity,[{artifactId:'parity-iv',seriesId:'id'}]);assert.equal(c.renderer,'d3');assert.equal(c.empty,null);assert.equal(c.rendered.length,1);assert.deepEqual(c.markers.map(m=>m.point),[0,1,2,3,4]);}
    for(const key of ['box','rendered','markers'])diff(stage,'scientificChart',key,a.chartWitness.stable[key],b.chartWitness.stable[key]);
    console.log('DATA CENTER STABLE CHART '+JSON.stringify({electron:a.chartWitness,tauri:b.chartWitness}));
  }
  if(stage==='workbench')
    assert.ok(a.controls.analysis.visible&&b.controls.analysis.visible,'Embedded resonance workbench missing.');

  for(const key of ['viewport','dpr','lang','darkSystem'])diff(stage,'capture',key,a[key],b[key]);
  for(const key of new Set([...Object.keys(a.controls),...Object.keys(b.controls)]))
    for(const prop of ['visible','label','box','color','background','disabled'])
      diff(stage,key,prop,a.controls[key]?.[prop],b.controls[key]?.[prop]);
  const name='tauri-'+stage+'.png',source=path.join(qa,'screenshots',name);
  diff(stage,'capture','pngSize',img('Electron',path.join(out,'electron-'+stage+'.png')),img('Tauri',source));
  fs.copyFileSync(source,path.join(out,name),fs.constants.COPYFILE_EXCL);
}
const observedElectron=geometry.verifyObservedElectron(e.defaults,electronOptions);
const observedTauri=geometry.parseFixtureInitial(tauriLog.find(s=>s.startsWith('DKDS_SHELL_INITIAL ')));
const observedInitial={electron:observedElectron.content,tauri:observedTauri};

diff('defaults','native window','minimumSize',e.defaults.minimum,[config.minWidth,config.minHeight]);
fs.writeFileSync(path.join(out,'comparison.json'),JSON.stringify({
  baseline:actual,candidate:process.env.GITHUB_SHA,scope:'shell, management menu, embedded Data Center and embedded resonance workbench',
  sameCaptureConditions:!findings.some(f=>f.control==='capture'),declaredWindow:declared.tauri,declaredWindowByPlatform:declared,observedInitial,observedElectron,findings,electron:e.samples,tauri:t.samples
},null,2),{flag:'wx'});
console.log(`CAPTURED native DKDS Electron and WebView2 shell, ${findings.length} reported differences (not a parity pass).`);
