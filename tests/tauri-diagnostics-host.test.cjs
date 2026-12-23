'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('src/core/host/tauri-diagnostics-host.js','utf8');
function fixture(main=true){
  const calls=[],window={...(main?{DKDSTauriProjectHost:{}}:{}),__TAURI__:{core:{invoke(...args){calls.push(args);return true;}}}};
  vm.runInNewContext(source,{window});return {host:window.DKDSTauriDiagnosticsHost,calls};
}
test('optional main diagnostics returns no host on child renderers',()=>{
  assert.equal(fixture(false).host,undefined);
});
test('the diagnostic writer sends a report only, and the folder command accepts no path',async()=>{
  const {host,calls}=fixture(),report={schema:1,kind:'dkds.automation-test-report',counts:{pass:1},results:[]};
  assert(await host.saveReport(report));
  const event={type:'click',isTrusted:true,currentTarget:{id:'automationTestFolderBtn'}};
  assert.equal(await host.openFolder({...event,isTrusted:false}),false);
  assert.equal(await host.openFolder({...event,currentTarget:{id:'elsewhere'}}),false);
  assert(await host.openFolder(event));
  assert.equal(JSON.stringify(calls),JSON.stringify([['diagnostics_save_report',{report:JSON.stringify(report)}],['diagnostics_open_folder']]));
  const acl=JSON.parse(fs.readFileSync('src-tauri/capabilities/dedicated-activity.json'));
  assert(!acl.permissions.some(permission=>permission.startsWith('allow-diagnostics-')));
});
