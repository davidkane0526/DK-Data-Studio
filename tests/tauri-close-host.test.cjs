'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const token=n=>n.toString(16).padStart(32,'0');
const flush=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({protocol='http:',hostname='tauri.localhost',pathname='/src/index.html',ready=true}={}){
  let time=0,nextTimer=0;
  const timers=new Map(),calls=[],prompts=[];
  const clock={
    setTimeout(fn,ms=0){const key=++nextTimer;timers.set(key,{fn,at:time+ms});return key;},
    clearTimeout(key){timers.delete(key);},
    advance(ms){
      const until=time+ms;
      for(;;){
        const next=[...timers].filter(([,row])=>row.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];
        if(!next)break;
        const [key,{fn,at}]=next;time=at;timers.delete(key);fn();
      }
      time=until;
    }
  };
  const win=Object.assign(new EventTarget(),{
    location:{protocol,hostname,pathname},
    __TAURI__:{core:{async invoke(name,args){calls.push({name,token:args.token,allow:args.allow});}}},
    DKDSUI:{dialogs:{show:(spec)=>new Promise(resolve=>prompts.push({spec,resolve}))}},
  });
  let liveSlices={};
  win.DKDSPlugins={project:{serialize:()=>liveSlices,restore:value=>{liveSlices=structuredClone(value);}}};
  const context=vm.createContext({window:win,structuredClone,CustomEvent,AbortController,performance:{now:()=>time},
    setTimeout:clock.setTimeout,clearTimeout:clock.clearTimeout});
  for(const file of ['src/core/data/edit-memory.js','src/core/data/artifact-store.js','src/core/data/model.js','src/core/project/history.js','src/core/project/format.js','src/core/host/tauri-close-host.js'])
    vm.runInContext(read(file),context,{filename:file});
  const D=win.DKDSData,state={projectTabs:[],projectTabSeq:0,mainView:{}};
  const foundation={setStatus(){},projectBaseName:value=>value};
  function load(file){
    const module={exports:{}};
    const loadDependency=id=>{
      if(id==='./context')return {state,$:()=>null};
      if(id==='./foundation')return foundation;
      if(id==='./lan-owner-projection')return load('src/app/modules/lan-owner-projection.js');
      throw Error('Unexpected Core module dependency: '+id);
    };
    vm.runInContext('(function(require,module){'+read(file)+'\n})',context,{filename:file})(loadDependency,module);
    return module.exports;
  }
  const tabs=load('src/app/modules/project-tabs-history.js'),projects=load('src/app/modules/project-persistence.js');
  const deps={projectTabs:tabs,projects,
    workspace:{clearMainView(){},refreshOpenAnalysisPage(){},renderAll(){},scheduleMainPlotRelayout(){}},
    windows:{prewarmDedicatedPluginWindows(){}}};
  tabs.configure(deps);projects.configure(deps);
  const table=value=>D.createTable({id:'data:sample',columns:[{key:'x',values:[value]}]});
  function add(title,value){
    const t=tabs.blankProjectTab(title);
    t.projectId='project:'+title;
    t.artifactStore.add(table(value));
    state.projectTabs.push(t);
    tabs.switchProjectTab(t.id);
    return t;
  }
  if(ready&&win.DKDSTauriCloseHost)assert.equal(win.DKDSTauriCloseHost.install(tabs.prepareApplicationClose),true);
  return {win,clock,calls,prompts,state,tabs,add,table,slices:()=>liveSlices,
    request:(n,ms=100)=>win.DKDSTauriCloseHost.request(token(n),ms),
    expected:(n,allow)=>({name:'project_close_response',token:token(n),allow})};
}

test('bridge is local-main-only and cannot authorize an unready or unmounted owner',async()=>{
  for(const origin of [{hostname:'example.invalid'},{hostname:'localhost'},{pathname:'/elsewhere.html'}]){
    assert.equal(fixture(origin).win.DKDSTauriCloseHost,undefined);
  }
  const f=fixture({protocol:'tauri:',hostname:'localhost',ready:false});
  await f.request(1);
  assert.deepEqual(f.calls,[f.expected(1,false)]);
  assert.equal(f.win.DKDSTauriCloseHost.install(f.tabs.prepareApplicationClose),true);
  assert.equal(f.win.DKDSTauriCloseHost.install(()=>()=>true),false);
  await f.request(2);
  assert.deepEqual(f.calls,[f.expected(1,false),f.expected(2,false)]);
});

test('saved checkpoints clear stale dirty badges and include live data on every project tab',async()=>{
  const f=fixture(),older=f.add('inactive',1),current=f.add('active',2);
  current.dirty=true; // A stale UI marker must not cause an exit prompt.
  await f.request(1);
  assert.equal(f.prompts.length,0);
  assert.deepEqual(f.calls,[f.expected(1,true)]);

  older.artifactStore.upsert(f.table(12));
  assert.equal(older.dirty,false); // An inactive tab can change before a UI badge updates.
  const close=f.request(2);await flush();
  assert.equal(f.prompts.length,1);
  const {spec,resolve}=f.prompts[0];
  assert.equal(spec.meta[0].value,'inactive');
  assert.equal(spec.defaultAction,'cancel');
  assert(spec.actions.some(action=>action.id==='cancel'&&action.autofocus));
  resolve('cancel');
  await close;
  assert.equal(f.state.projectTabs[0],older);
  assert.equal(older.artifactStore.get('data:sample').columns[0].values[0],12);
  assert.deepEqual(f.calls,[f.expected(1,true),f.expected(2,false)]);
});

test('live plugin edits participate in the same saved checkpoint and discard must be explicit',async()=>{
  const f=fixture(),active=f.add('active',1);
  f.slices().module={points:[1,2]}; // Not an Artifact Store transaction.
  active.dirty=false;
  const pending=f.request(7);await flush();
  assert.equal(f.prompts[0].spec.meta[0].value,'active');
  f.prompts[0].resolve('discard');
  await pending;
  assert.deepEqual(f.calls,[f.expected(7,true)]);
  assert.equal(f.state.projectTabs.length,1,'Guard approval does not delete tabs or write project files.');
});

test('any edit during confirmation or a tab switch away and back invalidates consent',async()=>{
  for(const change of ['artifact','slice','activation','new tab']){
    const f=fixture(),older=f.add('inactive',1),current=f.add('active',2);
    current.artifactStore.upsert(f.table(3));
    const pending=f.request(3);await flush();
    assert.equal(f.prompts.length,1);
    if(change==='artifact')older.artifactStore.upsert(f.table(4));
    if(change==='slice')f.slices().module={update:true};
    if(change==='activation'){f.tabs.switchProjectTab(older.id);f.tabs.switchProjectTab(current.id);}
    if(change==='new tab')f.add('new',5);
    f.prompts[0].resolve('discard');
    await pending;
    assert.deepEqual(f.calls,[f.expected(3,false)],change);
  }
});

test('existing close-event veto, rejected promise and later writes all fail closed',async()=>{
  for(const kind of ['veto','preventDefault','rejection','late edit']){
    const f=fixture(),tab=f.add('untitled',1);
    let release;
    f.win.addEventListener('dkds:prepare-to-close',ev=>{
      if(kind==='preventDefault'){ev.preventDefault();return;}
      if(kind==='veto')ev.detail.waitUntil(false);
      if(kind==='rejection')ev.detail.waitUntil(Promise.reject(Error('synthetic')));
      if(kind==='late edit')ev.detail.waitUntil(new Promise(resolve=>{release=resolve;}));
    });
    const pending=f.request(4);
    if(kind==='late edit'){await flush();tab.artifactStore.upsert(f.table(2));release(true);}
    await pending;
    assert.deepEqual(f.calls,[f.expected(4,false)],kind);
  }
});

test('repeated attempts, expiry and a late modal response cannot close a later window request',async()=>{
  const f=fixture(),tab=f.add('edited',1);
  tab.artifactStore.upsert(f.table(2));
  const first=f.request(1,20);await flush();
  await f.request(1,20); // Missing repeated close must not stack another prompt.
  assert.equal(f.prompts.length,1);
  f.clock.advance(20);await first;
  assert.equal(f.prompts[0].spec.signal.aborted,true);
  const second=f.request(2,20);await flush();
  f.prompts[0].resolve('discard');
  await flush();
  assert.deepEqual(f.calls,[f.expected(1,false)]);
  f.prompts[1].resolve('discard');
  await second;
  assert.deepEqual(f.calls,[f.expected(1,false),f.expected(2,true)]);
});

test('an unresponsive existing quit participant is bounded by the renderer deadline',async()=>{
  const f=fixture();f.add('clean',1);
  f.win.addEventListener('dkds:prepare-to-close',ev=>ev.detail.waitUntil(new Promise(()=>{})));
  const first=f.request(5,20);
  await flush();
  assert.deepEqual(f.calls,[]);
  f.clock.advance(20);
  await first;
  assert.deepEqual(f.calls,[f.expected(5,false)]);
});

test('only native main close requests use scoped IPC, not a general-purpose window permission',()=>{
  const capabilities=JSON.parse(read('src-tauri/capabilities/main-project.json'));
  assert.deepEqual(capabilities.windows,['main']);
  assert.equal(capabilities.remote,undefined);
  assert(capabilities.permissions.includes('allow-project-close-response'));
  assert(!capabilities.permissions.some(value=>/core:.*(?:window|event)/.test(value)));
  const main=read('src-tauri/src/main.rs'),ipc=read('src-tauri/src/close_ipc.rs');
  assert.match(main,/CloseRequested \{ api, \.\. \} if window\.label\(\) == "main" => \{\s*api\.prevent_close\(\);\s*close_ipc::request\(window\)/);
  assert.match(main,/PageLoadEvent::Started[\s\S]*PendingWindowClose>\(\)\.invalidate\(\)/);
  assert.match(ipc,/project_close_response[\s\S]*local_main\(&window\)\?[\s\S]*run_on_main_thread[\s\S]*local_main\(&target\)[\s\S]*gate\.resolve\(&token, allow, Instant::now\(\)\)[\s\S]*if let Some\(_intent\) = intent \{[\s\S]*target\.destroy\(\)/);
  assert.match(ipc,/CloseIntent::Install \{ generation, version \}[\s\S]*install_approved\(&target, generation, &version\);\s*return;/);
  assert.match(read('src/index.html'),/core\/host\/tauri-close-host\.js/);
  assert.match(read('src/app/modules/startup.js'),/DKDSTauriCloseHost\?\.install\(prepareApplicationClose\)/);
});

test('trusted deferred defaults fill only missing checkpoint data and still detect later real edits',async()=>{
  const f=fixture(),tab=f.add('initial',1),name='builtin.deferred';
  const previous=tab.savedCheckpoint;
  const record=f.tabs.captureDeferredPluginBaseline(tab,name);
  f.slices()[name]={setting:1};
  // Restoration can synchronously take the usual tab snapshot.
  f.tabs.captureActiveProjectTab();
  assert.equal(record({setting:1}),true);
  assert.equal(tab.savedCheckpoint.data,previous.data);
  assert.equal(f.tabs.captureDeferredPluginBaseline(tab,name),null);
  f.clock.advance(20000);
  await f.request(31);
  assert.deepEqual(f.calls,[f.expected(31,true)]);
  f.slices()[name].setting=2;
  const pending=f.request(32);await flush();
  assert.equal(f.prompts.length,1);
  f.prompts[0].resolve('cancel');await pending;
  assert.deepEqual(f.calls,[f.expected(31,true),f.expected(32,false)]);
});

test('deferred defaults never clear edits to another slice, data, or captured settings',async()=>{
  for(const dirty of ['slice','data','other-value','remount']){
    const f=fixture(),tab=f.add('initial',1),plugin='builtin.deferred';
    const record=f.tabs.captureDeferredPluginBaseline(tab,plugin);
    f.slices()[plugin]={setting:1};
    if(dirty==='slice')f.slices().existing={edited:true};
    if(dirty==='data')tab.artifactStore.upsert(f.table(31));
    if(dirty==='other-value'){
      f.slices()[plugin].setting=2;
      f.tabs.captureActiveProjectTab();
    }
    if(dirty==='remount'){f.tabs.mountProjectTab(tab);f.slices()[plugin]={setting:9};}
    assert.equal(record({setting:1}),dirty==='slice'||dirty==='data');
    const pending=f.request(33);await flush();
    assert.equal(f.prompts.length,1,dirty);
    f.prompts[0].resolve('cancel');await pending;
    assert.deepEqual(f.calls,[f.expected(33,false)]);
  }
});

test('normal Windows quit requests runtime Exit only after the exact approved sole-owner cleanup',()=>{
  const ipc=read('src-tauri/src/close_ipc.rs'),main=read('src-tauri/src/main.rs'),smoke=read('scripts/smoke-tauri-startup.ps1');
  assert.match(ipc,/reserve_main_quit\(\|\|state\.arm_quit\(\)\)[\s\S]*if approved_api_exit_allowed\(&app\)[\s\S]*target\.set_enabled\(false\)[\s\S]*!enabled[\s\S]*retire_main_resources\(&app\)[\s\S]*if approved_api_exit_allowed\(&app\)\{\s*app\.exit\(0\)/);
  assert.match(ipc,/windows_platform&&!destroy_control&&authorized&&!activity_busy&&managed_webviews==1&&main_present/);
  assert.match(ipc,/let windows=app\.webview_windows\(\)[\s\S]*windows\.len\(\),windows\.contains_key\("main"\)/);
  assert.match(ipc,/GITHUB_ACTIONS[\s\S]*RUNNER_ENVIRONMENT[\s\S]*github-hosted[\s\S]*diagnose-approved-destroy-first/);
  assert.doesNotMatch(ipc,/std::process::exit|taskkill|TerminateProcess/);
  assert.match(main,/fn local_main\(window: &WebviewWindow\)[\s\S]*quit_authorized\(\)[\s\S]*return Err\("Application quit has already been approved\."/);
  assert.match(main,/RunEvent::ExitRequested\s*\{\.\.\}=>\{\s*startup_trace::mark\("close-runtime-exit-requested"\);\s*app\.state::<close_ipc::PendingWindowClose>\(\)\.mark_exit_requested\(\);\s*\},\s*tauri::RunEvent::Exit=>\{\s*startup_trace::mark\("close-runtime-exit"\);\s*let close=app\.state::<close_ipc::PendingWindowClose>\(\);\s*#\[cfg\(all\(windows,target_arch="x86_64",feature="preview-updater"\)\)\]\s*if let Some\(\(version,digest\)\)=close\.take_pulse_restart\(\)\{\s*if app\.state::<signed_bundled_tool::Authority>\(\)\.promote_approved_restart\(&version,&digest\)\.is_err\(\)\{\s*eprintln!\([^;]+\);return;\s*\}\s*\}\s*if close\.restart_approved\(\)\{tauri::process::restart\(&app\.env\(\)\);\}\s*\}/);
  assert.equal((main.match(/\.promote_approved_restart\(/g)||[]).length,1);
  assert.doesNotMatch(ipc,/\.promote_approved_restart\(/);
  assert.match(ipc,/pub fn restart_approved\(&self\)->bool\{self\.quit_authorized\(\)&&self\.5\.load\(Ordering::Acquire\)\}/);
  assert.match(ipc,/pub fn take_pulse_restart\(&self\)->Option<\(String,String\)>\s*\{\s*if !self\.restart_approved\(\)\{return None;\}\s*self\.6\.lock\(\)\.ok\(\)\?\.take\(\)\s*\}/);
  assert.match(ipc,/gate\.resolve\(&token, allow, Instant::now\(\)\)[\s\S]*reserve_main_quit\(\|\|state\.arm_quit\(\)\)[\s\S]*if let CloseIntent::SignedPulseRestart\{version,digest\}=_intent\{\s*if !target\.state::<crate::signed_bundled_tool::Authority>\(\)\.approved_candidate\(&version,&digest\)\.unwrap_or\(false\)\{\s*state\.cancel_quit\(\);return;\s*\}\s*if let Ok\(mut pulse\)=state\.6\.lock\(\)\{\s*\*pulse=Some\(\(version,digest\)\);state\.5\.store\(true,Ordering::Release\);\s*\}else\{state\.cancel_quit\(\);return;\}\s*\}\s*startup_trace::mark\("close-authorized"\)/);
  assert.match(smoke,/CloseMethod = "production"/);
  assert.match(smoke,/-not \$stages\.ContainsKey\("close-authorized"\) -and \$process\.CloseMainWindow\(\)/);
  assert.match(smoke,/-not \$process\.HasExited -or \$process\.ExitCode -ne 0/);
  assert.match(smoke,/close-main-resource-cleanup-complete[\s\S]*close-runtime-exit-requested[\s\S]*close-runtime-exit/);
});
