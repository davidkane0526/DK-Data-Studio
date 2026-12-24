'use strict';
// Start only the CI fixture binary. It self-tests via the native host, emits
// its failing assertion to the console and exits; no debugger is involved.
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {mkdtempSync,mkdirSync,rmSync,readdirSync,readFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const compat=require('./tauri-project-compat-fixture.cjs');
if(process.platform!=='win32')throw Error('The native TOP gate runs only on Windows.');
const runnerTemp=process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_TEMP;
const profile=mkdtempSync(join(runnerTemp||tmpdir(),'dkds-top-qa-'));
const traceOnly=process.argv[2]==='--data-center-top-trace';
if(traceOnly&&!(runnerTemp&&process.env.RUNNER_ENVIRONMENT==='github-hosted'))throw Error('Hosted Data Center TOP trace only.');
let testFailed=false;
try{
  const app=resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
  const qa=join(profile,'native-zip-fixture'),compatDir=join(qa,'project-compat');
  // The same binary and runner for the two conditions. A fresh WebView
  // profile is not equivalent to an OS reboot; label this distinction.
  for(let pair=1;pair<=3;pair++){
    const sampleRoot=join(profile,'sample-'+pair);
    const webview=join(sampleRoot,'webview');
    const sampleQa=join(sampleRoot,'native-zip-fixture');
    mkdirSync(sampleQa,{recursive:true});
    for(const condition of ['new-profile','relaunch']){
      const child=spawnSync(app,[],{
        env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:webview,
          DKDS_TOP_QA_DIR:sampleQa,DKDS_TOP_QA_PHASE:'startup-profile'},
        stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:40000
      });
      if(child.error)throw child.error;
      if(child.status!==0)throw Error('Native startup profile failed: '+(child.stderr||child.stdout));
      const line=child.stdout?.split(/\r?\n/).find(row=>row.startsWith('DKDS_STARTUP '));
      if(!line)throw Error('Missing startup sample: '+condition);
      const {documentMs,firstShownMs,workspaceMs}=JSON.parse(line.slice('DKDS_STARTUP '.length));
      console.log('Native startup sample '+JSON.stringify({condition,pair,hostToNavigationMs:documentMs,
        navigationToWindowMs:firstShownMs-documentMs,windowToWorkspaceMs:workspaceMs-firstShownMs,firstShownMs,workspaceMs}));
    }
  }
  compat.prepare(compatDir);
  const phases=['install','restore','upgrade','updated','uninstall','removed','mcp-close','project-compat','data-center-top','top-observation','status-profile-apply','status-profile-reopen'];
  for(const phase of traceOnly?phases.slice(0,9):phases){
    const started=Date.now();console.log('Native TOP phase start '+phase);
    const child=spawnSync(app,[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:phase},stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:115000});
  if(child.stdout)process.stdout.write(child.stdout);
  if(child.stderr)process.stderr.write(child.stderr);
  console.log('Native TOP phase end '+phase+' elapsedMs='+(Date.now()-started)+' status='+String(child.status)+' error='+String(child.error?.code||''));
  if(child.error)throw child.error;
  if(child.status!==0)throw Error('Native TOP test exited: '+(child.status??child.signal));
  if(phase==='status-profile-apply'||phase==='status-profile-reopen'){
    const expected=phase==='status-profile-reopen'?'imported preference persisted across process restart.':'shared-format fixture rejected wrong schema, Cancel preserved state and Apply saved.';
    const tableMarker=phase==='status-profile-reopen'?'Table spacing transfer persisted.':'Table spacing transfer rejected extras and stayed draft until Apply.';
    if(!child.stdout?.includes(tableMarker))throw Error('Native table spacing import and persistence proof is missing.');
    if(!child.stdout?.includes('PASS native status preferences: '+expected))throw Error('Native status preference acceptance evidence missing.');
    continue;
  }
  if(phase==='top-observation'){
    if(!child.stdout?.includes('PASS native focused TOP observation: owned focus, static semantics, read-only, sibling scope isolation, blocked reload, destruction and main fallback.'))
      throw Error('Native focused TOP observation evidence is missing.');
    continue;
  }
  if(phase==='data-center-top'){
    if(!child.stdout?.includes('PASS native Data Center TOP: live owner append, preserved local draft, original tab handback and fresh reopen.'))
      throw Error('Data Center independent window evidence is missing.');
    if(!child.stdout?.includes('PASS native DKDS multi-TOP: two simultaneous workspaces, reuse, independent draft handback and close.'))
      throw Error('Concurrent native TOP evidence is missing.');
    continue;
  }
  if(phase==='project-compat'){
    if(!child.stdout?.includes('Native WebView2 project migration: opened old project, replayed one sample, saved new copy and reopened through the original UI.'))
      throw Error('Windows project migration UI did not complete.');
    compat.compare(compatDir);
    continue;
  }
  if(phase==='mcp-close'){
    if(!child.stdout?.includes('Native MCP active: cancel kept the service; accepting the scratch-project close prompt.')||
       !child.stdout?.includes('Native MCP close: project guard authorized shutdown and listener was retired.'))
      throw Error('Native MCP active close did not complete through the normal project guard.');
    console.log('PASS native MCP active window close');
    continue;
  }
  if(!child.stdout?.includes('Native TOP: open, reuse, scoped IPC, parameter edit, acknowledgment and reopen passed.'))
    throw Error('Windows test process exited without a completed native TOP result.');
  if(!child.stdout?.includes('Native ZIP lifecycle: '+phase))
    throw Error('Native ZIP '+phase+' did not load and activate.');
  if(phase==='install'){
    if(!child.stdout?.includes('Native window PNG captured without overwrite.'))
      throw Error('Windows own-window capture proof is missing.');
    const dir=join(qa,'screenshots'),names=readdirSync(dir).filter(name=>name.endsWith('.png'));
    if(!child.stdout?.includes('Native own-window WebM played beyond 30 seconds; pause, resume, discard and no-clobber passed.'))
      throw Error('Windows own-window recording proof is missing.');
    const videoDir=join(qa,'recordings'),videos=readdirSync(videoDir).filter(name=>name.endsWith('.webm'));
    if(readdirSync(videoDir).some(name=>name.endsWith('.partial')))throw Error('A recording retained its temporary file.');
    if(readdirSync(dir).some(name=>name.endsWith('.webm'))||readdirSync(videoDir).some(name=>name.endsWith('.png')))
      throw Error('Default destinations mixed screenshots and recordings.');
    if(videos.length!==2||!videos.some(name=>name.endsWith('-2.webm')))
      throw Error('Windows recording count or no-clobber check failed.');
    const played=child.stdout.match(/Played clip SHA-256 ([a-f0-9]{64})\./)?.[1];
    if(!played)throw Error('Windows playback verification digest missing.');
    for(const name of videos){
      const movie=readFileSync(join(videoDir,name));
      if(movie.length<512||movie.subarray(0,4).toString('hex')!=='1a45dfa3')
        throw Error('Windows recording did not produce a real WebM file.');
      if(!name.endsWith('-2.webm')&&createHash('sha256').update(movie).digest('hex')!==played)
        throw Error('Saved file differs from the WebM that Windows played.');
    }

    if(names.length!==2||!names.some(name=>name.endsWith('-2.png')))throw Error('Windows screenshot collision test did not preserve both files.');
    for(const name of names){
      const bytes=readFileSync(join(dir,name));
      if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(16)<320||bytes.readUInt32BE(20)<200)
        throw Error('Windows capture is not a real DKDS-window PNG.');
    }
  }
  if(phase==='install'&&!child.stdout?.includes('Native chrome: custom frame, maximize, restore and protected cancel passed.'))
    throw Error('Windows custom titlebar parity test is missing.');
  if(phase==='install'&&!child.stdout?.includes('Native external TOP: scoped scripts, project isolation, parameter and append-only result passed.'))
    throw Error('Windows external TOP transfer test is missing.');
  if(phase==='install'&&!child.stdout?.includes('Native device: loopback reconnect, one project session across windows, stale rejection and result handback passed.'))
    throw Error('Windows simulator transport test is missing.');
  if(phase==='install'&&!child.stdout?.includes('Native TCP parity: existing service, adapter binding, ordinary and NUL frames, diagnostics and cross-window session passed.'))
    throw Error('Windows TCP compatibility test is missing.');
  if(phase==='install'&&!child.stdout?.includes('Native AI: bound credential, JSON, redirect rejection, SSE and cancellation passed.'))
    throw Error('Windows provider transport test is missing.');
  if(phase==='install'&&!child.stdout?.includes('Native MCP: loopback, authentication, protocol, tool and resource roundtrips passed.'))
    throw Error('Windows MCP protocol and Core test is missing.');
  if(phase==='install'&&!child.stdout?.includes('Native MCP private Serve: opt-in, HTTPS and Tailnet identity enforced; same Core roundtrip passed.'))
    throw Error('Windows private MCP Serve-compatible HTTP and Core test is missing.');
  if(phase==='restore'&&!child.stdout?.includes('Native MCP restart: stored token restored and stop took effect.'))
    throw Error('Windows MCP persisted lifecycle test is missing.');
  console.log('PASS native ZIP: '+phase);
  }
}catch(error){
  testFailed=true;
  throw error;
}finally{
  try{rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
  catch(error){
    // WebView2 can finish flushing its disposable profile after the fixture
    // exits. Only defer known file-in-use errors, and only on a hosted runner.
    const pending=['ENOTEMPTY','EBUSY','EPERM'].includes(error.code);
    if(!testFailed&&!(runnerTemp&&pending))throw error;
    process.stderr.write('Native TOP QA profile cleanup: '+error.code+'\n');
  }
}
