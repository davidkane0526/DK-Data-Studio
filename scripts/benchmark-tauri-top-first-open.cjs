'use strict';
// Matched fresh WebView profile pairs; not OS reboot and not hidden promotion.
const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const median=values=>{const rows=values.slice().sort((a,b)=>a-b),i=Math.floor(rows.length/2);return rows.length%2?rows[i]:(rows[i-1]+rows[i])/2;};
function workingSet(pid){
 if(!Number.isSafeInteger(pid)||pid<=0)throw Error('Invalid fixture pid');
 const script='$rootPid='+pid+';$ids=@($rootPid);$front=@($rootPid);for($depth=0;$depth -lt 8 -and $front.Count;$depth++){ $next=@();foreach($p in $front){foreach($row in @(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$p) -ErrorAction SilentlyContinue)){if($null -ne $row -and $ids -notcontains [int]$row.ProcessId){$ids += [int]$row.ProcessId;$next += [int]$row.ProcessId}}};$front=$next};$sum=0L;$count=0;foreach($p in $ids){$item=Get-Process -Id $p -ErrorAction SilentlyContinue;if($null -ne $item){$sum+=$item.WorkingSet64;$count++}};[pscustomobject]@{bytes=$sum;processes=$count}|ConvertTo-Json -Compress';
 const r=spawnSync('pwsh',['-NoProfile','-Command',script],{encoding:'utf8',timeout:10000});
 if(r.status!==0)return null;
 try{const x=JSON.parse(r.stdout);return Number.isSafeInteger(x.bytes)&&x.bytes>=0&&Number.isSafeInteger(x.processes)&&x.processes>=1?x:null;}catch{return null;}
}
async function sample(exe,temp,mode,pair){
 const root=fs.mkdtempSync(path.join(temp,'dkds-top-benchmark-')),home=name=>{const p=path.join(root,name);fs.mkdirSync(p);return p;};
 const proc=spawn(exe,['--diagnose-startup'],{windowsHide:false,env:{...process.env,APPDATA:home('roam'),LOCALAPPDATA:home('local'),WEBVIEW2_USER_DATA_FOLDER:home('webview'),DKDS_TOP_BENCH_ROOT:root,DKDS_TOP_BENCH_MODE:mode},stdio:['ignore','pipe','pipe']});
 let failure=false,out=Buffer.alloc(0),err=Buffer.alloc(0);proc.on('error',()=>{failure=true;});
 const tail=(prev,chunk)=>{const b=Buffer.concat([prev,chunk]);return b.subarray(Math.max(0,b.length-8192));};
 proc.stdout.on('data',c=>{out=tail(out,c);});proc.stderr.on('data',c=>{err=tail(err,c);});
 try{
  let value=null;const until=Date.now()+120000;
  while(Date.now()<until){
   if(failure||proc.exitCode!==null||proc.signalCode!==null||fs.existsSync(path.join(root,'failed.flag')))throw Error('Fixture failed');
   try{value=JSON.parse(fs.readFileSync(path.join(root,'sample.json'),'utf8'));break;}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
   await pause(50);
  }
  if(!value||value.mode!==mode||!Number.isSafeInteger(value.firstOpenMs)||value.firstOpenMs<=0)throw Error('Missing benchmark sample');
  const memory=workingSet(proc.pid);
  const row={pair,...value,workingSetBytes:memory?.bytes??null,processes:memory?.processes??null};
  console.log('TOP_BENCH_SAMPLE '+JSON.stringify(row));
  return row;
 }catch(error){
  console.error('TOP_BENCH_FAILED '+mode+' pair '+pair);
  if(out.length)console.error(out.toString('utf8'));if(err.length)console.error(err.toString('utf8'));throw error;
 }finally{
  if(proc.exitCode===null)spawnSync('taskkill.exe',['/PID',String(proc.pid),'/T','/F'],{timeout:8000,stdio:'ignore'});
  for(let i=0;i<60&&proc.exitCode===null;i++)await pause(100);
  if(proc.exitCode!==null&&path.dirname(root).toLowerCase()===temp.toLowerCase()){
   try{fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}catch(e){if(!['EPERM','EBUSY','ENOTEMPTY'].includes(e.code))throw e;}
  }
 }
}
async function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.argv.length!==3)throw Error('Hosted Windows benchmark only');
 const temp=fs.realpathSync(process.env.RUNNER_TEMP),exe=fs.realpathSync(process.argv[2]),build=path.dirname(path.dirname(path.dirname(exe)));
 if(path.dirname(build).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-benchmark-build-[a-f0-9]{32}$/i.test(path.basename(build))||
    path.relative(build,exe).toLowerCase()!==path.join('target','release','dkds-tauri-desktop.exe').toLowerCase())throw Error('Unexpected benchmark binary');
 const rows=[];
 for(let pair=1;pair<=3;pair++){
  for(const mode of pair%2?['cold','prefetch']:['prefetch','cold'])rows.push(await sample(exe,temp,mode,pair));
 }
 const kinds=['workspaceMs','firstShownMs','firstOpenMs','dependencyMs','profileMs','prefetchMs','workingSetBytes','processes'],summary={};
 for(const mode of ['cold','prefetch']){
  const values=rows.filter(r=>r.mode===mode);
  summary[mode]=Object.fromEntries(kinds.map(k=>[k,values.every(r=>Number.isFinite(r[k]))?median(values.map(r=>r[k])):null]));
 }
 summary.openSavingsMs=summary.cold.firstOpenMs-summary.prefetch.firstOpenMs;
 summary.openSavingsPct=100*summary.openSavingsMs/summary.cold.firstOpenMs;
 summary.coldDependencyShare=summary.cold.dependencyMs/summary.cold.firstOpenMs;
 console.log('TOP_BENCH_MEDIANS '+JSON.stringify(summary));
 console.log('PASS matched fresh-profile TER first-open baseline vs static-only asset prefetch; no target plugin warm execution.');
}
if(require.main===module)main().catch(err=>{console.error(err.message);process.exitCode=1;});
module.exports={median};
