'use strict';
// Actual WebView2 and Windows popup menu witness, only disposable hosted
// Windows. No debugger, remote automation, user profile, or instrument.
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process'),readline=require('node:readline'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted Windows only.');
const rootName='dkds-native-recording-ui-'+randomUUID().replaceAll('-','');
const root=path.join(process.env.RUNNER_TEMP,rootName),qa=path.join(root,'native-zip-fixture'),profile=path.join(root,'webview'),recordings=path.join(qa,'recordings');
fs.mkdirSync(root);fs.mkdirSync(recordings,{recursive:true});
const sentinel=path.join(recordings,'disposable-sentinel');fs.writeFileSync(sentinel,'unrelated fixture bytes',{flag:'wx'});
const read=file=>fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
const one=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Recording witness input seam changed: '+a);return s.replace(a,()=>b);};
let helper=read('scripts/tauri-project-follower-native-input.ps1');
helper=one(helper,"'FocusOwner','Click','CancelShare','ConfirmShare','VerifyDebugListener'","'FocusOwner','Click','Pick30','PickFallback'");
helper=helper.replaceAll('DKDS Disposable LAN Witness','DKDS Disposable Recording UI Witness');
// Reuse exact owned root and CSS->native physical click checks; remove the
// unrelated modal workflow from the generated helper. The popup fragment
// adds only the two fixed native recording menu choices.
const end=helper.indexOf('$deadline=[DateTime]::UtcNow.AddSeconds(10)');
if(end<0)throw Error('Input helper click seam missing.');
helper=helper.slice(0,end)+read('scripts/tauri-recording-proof-menu.ps1');
helper=one(helper,'  private const int MaxDepth=5,MaxRows=32;',read('scripts/tauri-recording-proof-menu.cs')+'\n  private const int MaxDepth=5,MaxRows=32;');
const input=path.join(root,'recording-input.ps1');fs.writeFileSync(input,helper,{flag:'wx'});
const app=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
const child=spawn(app,[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'native-recording-ui-proof'},
  stdio:['ignore','pipe','pipe']});
const lines=[],waiters=[];
let result=null,spawnError=null;
function onLine(line){console.log(line);lines.push(line);for(const wake of waiters.splice(0))wake();}
readline.createInterface({input:child.stdout}).on('line',onLine);readline.createInterface({input:child.stderr}).on('line',onLine);
child.on('error',error=>{spawnError=error;for(const wake of waiters.splice(0))wake();});
const complete=new Promise(resolve=>child.on('close',(code,signal)=>{result={code,signal};for(const wake of waiters.splice(0))wake();resolve(result);}));
const deadline=Date.now()+180000;
async function find(predicate){
  for(;;){
    const row=lines.find(predicate);if(row)return row;
    if(spawnError)throw spawnError;if(result)throw Error('Recording UI fixture exited early '+JSON.stringify(result));
    if(Date.now()>deadline)throw Error('Recording UI fixture timed out.');
    await new Promise(resolve=>{const timer=setTimeout(resolve,200);waiters.push(()=>{clearTimeout(timer);resolve();});});
  }
}
function native(action,args=[]){
  const res=spawnSync('pwsh',['-NoLogo','-NoProfile','-File',input,'-OwnerPid',String(child.pid),'-Action',action,...args.map(String)],{encoding:'utf8',timeout:25000});
  if(res.stdout)process.stdout.write(res.stdout);if(res.stderr)process.stderr.write(res.stderr);
  if(res.error)throw res.error;if(res.status!==0)throw Error('Exact owned native recording input failed: '+action);
  if(action.startsWith('Pick')&&!res.stdout?.includes('DKDS_RECORDING_MENU_SELECTED '+action))throw Error('Missing real native popup selection marker.');
}
function strictVerify(saved){
  assert.equal(saved.panelRestore,true);assert.equal(saved.fallback,true);
  assert.equal(typeof saved.name,'string');assert.match(saved.name,/^[^\\/:*?"<>|]+\.mp4$/u);
  assert.equal(typeof saved.path,'string');
  const expected=path.join(recordings,saved.name);
  // Compare the returned native path with the exact new scratch basename
  // before touching any output. Win32 may return a verbatim drive prefix.
  const normal=value=>path.normalize(value.startsWith('\\\\?\\')?value.slice(4):value).toLowerCase();
  assert.equal(normal(saved.path),normal(expected),'returned path is the exact disposable MP4');
  assert(Number.isInteger(saved.width)&&Number.isInteger(saved.height)&&saved.width>0&&saved.height>0&&
    saved.width%2===0&&saved.height%2===0&&saved.width*saved.height<=1280*720);
  assert.equal(saved.oddSource,true);
  assert(Number.isInteger(saved.sourceWidth)&&Number.isInteger(saved.sourceHeight)&&saved.sourceWidth>0&&saved.sourceHeight>0);
  assert(saved.sourceWidth%2!==0||saved.sourceHeight%2!==0,'hosted real WebView2 must retain natural odd WGC geometry');
  assert.equal(saved.width,saved.sourceWidth+(saved.sourceWidth%2));
  assert.equal(saved.height,saved.sourceHeight+(saved.sourceHeight%2));
  assert(Number.isInteger(saved.accepted)&&saved.accepted>=25&&saved.accepted<600);
  const rows=fs.readdirSync(recordings);assert.equal(rows.length,3,'exact MP4, WebM and sentinel; no private output remains');
  const webms=rows.filter(name=>name.endsWith('.webm'));assert.equal(webms.length,1);
  assert.equal(rows.filter(name=>name.endsWith('.mp4')).length,1);assert(rows.includes(saved.name));assert(rows.includes(path.basename(sentinel)));
  for(const [file,signature,offset] of [[expected,'66747970',4],[path.join(recordings,webms[0]),'1a45dfa3',0]]){
    const stat=fs.lstatSync(file);assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>512&&stat.size<64*1024*1024);
    const bytes=fs.readFileSync(file);assert.equal(bytes.subarray(offset,offset+4).toString('hex'),signature);
    console.log('PRODUCT RECORDING UI FILE '+path.extname(file)+' '+bytes.length+' bytes SHA256 '+createHash('sha256').update(bytes).digest('hex'));
  }
  assert.equal(fs.readFileSync(sentinel,'utf8'),'unrelated fixture bytes');
  const decoder=spawnSync('cargo',['+stable','test','--locked','--release','--manifest-path','src-tauri/Cargo.toml',
    '--features','top-ci,preview-updater,native-project-sharing,native-window-recording-internal',
    'screenshot_ipc::native_recording_engine::proof::actual_product_ui_saved_mp4_decode','--','--nocapture','--test-threads=1'],
    {env:{...process.env,DKDS_NATIVE_CAPTURE_PROOF:'1',DKDS_CAPTURE_UI_ROOT:rootName,DKDS_CAPTURE_UI_FILE:saved.name,
      DKDS_CAPTURE_UI_WIDTH:String(saved.width),DKDS_CAPTURE_UI_HEIGHT:String(saved.height),DKDS_CAPTURE_UI_SOURCE_WIDTH:String(saved.sourceWidth),
      DKDS_CAPTURE_UI_SOURCE_HEIGHT:String(saved.sourceHeight),DKDS_CAPTURE_UI_ACCEPTED:String(saved.accepted)},
      encoding:'utf8',timeout:180000});
  if(decoder.stdout)process.stdout.write(decoder.stdout);if(decoder.stderr)process.stderr.write(decoder.stderr);
  if(decoder.error)throw decoder.error;assert.equal(decoder.status,0);
  const proof=decoder.stdout?.split(/\r?\n/).filter(row=>row.includes('PRODUCT NATIVE UI MP4 DECODE PASS:'));
  assert.equal(proof.length,1);assert(proof[0].includes('decoded='+saved.accepted+' dimensions='+saved.width+'x'+saved.height+' source='+saved.sourceWidth+'x'+saved.sourceHeight+' noAudio=true changingMarker=true'));
}
(async()=>{
  try{
    const marker='DKDS_RECORDING_UI_READY ';
    for(const stage of ['native-start','native-stop','fallback-start','fallback-stop']){
      const line=await find(row=>row.startsWith(marker)&&JSON.parse(row.slice(marker.length)).stage===stage);
      const row=JSON.parse(line.slice(marker.length));
      native('FocusOwner');native('Click',['-X',row.x,'-Y',row.y,'-Width',row.width,'-Height',row.height,'-Scale',row.scale]);
      if(stage==='native-start')native('Pick30');
      if(stage==='fallback-start')native('PickFallback');
    }
    const savedMarker='DKDS_RECORDING_UI_SAVED ';
    const line=await find(row=>row.startsWith(savedMarker));
    const saved=JSON.parse(line.slice(savedMarker.length));
    const exited=await Promise.race([complete,new Promise((_,reject)=>setTimeout(()=>reject(Error('Recording UI fixture did not exit')),10000))]);
    assert.equal(exited.code,0);
    strictVerify(saved);
    console.log('PRODUCT NATIVE WEBVIEW2 RECORDING UI PASS: native-menu-30=true trusted-start-stop=true mp4-decoded=true odd-source-padded=true panel-restore=true explicit-webm-fallback=true unrelated-preserved=true');
  }finally{
    if(!result){child.kill();await Promise.race([complete,new Promise(resolve=>setTimeout(resolve,5000))]);}
    try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){
      if(!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;
      console.error('Disposable native recording UI cleanup: '+error.code);
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
