'use strict';
// Genuine Windows status-bar interaction, using disposable hosted processes,
// no browser debugging, test feature, injected JS, or instrument connection.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawn,spawnSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
assert(process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/feat/tauri-memory-resource-combined-proof');
assert(!fs.existsSync('C:\\S4200'),'No instrument environment permitted');
const root=path.join(process.env.RUNNER_TEMP,'dkds-owned-memory-'+randomUUID()),exe=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
fs.mkdirSync(root);const profileA=path.join(root,'profile-a'),profileB=path.join(root,'profile-b');fs.mkdirSync(profileA);fs.mkdirSync(profileB);
const read=leaf=>fs.readFileSync(leaf,'utf8').replaceAll('\r\n','\n');
function driver(){
 const base=read('scripts/tauri-project-follower-native-input.ps1');
 const a=base.indexOf('Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes'),b=base.indexOf("$roots=@([FollowerNativeInput]::Roots",a);assert(a>=0&&b>a);
 const leaf=base.slice(a,b),seam='  private const int MaxDepth=5,MaxRows=32;';
 assert.equal(leaf.split(seam).length,2);
 const native=leaf.replace(seam,()=>read('scripts/tauri-pulse-proof-manager.cs')+'\n'+seam);
 const file=path.join(root,'driver.ps1'),text="param([Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][string]$ExpectedProfile,[switch]$OpenPanel,[switch]$AllowPartial)\n$ErrorActionPreference='Stop'\n"+
 "if($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$IsWindows){throw 'Hosted only.'}\n"+
 native+'\n'+read('tests/fixtures/tauri-owned-memory/native-ui.ps1');
 fs.writeFileSync(file,text,{flag:'wx'});return file;
}
const ps=driver(),launched=[];
const parse=spawnSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',"$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($env:DKDS_MEMORY_DRIVER,[ref]$t,[ref]$e);if($e.Count){throw 'Generated driver parse failed.'}"],{encoding:'utf8',timeout:15000,env:{...process.env,DKDS_MEMORY_DRIVER:ps}});
assert.equal(parse.status,0,'Full generated native proof driver syntax invalid');
function startupWitness(app){
 const trace=path.join(require('node:os').tmpdir(),'dkds-startup-'+app.pid+'.tsv');
 const fixed=['rust-entry','before-tauri-run','tauri-builder-returned','host-setup','entry-navigation','custom-frame-shown','workspace-ready'];
 let stages=[];
 try{stages=fs.readFileSync(trace,'utf8').split(/\r?\n/).flatMap(line=>{
  const cols=line.split('\t');return cols.length===3&&fixed.includes(cols[0])&&/^\d+$/.test(cols[1])&&/^\d+$/.test(cols[2])?[cols[0]]:[];
 });}catch{}
 console.log('MEMORY_STARTUP=stages:'+fixed.filter(stage=>stages.includes(stage)).join(',')+';exit='+String(app.exitCode===null?'running':app.exitCode));
}
function capture(app,{open=false,allowPartial=false}={}){
 assert.equal(app.exitCode,null);
 console.log('MEMORY_CAPTURE='+path.basename(app.profile)+';open='+Number(open));
 const args=['-NoLogo','-NoProfile','-NonInteractive','-File',ps,'-OwnerPid',String(app.pid),'-ExpectedProfile',app.profile];
 if(open)args.push('-OpenPanel');if(allowPartial)args.push('-AllowPartial');
 const ret=spawnSync('pwsh',args,{timeout:180000,encoding:'utf8',maxBuffer:256*1024});
 if(ret.stdout)process.stdout.write(ret.stdout.replace(/MEMORY_OWNED_PID=[^\r\n]*/g,'MEMORY_OWNED_PID=verified'));
 if(ret.error||ret.status!==0){
  startupWitness(app);
  // Only predetermined fixture failure strings/categories are logged; never
  // dump raw stderr or arbitrary accessibility text, even on test failure.
  const closed=[
   ['Expected exact disposable profile required.','profile'],['Exact disposable profile required.','profile'],
   ['Ambiguous exact native root.','duplicate-root'],['expected actual app root did not appear','missing-root'],
   ['Exact actual window did not focus','focus'],['Unexpected native root identity','root-identity'],
   ['Bounded exact memory UI hierarchy exceeded','hierarchy-limit'],['Owned physical memory status button not identified','button'],
   ['Actual attributed memory subtotal/prior host fallback not observed','panel'],['Displayed renderer cannot be attributed','profile-row'],
   ['Unable to find type','type'],['ElementNotAvailableException','uia-stale'],['MethodInvocationException','native-method'],
   ['PropertyNotFoundException','property'],['ParameterBindingException','argument'],['InvalidOperationException','native-invalid']
  ];
  console.log('MEMORY_DRIVER_ERROR='+(closed.find(([message])=>String(ret.stderr||'').includes(message))?.[1]||'other'));
  throw Error('Exact actual memory UI action failed; '+(ret.error?.code||ret.status));
 }
 const lines=ret.stdout.split(/\r?\n/).filter(s=>s.startsWith('MEMORY_OWNED_PID='));
 assert.equal(lines.length,1);
 const values=lines[0].slice(17).split(',').filter(Boolean).map(Number);
 assert(values.every(p=>Number.isInteger(p)&&p>0&&p!==app.pid));
 assert.equal(values.length,new Set(values).size);
 if(!allowPartial)assert(values.length>0,'Expected positively attributed live render process');
 return values;
}
function start(profile){
 const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile};
 for(const key of Object.keys(env))if(/^DKDS_(TOP_QA|FIXTURE|MAIN_HOT_|PRODUCT_E2E_|SIGN.*PROOF)/.test(key)||key==='WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')delete env[key];
 const app=spawn(exe,['--diagnose-startup'],{env,stdio:'ignore',windowsHide:false});app.profile=profile;app.exited=new Promise((resolve,reject)=>{app.once('error',reject);app.once('close',(code,signal)=>resolve({code,signal}));});launched.push(app);return app;
}
async function ordinaryClose(app){
 assert.equal(app.exitCode,null);
 const closed=spawnSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',"$p=Get-Process -Id "+app.pid+" -ErrorAction Stop;for($i=0;$i -lt 30 -and !$p.HasExited;$i++){[void]$p.CloseMainWindow();if($p.WaitForExit(500)){break}};if(!$p.HasExited){throw 'Exact disposable native process failed ordinary close.'}"],{timeout:22000,encoding:'utf8'});
 assert.equal(closed.status,0,'Exact fixture clean close failed');
 const r=await app.exited;assert.equal(r.code,0);console.log('MEMORY_CLOSE=normal-zero');
}
(async()=>{
 try{
  const a=start(profileA),a0=capture(a,{open:true});
  const b=start(profileB),b0=capture(b,{open:true});
  // The second exact profile is independently live. The first actual window
  // must still show its own positive memory, never the other profile's rows.
  const a1=capture(a,{open:true}),b1=capture(b,{open:true});
  assert(a1.every(pid=>!b1.includes(pid)&&!b0.includes(pid))&&b1.every(pid=>!a0.includes(pid)));
  console.log('PASS two actual native WebView profiles: separate attributed renderers; foreign profile excluded');
  await ordinaryClose(b);await ordinaryClose(a);
 }finally{
  for(const app of launched)if(app.exitCode===null){app.kill();await Promise.race([app.exited.catch(()=>{}),new Promise(r=>setTimeout(r,5000))]);}
  // All generated inputs/profiles are unique in the hosted disposable runner;
  // no local application data, project files, instrument or real profile used.
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});
