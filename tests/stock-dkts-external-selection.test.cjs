'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'../scripts/prove-stock-dkts-external.cjs'),'utf8');
const start=source.indexOf('function selected(dir,phase){'),end=source.indexOf('\nconst exe=',start);
assert(start>=0&&end>start);
const raw=Buffer.from('synthetic ZIP witness for exact selector unit test'),sha=b=>createHash('sha256').update(b).digest('hex'),SHA=sha(raw),ID='com.dkts.keithley-4200',dir=path.resolve('synthetic-stock-app-local-profile'),parent=path.join(dir,'plugin-installed',ID),original=path.join(parent,SHA+'.dkplugin'),revisions=path.join(parent,'.revisions'),revision=path.join(revisions,SHA+'.dkplugin'),selector=path.join(parent,'.next-start');
function fixture({selected=false}={}){
 const nodes=new Map(),logs=[];
 const directory=(p,link=false)=>nodes.set(p,{kind:'directory',link});
 const file=(p,bytes,link=false)=>nodes.set(p,{kind:'file',bytes,link});
 const get=p=>{if(!nodes.has(p))throw Object.assign(Error('not found'),{code:'ENOENT'});return nodes.get(p);};
 [dir,path.join(dir,'plugin-installed'),parent].forEach(p=>directory(p));file(original,raw);
 if(selected){directory(revisions);file(revision,raw);file(selector,Buffer.from(SHA));}
 const mock={
  lstatSync(p){const n=get(p);return {isSymbolicLink:()=>!!n.link,isFile:()=>n.kind==='file',isDirectory:()=>n.kind==='directory',size:n.bytes?.length||0};},
  realpathSync:{native:p=>get(p).redirect||p},
  readFileSync(p,encoding){const n=get(p);assert.equal(n.kind,'file');return encoding?n.bytes.toString(encoding):n.bytes;},
  readdirSync(p){get(p);return [...nodes.keys()].filter(x=>path.dirname(x)===p).map(x=>path.basename(x));}
 };
 const verify=vm.runInNewContext(source.slice(start,end)+'; selected',{fs:mock,path,assert,sha,SHA,ID,BYTES:raw.length,process,console:{log:s=>logs.push(s)}});
 return {run:(phase='after-install')=>verify(dir,phase),nodes,logs,file,directory};
}
test('native New plan has one original ZIP with no selector, survives normal restart witness',()=>{
 const f=fixture();f.run();f.run('after-close');f.run('after-restart');
 assert.deepEqual(f.logs,['STOCK_DKTS_SELECTION=after-install:original','STOCK_DKTS_SELECTION=after-close:original','STOCK_DKTS_SELECTION=after-restart:original']);
 const bad=fixture();bad.file(path.join(parent,'a'.repeat(64)+'.dkplugin'),raw);
 assert.throws(()=>bad.run(),/original ZIP differs/);
});
test('existing selector must be exact and address actual immutable revision, never fall back to original',()=>{
 const f=fixture({selected:true});f.run('after-restart');assert.deepEqual(f.logs,['STOCK_DKTS_SELECTION=after-restart:revision']);
 f.nodes.delete(revision);assert.throws(()=>f.run(),/not found/);
 const wrong=fixture({selected:true});wrong.file(selector,Buffer.from('a'.repeat(64)));assert.throws(()=>wrong.run(),/selector differs/);
 const padded=fixture({selected:true});padded.file(selector,Buffer.from(SHA+'\n'));assert.throws(()=>padded.run(),/selector size differs/);
});
test('reject nonordinary or aliased directory/selector/ZIP and changed archive bytes',()=>{
 for(const target of [dir,parent,selector,revision]){
  const f=fixture({selected:true});f.nodes.get(target).link=true;assert.throws(()=>f.run(),/ordinary/);
 }
 const alias=fixture();alias.nodes.get(parent).redirect=path.join(dir,'different');assert.throws(()=>alias.run(),/path changed/);
 const broken=fixture();broken.nodes.get(original).bytes=Buffer.alloc(raw.length,1);assert.throws(()=>broken.run());
 const wrongLength=fixture();wrongLength.file(original,Buffer.alloc(raw.length+1));assert.throws(()=>wrongLength.run());
 assert.throws(()=>fixture().run('random phase'),/Unknown stock selection proof phase/);
});

const ui=fs.readFileSync(path.join(__dirname,'fixtures/stock-dkts-external/native-ui.ps1'),'utf8');
function psFunction(name,next){const a=ui.indexOf('function '+name+'{'),b=ui.indexOf('function '+next+'{',a+1);assert(a>=0&&b>a);return ui.slice(a,b);}
test('native SUPER proof awaits the exact current enabled card, checks failure, and only reopens manager once',()=>{
 const choose=psFunction('StockChooseSuper','StockWorkspace');
 assert.match(choose,/StockClick \{[\s\S]*!\$fresh\.Super[\s\S]*\$fresh\.Button\.Current\.IsEnabled/);
 assert.equal((choose.match(/StockClick \{/g)||[]).length,1);
 assert.match(choose,/if\(\$e\.failure\)\{StockDiagnostic 'super-selected' \$e;throw/);
 assert.match(choose,/if\(\$e\.manager -and \$e\.current\)\{StockDiagnostic 'super-selected' \$e;return\}/);
 assert.match(choose,/if\(!\$e\.manager -and !\$reopened -and \(\$e\.done -or \$stable -ge 2\)\)\{\s*\$reopened=\$true;\$script:StockPhase='super-reopen';StockOpenManager/);
 assert.match(choose,/throw 'Exact current stock SUPER card not confirmed after selector\.'/);
 const evidence=ui.slice(ui.indexOf('function StockWorkspaceEvidenceOnce{'),ui.indexOf('function StockDiagnostic('));
 assert.match(evidence,/\$current=\[bool\]\(\$card -and \$card\.Super -and \$card\.Button\.Current\.IsEnabled\)/);
 assert.match(ui,/STOCK_DKTS_SUPER=physical-selector-confirmed-current-or-already-current/);
});
test('workspace return is physical and current-manager-only, not a click on a generic control while activating',()=>{
 const workspace=psFunction('StockWorkspace','StockOffline');
 assert.match(workspace,/if\(\$e\.manager\)\{\s*if\(!\$e\.current\)\{[\s\S]*?throw[\s\S]*?StockClick \{\s*if\(StockOneButton @\('安装本地插件 ZIP'\)\)\{StockOneButton @\('返回主图','Back to main plot'\)\}/);
 assert.match(workspace,/if\(StockWorkspaceReady \$e\)\{return\}/);
 assert.match(ui,/return \(\$e -and \$e\.nav -and !\$e\.manager -and !\$e\.identified -and !\$e\.failure\)/);
 assert.match(psFunction('StockOffline','StockResource'),/if\(\(StockWorkspaceBase \$e\) -and \$e\.offline\)\{return\}/);
});
test('diagnostic output is strictly closed phase and Boolean indicators, not live UI text',()=>{
 const diagnostic=ui.slice(ui.indexOf('function StockDiagnostic('),ui.indexOf('function StockWorkspaceReady('));
 assert.match(diagnostic,/@\('super-selected','workspace','workspace-overflow','offline'\)/);
 assert.match(diagnostic,/@\('manager','current','topbar','nav','port','connect','offline','identified','failure','done','overflow','menuVisible','menuPort','menuConnect','menuIdentified'\)/);
 assert.match(diagnostic,/\$key\+'='\+\[int\]\[bool\]\$e\.\$key/);
 assert.match(diagnostic,/Write-Output \('STOCK_DKTS_DIAGNOSTIC='\+\$phase\+':'\+\(\$parts -join ','\)\)/);
 assert.doesNotMatch(diagnostic,/\.Name|\.Message|ErrorRecord|Out-String/);
});

test('new evidence retry is bounded and only an actual stale UIA exception is retriable',()=>{
 const transient=ui.slice(ui.indexOf('function StockTransient('),ui.indexOf('function StockFindCard{'));
 assert.match(transient,/\$i -lt 5[\s\S]*\$err -is \[Windows.Automation.ElementNotAvailableException\][\s\S]*\$err=\$err.InnerException/);
 assert.match(ui,/try\{StockFindCardOnce\}catch\{if\(!\(StockTransient \$_\)\)\{throw\}\}/);
 assert.match(ui,/try\{StockWorkspaceEvidenceOnce\}catch\{if\(!\(StockTransient \$_\)\)\{throw\}\}/);
 assert.match(ui,/if\(!\$e\)\{Start-Sleep -Milliseconds 200;continue\}/);
 assert.match(ui,/STOCK_DKTS_ERROR='\+\$Action\+':'\+\$phase\+':'\+\$kind\+':line='\+\$line/);
 const catchAnchor=/\r?\ncatch\{\r?\n \$kind='other'/g, catches=[...ui.matchAll(catchAnchor)];
 assert.equal(catches.length,1,'Expected exactly one closed terminal catch');
 const failure=ui.slice(catches[0].index);
 assert.doesNotMatch(failure,/\.Message|ScriptStackTrace|Out-String|\.Name/);
 assert.match(failure,/\$line -lt 0 -or \$line -gt 10000/);
});

test('real visible Core overflow contributes the exact two enabled DKTS controls without invoking either',()=>{
 const start=ui.indexOf('function StockOverflowButton '),end=ui.indexOf('function StockChooseSuper{',start),proof=ui.slice(start,end);
 assert.match(proof,/StockOneButton @\('更多功能 ▾','更多功能','More functions'\)/);
 assert.match(proof,/\$_.Current.ControlType -eq \[Windows.Automation.ControlType\]::Menu\}\)/);
 assert.match(proof,/StockNodes \$menus\[0\] \$true 160\|Where-Object \{\$_.Current.IsEnabled/);
 assert.match(proof,/::MenuItem -or \$_.Current.ControlType -eq \[Windows.Automation.ControlType\]::Button/);
 assert.match(proof,/\$ports.Count -eq 1\);\s*connect=\(\$connect.Count -eq 1\)/);
 assert.match(proof,/StockDiagnostic 'workspace-overflow' \$e/);
 assert.equal((proof.match(/StockClick \{StockOverflowButton\}/g)||[]).length,2);
 assert.equal((proof.match(/StockClick \{/g)||[]).length,2);
 assert.match(proof,/if\(!\(StockWorkspaceReady \$e\)\)\{throw 'Actual stock overflow lacks exact enabled instrument controls\.'\}/);
 assert.match(ui,/return \(\(StockWorkspaceBase \$e\) -and \(\$e\.port -or \$e\.menuPort\) -and \(\$e\.connect -or \$e\.menuConnect\) -and !\$e\.menuIdentified\)/);
 assert.match(psFunction('StockWorkspace','StockOffline'),/if\(\$overflowStable -ge 2\)\{\s*StockInspectOverflow \$e\s*return/);
 assert.match(psFunction('StockOffline','StockResource'),/StockWorkspace\s*[\s\S]*if\(\(StockWorkspaceBase \$e\) -and \$e\.offline\)/);
});

test('normal close only discards the exact single disposable fresh project after the real owned Core confirmation',()=>{
 const start=ui.indexOf('function StockCloseTabOnce{'),end=ui.indexOf("$script:StockPhase='dispatch'",start);assert(start>=0&&end>start);
 const close=ui.slice(start,end);
 assert.match(close,/::Tab -and[\s\S]*AutomationId -ceq 'projectTabs'[\s\S]*::TabItem/);
 assert.match(close,/\$tabs.Count -eq 1 -and \(\[string\]\$tabs\[0\]\.Current.Name\)\.Trim\(\) -ceq '项目 1'/);
 assert.match(close,/退出 DK Data Studio？/);
 assert.match(close,/有 1 个项目有未保存的修改。选择取消后可以继续保存。/);
 assert.match(close,/\$result\.singleMeta=\$meta\.valid/);
 assert.match(close,/Current.IsEnabled -and \(\[string\]\$_.Current.Name\)\.Trim\(\) -ceq '不保存退出'/);
 assert.match(close,/Current.IsEnabled -and \(\[string\]\$_.Current.Name\)\.Trim\(\) -ceq '取消'/);
 assert.match(close,/if\(!\$singleTab\)\{throw 'Cannot discard without exact single fresh project tab\.'\}/);
 assert.match(close,/StockClick \{ \$fresh=StockCloseDialog;if\(\$fresh -and \$fresh.exact\)\{return \$fresh.button\} \}/);
 assert.match(close,/dkds-stock-external-proof-\[a-f0-9\]\{32\}/);
 assert.match(close,/Get-Process -Id \$OwnerPid/);assert.match(close,/StartTime.ToUniversalTime\(\) -ne \$originalStart/);
 assert.doesNotMatch(close,/InvokePattern|Stop-Process|taskkill|closeCurrentWindow|\.Kill\(/);
 const stop=source.slice(source.indexOf('async function stopDiscardFixture(input)'),source.indexOf('function savedProjectBytes('));
 assert.match(stop,/native\(input,'StockCloseWindow',\['-Profile',profile\]\)/);
 assert.match(stop,/assert.equal\(result.code,0,'Stock host did not close normally'\)/);
 assert.match(stop,/STOCK_DKTS_CLOSE=exit-timeout/);assert.doesNotMatch(stop,/child.kill|force/i);
});

test('exact one/two duplicate atoms or exact combined UIA project title; zero/other/mixed denied',()=>{
 const start=ui.indexOf('function StockCloseMetaEvidence('),end=ui.indexOf('function StockCloseDialogOnce{',start);assert(start>=0&&end>start);
 const helper=ui.slice(start,end);
 assert.match(helper,/\$unexpected.Count -eq 0 -and/);
 assert.match(helper,/\$single.Count -ge 1 -and \$single.Count -le 2 -and \$combined.Count -eq 0/);
 assert.match(helper,/\$single.Count -eq 0 -and \$combined.Count -eq 1/);
 assert.match(helper,/\$unexpected=@\(\$atoms\|Where-Object \{\$_ -cnotin @\('项目 1','项目 1 项目 1'\)\}\)/);
 assert.match(ui,/metaSingle='\+\$singleCount\+',metaCombined='\+\$combinedCount\+',metaUnexpected='\+\$unexpected/);
});
test('actual PowerShell close metadata normalizer accepts only precise disposable duplicate projections',{skip:process.platform!=='win32'},()=>{
 const a=ui.indexOf('function StockCloseMetaEvidence('),b=ui.indexOf('function StockCloseDialogOnce{',a);
 const ps=ui.slice(a,b)+[
  "if(-not ((StockCloseMetaEvidence @('项目 1')).valid)){throw 'exact one'}",
  "if(-not ((StockCloseMetaEvidence @('项目 1','项目 1')).valid)){throw 'exact two'}",
  "if(-not ((StockCloseMetaEvidence @('项目 1 项目 1')).valid)){throw 'combined'}",
  "if(-not ((StockCloseMetaEvidence @('项目 1  项目 1')).valid)){throw 'whitespace'}",
  "if((StockCloseMetaEvidence @('无关文字')).valid){throw 'zero'}",
  "if((StockCloseMetaEvidence @('项目 2')).valid){throw 'other'}",
  "if((StockCloseMetaEvidence @('项目 1','项目 2')).valid){throw 'mixed'}",
  "if((StockCloseMetaEvidence @('项目 1 项目 2')).valid){throw 'combined other'}",
  "if((StockCloseMetaEvidence @('项目 1','项目 1','项目 1')).valid){throw 'many'}",
  "if((StockCloseMetaEvidence @('项目 1','项目 1 项目 1')).valid){throw 'mixed atom forms'}",
  "'exact-close-meta-pass'"
 ].join('\n');
 const result=require('node:child_process').spawnSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',ps],{encoding:'utf8',timeout:10000});
 assert.equal(result.status,0,'actual PowerShell normalization test failed');assert.equal(result.stdout.trim(),'exact-close-meta-pass');
});

test('ordinary stock proof chooses real Save As to strictly new disposable files and never invokes the old discard helper',()=>{
 const save=source.slice(source.indexOf('async function saveAndStop('),source.indexOf('async function delay('));
 assert.match(save,/assert\(!fs.existsSync\(target\),'Disposable Save As target already exists'\)/);
 assert.match(save,/native\(input,'StockSaveProject'\);native\(input,'StockSavePicker',\['-Profile',target\]\)/);
 assert.match(save,/native\(input,'StockInspectSaved',\['-Profile',target\]\)/);
 assert.match(save,/native\(input,'StockCloseClean',\['-Profile',target\]\)/);
 assert.match(save,/savedProjectBytes\(target\)\.equals\(bytes\)/);
 assert.match(save,/assert.equal\(result.code,0,'Saved stock host did not close normally'\)/);
 const main=source.slice(source.indexOf('(async()=>{',source.indexOf('async function delay(')));
 assert.match(main,/saveAndStop\(input,'before-restart'\)/);assert.match(main,/saveAndStop\(input,'after-restart'\)/);
 assert.match(main,/savedProjectBytes\(firstSaved.target\)\.equals\(firstSaved.bytes\)/);
 assert.doesNotMatch(main,/stopDiscardFixture|StockCloseWindow|不保存退出/);
 assert.match(ui,/StockCloseTab\)\{return \$true\}[\s\S]*StockClick \{StockSaveToolbar\}[\s\S]*StockClick \{StockSaveAsControl\}/);
 assert.match(ui,/names -cnotcontains '未命名项目'/);assert.match(ui,/StockSavePickerRoot[\s\S]*@\('Save As','另存为'\)/);
 assert.match(ui,/StockSaveExactNewProject\(\$root,\$dialog,\$edit,\[uint32\]\$OwnerPid,\$target\)/);
 const clean=ui.slice(ui.indexOf('function StockCloseClean{'),ui.indexOf("$script:StockPhase='dispatch'",ui.indexOf('function StockCloseClean{')));
 assert.match(clean,/StockInspectSaved[\s\S]*StockClick \{StockOneButton @\('关闭窗口'\)\}/);assert.doesNotMatch(clean,/StockCloseFixture|不保存退出|Stop-Process/);
 const native=fs.readFileSync(path.join(__dirname,'fixtures/stock-dkts-external/native-save.cs'),'utf8');
 assert.match(native,/GetDlgCtrlID\(h\)!=1001/);assert.match(native,/Caption\(combo,true\)!="ComboBox"\|\|GetDlgCtrlID\(combo\)!=0/);
 assert.match(native,/StockSaveComboInfo\(combo,ref info\)&&info.Combo==combo&&info.Edit==h/);
 assert.match(native,/Owner|GetWindow\(dialog,4\)==root/);
 assert.match(native,/GetDlgCtrlID\(h\)!=1/);assert.match(native,/StockSaveFocus/);assert.match(native,/SendMessageTimeout\(edit,0x000D/);
 assert.match(native,/StockSaveTextMatches\(edit,fixture\)&&!System.IO.File.Exists\(fixture\)/);
 assert.match(native,/WindowFromPoint\(p\)==button&&StockSaveButton\(root,dialog,pid\)==button/);
 assert.doesNotMatch(native,/SendKeys|InvokePattern|Runtime\.evaluate/);
});
test('actual saved-project byte validation rejects any measurement artifact, wrong schema or aliased output',()=>{
 const a=source.indexOf('function savedProjectBytes(target)'),b=source.indexOf('async function saveAndStop(',a);
 const root=path.resolve('synthetic-stock-proof'),target=path.join(root,'stock-before-restart.dkds.json');
 const sample={format:'dk-data-studio-project',schemaVersion:3,dataModel:{artifacts:[]},plugins:{},host:{projectId:'fixture-only'}};
 let value=sample,link=false,alias=target;
 const fs={lstatSync:()=>({isFile:()=>true,isSymbolicLink:()=>link,size:100}),realpathSync:{native:()=>alias},readFileSync:()=>Buffer.from(JSON.stringify(value))};
 const read=vm.runInNewContext(source.slice(a,b)+';savedProjectBytes',{assert,path,root,fs});
 assert.deepEqual(JSON.parse(read(target)),sample);
 value={...sample,dataModel:{artifacts:[{id:'raw'}]}};assert.throws(()=>read(target),/must not contain acquired measurement data/);
 value={...sample,schemaVersion:2};assert.throws(()=>read(target));
 value=sample;link=true;assert.throws(()=>read(target),/Unexpected disposable project file/);
 link=false;alias=path.join(root,'other.dkds.json');assert.throws(()=>read(target),/Unexpected disposable project file/);
});
