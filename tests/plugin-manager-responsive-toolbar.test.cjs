'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
function toolbar(html){
 const start=html.indexOf('<div class="plugin-manager-toolbar-card">');
 assert(start>=0);
 let depth=0;
 for(const m of html.slice(start).matchAll(/<\/?div(?:\s[^>]*)?>/g)){
  depth+=m[0].startsWith('</')?-1:1;
  if(depth===0)return html.slice(start,start+m.index+m[0].length);
 }
 throw Error('Missing toolbar closing tag');
}
test('plugin manager retains canonical inputs and every available original action in responsive groups',()=>{
 const h=toolbar(read('src/index.html'));
 const f=h.indexOf('class="plugin-manager-filter-group"'),a=h.indexOf('class="plugin-manager-action-group"');
 assert(f>=0&&a>f);
 for(const id of ['pluginManagerSearch','pluginManagerFilter','pluginManagerTypeFilter'])assert(h.indexOf('id="'+id+'"')>f&&h.indexOf('id="'+id+'"')<a,id);
 const expected=['pluginManagerInstallBtn','pluginManagerAuthorJsBtn','pluginManagerExportJsBtn','pluginManagerAuthorPythonBtn','pluginManagerOpenFolderBtn'].filter(id=>h.includes('id="'+id+'"'));
 const actual=Array.from(h.slice(a).matchAll(/<button[^>]*id="([^"]+)"/g),m=>m[1]);
 assert.deepEqual(actual,expected);assert(actual.includes('pluginManagerInstallBtn')&&actual.includes('pluginManagerOpenFolderBtn'));
 assert(!/\btabindex\s*=|\brole="toolbar"/i.test(h),'native sequential keyboard order must remain');
});
test('responsive toolbar lets actual actions size independently and preserves native mobile grid projection',()=>{
 const s=read('src/styles/structure/schema-and-plugin-ui.css'),m=read('src/styles/platform/native-client-shell.css');
 assert.match(s,/\.plugin-manager-toolbar-card\s*\{[^}]*display:flex;[^}]*flex-wrap:wrap;/s);
 assert.match(s,/\.plugin-manager-filter-group\s*\{[^}]*flex:1 1 470px;/s);
 assert.match(s,/\.plugin-manager-action-group\s*\{[^}]*display:flex;[^}]*flex-wrap:wrap;/s);
 assert.match(s,/\.plugin-manager-action-group>button:nth-child\(odd of button:not\(\[hidden\]\):not\(\.hidden\)\):nth-last-child\(1 of button:not\(\[hidden\]\):not\(\.hidden\)\)\{grid-column:1\/-1\}/);
 assert.match(m,/html\[data-dkds-host="mobile"\]\.react-native-client \.plugin-manager-filter-group,\s*html\[data-dkds-host="mobile"\]\.react-native-client \.plugin-manager-action-group\{display:contents\}/);
 assert.match(m,/\.plugin-manager-toolbar-card\s*\{\s*display:grid;/);
 assert.match(m,/\.plugin-manager-filter-group>label:nth-of-type\(1\)\{grid-area:status\}/);
});

test('fixed eight metrics use complete rows at the actual manager width, with accessible vector refresh',()=>{
 const geometry=read('src/styles/structure/schema-and-plugin-ui.css'),mobile=read('src/styles/platform/native-client-shell.css'),paint=read('src/styles/presentation/plugin-chrome.css'),manager=read('src/core/plugins/manager-ui.js');
 assert.match(geometry,/container-name:dkds-plugin-manager/);
 for(const n of [2,4,8])assert(geometry.includes('repeat('+n+',minmax(0,1fr))'));
 assert(geometry.includes('@container dkds-plugin-manager (min-width:468px)')&&geometry.includes('@container dkds-plugin-manager (min-width:936px)'));
 assert(!/\.plugin-manager-summary\s*\{[^}]*repeat\(auto-fit/s.test(geometry),'eight fixed metrics cannot produce orphaned rows');
 assert(!/\.plugin-manager-summary\s*\{[^}]*grid-template-columns/s.test(mobile),'mobile follows the same measured-width ownership');
 assert.match(manager,/aria-label="刷新插件目录"[^>]*><svg class="plugin-manager-summary-refresh-icon"[^>]*aria-hidden="true"/);
 assert(paint.includes('.plugin-manager-summary-refresh-icon{fill:none;stroke:currentColor'));
 assert(manager.includes('refresh.onclick=()=>void refreshManager()'));
});
test('theme card never triggers full coverage scan or shows undefined/wrong-profile counts',()=>{
 const vm=require('node:vm'),source=read('src/core/plugins/manager-ui.js');
 const body=source.slice(source.indexOf('  function themeProfileControls('),source.indexOf('  function algorithmVersionControls('));
 let latest=null,scans=0,reads=0,mode='light',current='theme.a:p';
 const window={DKDSTheme:{profile:()=>current,current:()=>mode,coverage(){scans++;throw Error('card may not scan');}}};
 const controls=vm.runInNewContext(body+';themeProfileControls',{window,themeProfilesFor:id=>[{id:id+':p',label:id}],pluginTypeMeta:()=>({id:'theme'}),escapeHtml:String});
 const card=id=>controls({id,active:true},id);
 let a=card('theme.a');assert(!a.includes('undefined/undefined')&&!a.includes('覆盖'));
 window.DKDSThemeCoverage={latest(){reads++;return latest;},scan(){scans++;throw Error('card may not scan');}};
 latest={profile:'theme.a:p',mode:'light',summary:{managed:9,areas:12,pluginIssues:2,tokenDisconnected:3}};
 assert(card('theme.a').includes('覆盖 9/12 · 警告 2 · 样式未生效 3'));
 assert(!card('theme.b').includes('覆盖'));assert.equal(reads,1);
 mode='dark';assert(!card('theme.a').includes('覆盖'));
 mode='light';latest={...latest,summary:{managed:undefined,areas:12}};assert(!card('theme.a').includes('覆盖'));
 latest={profile:'theme.other:p',mode:'light',summary:{managed:9,areas:12}};assert(!card('theme.a').includes('覆盖'));
 assert.equal(scans,0);
});
