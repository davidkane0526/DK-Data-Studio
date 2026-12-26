'use strict';
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),{spawnSync}=require('node:child_process'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REPOSITORY!=='davidkane0526/DK-Data-Studio'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted Windows only');
const root=path.resolve(__dirname,'../../..'),out=path.join(process.env.RUNNER_TEMP,'plugin-toolbar-layout-evidence');
fs.mkdirSync(out,{recursive:false});const tmp=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'toolbar-renderer-'));
const edge=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles].filter(Boolean).map(p=>path.join(p,'Microsoft','Edge','Application','msedge.exe')).find(p=>fs.existsSync(p));
if(!edge)throw Error('Windows Chromium unavailable');
const fixtures=JSON.parse(fs.readFileSync(path.join(__dirname,'exact-host-toolbar-fixtures.json'),'utf8'));
function extract(h){const st=h.indexOf('<div class="plugin-manager-toolbar-card">');assert(st>=0);let depth=0;for(const x of h.slice(st).matchAll(/<\/?div(?:\s[^>]*)?>/g)){depth+=x[0].startsWith('</')?-1:1;if(!depth)return h.slice(st,st+x.index+x[0].length);}throw Error('Actual toolbar extraction failed');}
assert.equal(extract(fs.readFileSync(path.join(root,'src/index.html'),'utf8')),fixtures.electron.toolbar,'Exact candidate native toolbar');
for(const k of ['electron','tauri'])assert.match(fixtures[k].source,/^[0-9a-f]{40}$/);
const core=pathToFileURL(path.join(root,'src/core.css')).href,mobile=pathToFileURL(path.join(root,'src/mobile.css')).href;
const scenarios=[];
for(const host of ['electron','tauri'])for(const width of [1440,1200,1008,920,760,600,480,360])scenarios.push({host,width,height:704,profile:'desktop'});
for(const width of [1440,1200,1008,760,520,360])scenarios.push({host:'tauri',width,height:704,profile:'desktop-extra-export'});
for(const host of ['electron','tauri'])for(const width of [1008,760,480,360])scenarios.push({host,width,height:704,profile:'native-mobile'});
const setup=(row)=> {
 const nativeMobile=row.profile==='native-mobile';
 const action=row.host==='tauri'&&!nativeMobile;
 const browserHost=nativeMobile?'mobile':'desktop';
 const toolbar=fixtures[row.host].toolbar;
 return '<!doctype html><html data-dkds-host="'+browserHost+'" class="'+(nativeMobile?'react-native-client native-client':'')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="'+core+'">'+(nativeMobile?'<link rel="stylesheet" href="'+mobile+'">':'')+'</head><body class="dkds-modern-ui"><section id="pluginManagerPage" class="analysis-page core-analysis-page dkds-material-role-surface"><div class="analysis-page-header plugin-manager-header"><div><h2>插件管理</h2></div></div><div class="analysis-page-body plugin-manager-body">'+toolbar+'</div></section><script>(()=>{const show=(id,yes)=>{const x=document.getElementById(id);if(x)x.hidden=!yes;};show("pluginManagerAuthorJsBtn",'+String(action)+');show("pluginManagerExportJsBtn",'+String(row.profile==='desktop-extra-export')+');show("pluginManagerAuthorPythonBtn",'+String(!nativeMobile)+');show("pluginManagerOpenFolderBtn",'+String(!nativeMobile)+');'+(action?'document.getElementById("pluginManagerInstallBtn").textContent="安装 / 更新 ZIP";':'')+'})();</script></body></html>';
};
function measure(doc,win,scenario){
 const card=doc.querySelector('.plugin-manager-toolbar-card'),filters=doc.querySelector('.plugin-manager-filter-group'),actions=doc.querySelector('.plugin-manager-action-group');
 const scrollHost=card.closest('.analysis-page-body');scrollHost.scrollTop=0;scrollHost.scrollLeft=0;
 const r=x=>{const v=x.getBoundingClientRect();return {x:v.x,y:v.y,w:v.width,h:v.height};};
 const visible=x=>{const a=r(x),s=win.getComputedStyle(x);return a.w>1&&a.h>1&&s.display!=='none'&&s.visibility!=='hidden';};
 const all=[...card.querySelectorAll('.plugin-manager-search-wrap,.plugin-manager-filter-group>label,.plugin-manager-action-group>button')].filter(visible);
 const buttons=[...actions.querySelectorAll('button')].filter(visible);
 const focus=[...card.querySelectorAll('input,select,button')].filter(x=>visible(x)&&!x.disabled);
 const ordered=focus.map(x=>x.id);let keyboard=true;
 for(const x of focus){x.focus({preventScroll:true});if(doc.activeElement!==x||x.tabIndex<0)keyboard=false;}
 if(doc.activeElement?.blur)doc.activeElement.blur();scrollHost.scrollTop=0;scrollHost.scrollLeft=0;
 const rects=all.map(x=>({id:x.id||x.querySelector('input,select')?.id||x.tagName,rect:r(x)}));
 const parent=r(card),filter=r(filters),group=r(actions),overlaps=[];
 for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++){const a=rects[i].rect,b=rects[j].rect;if(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1)overlaps.push([rects[i].id,rects[j].id]);}
 const outside=rects.filter(({rect:a})=>a.x<parent.x-1||a.x+a.w>parent.x+parent.w+1||a.y<parent.y-1||a.y+a.h>parent.y+parent.h+1).map(x=>x.id);
 const rowGroups=[];
 for(const button of buttons){const v=r(button),match=rowGroups.find(row=>Math.abs(row.y-v.y)<3);if(match)match.items.push({id:button.id,rect:v});else rowGroups.push({y:v.y,items:[{id:button.id,rect:v}]});}
 const viewportOutside=rects.filter(({rect:a})=>a.x<0||a.x+a.w>win.innerWidth+1||a.y<0||a.y+a.h>win.innerHeight+1).map(x=>x.id);
 return {scenario,viewport:[win.innerWidth,win.innerHeight],contentHeight:scrollHost.clientHeight,viewportOutside,card:parent,filter,actions:group,actionDisplay:win.getComputedStyle(actions).display,toolbarDisplay:win.getComputedStyle(card).display,scroll:[card.scrollWidth,card.clientWidth],keyboard,ordered,rects,outside,overlaps,rows:rowGroups,buttons:buttons.map(x=>x.id)};
}
const scenarioData=scenarios.map(s=>({scenario:s,html:setup(s)}));
const parentHtml='<!doctype html><html><head><meta charset="UTF-8"><style>body{margin:0;background:#f2f4f7;font:14px system-ui}section{margin:6px 10px;padding:7px;background:white}iframe{display:block;border:1px solid #dce1e8;}pre{white-space:pre-wrap}</style></head><body><pre id="result"></pre><div id="cases"></div><script>const measure='+measure.toString()+';const cases='+JSON.stringify(scenarioData).replace(/<\//g,'<\\/')+';Promise.all(cases.map(({scenario,html})=>new Promise(resolve=>{const section=document.createElement("section");section.append(scenario.host+" · "+scenario.profile+" · "+scenario.width+"×"+scenario.height);const frame=document.createElement("iframe");frame.width=scenario.width;frame.height=scenario.height;frame.onload=()=>{try{resolve(measure(frame.contentDocument,frame.contentWindow,scenario))}catch(e){resolve({scenario,error:String(e)})}};frame.srcdoc=html;section.append(frame);document.getElementById("cases").append(section)}))).then(rows=>{document.getElementById("result").textContent=JSON.stringify(rows)});</script></body></html>';
const page=path.join(tmp,'matrix.html');fs.writeFileSync(page,parentHtml);
const p=spawnSync(edge,['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--user-data-dir='+path.join(tmp,'profile'),'--virtual-time-budget=10000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:8*1024*1024});
if(p.error||p.status!==0)throw Error('Hosted Windows Chromium matrix failed '+(p.error?.message||p.status));
const match=/<pre id="result">(\[.*?\])<\/pre>/s.exec(p.stdout);if(!match)throw Error('Actual renderer geometry missing');
const rows=JSON.parse(match[1].replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>'));assert.equal(rows.length,scenarios.length);
fs.writeFileSync(path.join(out,'layout-matrix.json'),JSON.stringify(rows,null,2));
for(const row of rows){
 const s=row.scenario,key=[s.host,s.profile,s.width].join('/');
 if(row.error)throw Error(key+' '+row.error);
 assert.deepEqual(row.viewport,[s.width,s.height],key+' actual iframe viewport');
 assert.equal(row.overlaps.length,0,key+' overlap '+JSON.stringify(row.overlaps));
 assert.equal(row.outside.length,0,key+' outside '+JSON.stringify(row.outside));
 assert(row.contentHeight>=row.card.h&&row.card.y>=0&&row.card.y+row.card.h<=s.height+1,key+' actual visible parent content '+JSON.stringify([row.contentHeight,row.card]));
 assert.equal(row.viewportOutside.length,0,key+' viewport clipping '+JSON.stringify(row.viewportOutside));
 assert(row.scroll[0]<=row.scroll[1]+1,key+' horizontal overflow '+row.scroll.join('/'));
 assert(row.keyboard,key+' actual focusability');
 assert.equal(row.ordered[0],'pluginManagerSearch',key+' keyboard search first');
 assert(row.ordered.includes('pluginManagerInstallBtn'),key+' install preserved');
 if(s.profile==='native-mobile'){
  assert.equal(row.actionDisplay,'contents',key+' native-mobile projection');
  assert.equal(row.toolbarDisplay,'grid',key+' native-mobile exact grid');
  assert.deepEqual(row.buttons,['pluginManagerInstallBtn'],key+' no desktop-only buttons');
 }else{
  assert(row.buttons.includes('pluginManagerOpenFolderBtn')&&row.buttons.includes('pluginManagerAuthorPythonBtn'),key+' desktop actions preserved');
  if(s.host==='tauri')assert(row.buttons.includes('pluginManagerAuthorJsBtn'),key+' JS preserved');
  if(s.profile==='desktop-extra-export')assert(row.buttons.includes('pluginManagerExportJsBtn'),key+' export preserved');
  if(s.width>=1200&&s.profile==='desktop')assert(Math.abs(row.filter.y-row.actions.y)<3&&row.rows.length===1,key+' one row where desktop space suffices');
  if(s.width>=1440)assert(Math.abs(row.filter.y-row.actions.y)<3&&row.rows.length===1,key+' all visible actions one row');
  if(s.width>760)assert(row.rows.length===1,key+' complete action group must wrap together rather than lone control');
  if(s.width>480&&s.width<=760&&row.buttons.length>1)for(const group of row.rows)if(group.items.length===1)assert(group.items[0].rect.w>=row.actions.w-2,key+' singleton not intentional full width');
 }
 console.log('LAYOUT '+key+' filter='+Math.round(row.filter.w)+' actions='+Math.round(row.actions.w)+' groupedRows='+row.rows.map(x=>x.items.length).join('+')+' preserved '+row.buttons.join(',')+' scroll='+row.scroll.join('/'));
}
// Capture representative actual Chromium output from each exact toolbar markup.
// Iframe width/height are fixed; CSS media rules use the actual child viewport.
for(const [i,s] of scenarios.filter(x=>[1440,1200,1008,760,480,360].includes(x.width)&&x.profile!=='desktop-extra-export').entries()){
 const pictureHtml='<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}iframe{display:block;border:0;}</style></head><body><iframe width="'+s.width+'" height="'+s.height+'" srcdoc="'+setup(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;')+'"></iframe></body></html>';
 const picture=path.join(tmp,'capture-'+i+'.html');fs.writeFileSync(picture,pictureHtml);
 const filename=path.join(out,[s.host,s.profile,s.width].join('-')+'.png');
 const result=spawnSync(edge,['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--user-data-dir='+path.join(tmp,'capture-profile-'+i),'--window-size='+s.width+','+s.height,'--virtual-time-budget=1500','--screenshot='+filename,pathToFileURL(picture).href],{encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:1024*1024});
 if(result.error||result.status!==0||!fs.existsSync(filename)||fs.statSync(filename).size<3000)throw Error('Renderer screenshot missing '+filename);
}
console.log('PASS exact Electron/Tauri toolbar HTML + shared authored stylesheet in actual Chromium at desktop and native-mobile projections; measured layout, focus and screenshots, no physical device claim');
