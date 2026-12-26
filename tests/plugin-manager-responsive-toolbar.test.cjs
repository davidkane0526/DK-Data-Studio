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
