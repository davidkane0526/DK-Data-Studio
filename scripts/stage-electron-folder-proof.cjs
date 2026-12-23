'use strict';
const fs=require('node:fs'),path=require('node:path');
const candidate='99e10194a11e095f9374572be9ca9d05362ce9df',mainJS="  if(window===window.top&&location.protocol===\"file:\")void(async()=>{\n    const report=stage=>window.electronAPI.folderFixtureReport(stage);\n    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));\n    const wait=async(fn)=>{for(let i=0;i<900;i++){if(fn())return;await pause(100);}throw Error(\"folder fixture wait\");};\n    let phase=\"open\";\n    try{\n      await report(\"renderer-ready\");\n      const open=require(\"./project-persistence\").openProject;\n      if(!await open())throw Error(\"A open\");\n      const a=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(!await open())throw Error(\"B open\");\n      const b=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(a===b||!a.artifactStore.has(\"prior-A\")||!b.artifactStore.has(\"prior-B\"))throw Error(\"fixture identity\");\n      const fixtureMenuState=()=>{const menu=document.getElementById(\"importSourceMenu\"),button=document.getElementById(\"importChooseFolderBtn\"),caret=document.getElementById(\"importSourceBtn\"),rect=button?.getBoundingClientRect();console.info(\"[folder-proof:menu] \"+JSON.stringify({capable:window.DKDSIO?.canOpenDataFolder?.()===true,methods:[\"pickDataFolder\",\"folderPage\",\"folderReadOpen\",\"folderReadChunk\",\"folderReadClose\",\"releaseDataFolder\"].map(name=>typeof window.electronAPI?.[name]===\"function\"),exists:!!button,hidden:button?.classList.contains(\"hidden\"),menuHidden:menu?.classList.contains(\"hidden\"),ariaExpanded:caret?.getAttribute(\"aria-expanded\"),buttonRole:button?.getAttribute(\"role\"),buttonTextMatches:button?.textContent.trim()===\"选择文件夹…\",rectVisible:!!rect&&rect.width>0&&rect.height>0,visibility:button?getComputedStyle(button).visibility:null}));};\n      fixtureMenuState();\n      document.addEventListener(\"click\",event=>{const target=event.target?.closest?.(\"button\");if(target?.id===\"importSourceBtn\"||target?.id===\"importChooseFolderBtn\"){console.info(\"[folder-proof:click] \"+target.id+\" trusted=\"+event.isTrusted);setTimeout(fixtureMenuState,100);}},true);\n      document.getElementById(\"importSourceMenu\")?.addEventListener(\"dkds:menu-will-open\",()=>setTimeout(fixtureMenuState,100));\n      await report(\"ready\");phase=\"stage\";\n      await wait(()=>state.importDraft.files.length===70&&state.importDraft.files.some(f=>f.inspection));\n      const files=state.importDraft.files;\n      if(state.activeProjectTabId!==b.id||files.some(f=>!f.directoryLazy||!/^dkds-folder-data:\\/\\//.test(f.path)||!/^dkds-folder-source:\\/\\//.test(f.sourcePath))||files.filter(f=>f.inspection).length!==1||files.filter(f=>f.text).length!==1)throw Error(\"not lazy metadata\");\n      await report(\"staged\");phase=\"append\";\n      const imported=()=>b.artifactStore.list({includeTransient:false}).filter(r=>r.metadata?.importedSource===true&&/^row-\\d\\d\\.csv$/.test(r.source?.name||\"\"));\n      await wait(()=>imported().length===70);\n      if(a.artifactStore.size()!==1||!a.artifactStore.has(\"prior-A\")||!b.artifactStore.has(\"prior-B\")||state.activeProjectTabId!==b.id||state.importDraft.files.length!==0)throw Error(\"wrong owner\");\n      for(const row of imported()){\n        const values=row.columns.map(c=>Array.from(c.values||[]));\n        if(row.rowCount!==3||!values.some(v=>JSON.stringify(v)===\"[0,1,2]\")||!values.some(v=>JSON.stringify(v)===\"[-3,-4,-5]\")||!String(row.source.path).startsWith(\"dkds-folder-source://\"))throw Error(\"row values\");\n      }\n      await report(\"done\");\n    }catch(_){await report(\"failed-\"+phase);}\n  })();";
function one(s,a,b){if(s.split(a).length!==2)throw Error('Fixture seam missing: '+a);return s.replace(a,b);}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows only');
 const root=fs.realpathSync(process.cwd()),workspace=fs.realpathSync(process.env.GITHUB_WORKSPACE);
 if(path.dirname(root)!==workspace||path.basename(root)!=='folder-electron-app')throw Error('Unexpected isolated checkout');
 const actual=require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 if(actual!==candidate)throw Error('Wrong candidate');
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('desktop/main.js',s=>{
  s=one(s,'app.setName(APP_NAME);',`const FIXTURE_ROOT=fs.realpathSync(process.env.DKDS_FOLDER_ROOT||'');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||path.dirname(FIXTURE_ROOT).toLowerCase()!==fs.realpathSync(process.env.RUNNER_TEMP).toLowerCase()||!/^dkds-folder-[a-f0-9]{32}$/i.test(path.basename(FIXTURE_ROOT)))throw Error('Hosted fixture only');
app.setPath('userData',path.join(FIXTURE_ROOT,'profile'));app.setPath('sessionData',path.join(FIXTURE_ROOT,'session'));
app.setName('DKDS Disposable Folder Main');
const fixtureMark=name=>fs.writeFileSync(path.join(FIXTURE_ROOT,name+'.flag'),'ok',{flag:'wx'});
fixtureMark('native-launch');
let fixturePick=0;`);
  s=one(s,'app.setAppUserModelId(APP_ID)','app.setAppUserModelId("com.dk.datastudio.folderproof.electron")');
  s=one(s,'title: APP_NAME,','title: "DKDS Disposable Folder Main",');
  s=one(s,'  primaryWindow = win;','  primaryWindow = win;\n  fixtureMark("window-created");\n  win.webContents.once("did-finish-load",()=>fixtureMark("page-loaded"));\n  win.on("page-title-updated",event=>event.preventDefault());');
  s=one(s,'app.whenReady().then(() => {','app.whenReady().then(() => {\n  fixtureMark("native-ready");');
  s=one(s,"  ipcMain.handle('files:openProject', async () => {",`  ipcMain.handle('folder-fixture:report',(event,stage)=>{
    if(event.sender!==primaryWindow?.webContents||event.senderFrame!==event.sender.mainFrame||!['renderer-ready','ready','staged','done','failed-open','failed-stage','failed-append'].includes(stage))throw Error('Fixture marker denied');
    fixtureMark(stage);
  });
  ipcMain.handle('files:openProject', async () => {
    const fixtureFile=path.join(FIXTURE_ROOT,fixturePick++===0?'A.dkds.json':'B.dkds.json');
    const parsed=DKDSProjectFormat.parseProjectBytes(fs.readFileSync(fixtureFile));getProjectFileSafety().registerOpen(fixtureFile);
    return {path:fixtureFile,project:parsed.project,encoding:parsed.encoding};
  });
  ipcMain.handle('folder-fixture:unused-original-openProject', async () => {`);
  s=one(s,'  lanUpdater.start();','  /* Hosted fixture: no production update service. */');
  return s;
 });
 edit('desktop/preload.js',s=>one(s,'  isElectronApp: true,',"  isElectronApp: true,\n  folderFixtureReport:stage=>ipcRenderer.invoke('folder-fixture:report',stage),"));
 edit('src/app/modules/startup.js',s=>one(s,"  window.DKDSPlugins?.events?.emit?.('app:ready',{state,auxiliary:false});","  window.DKDSPlugins?.events?.emit?.('app:ready',{state,auxiliary:false});\n"+mainJS));
 edit('src/app/modules/floating-docks.js',s=>one(s,'setTimeout(()=>{void checkUpdatesOnStartup();},2000);','/* Hosted fixture: do not poll production updates. */'));
}
if(require.main===module)stage();module.exports={stage,mainJS};
