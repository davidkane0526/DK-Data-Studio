'use strict';
const sdkAtLeast=(value,floor)=>{const a=String(value||'0.0.0').split('.').map(Number),b=String(floor||'0.0.0').split('.').map(Number);for(let i=0;i<3;i++){const x=a[i]||0,y=b[i]||0;if(x!==y)return x>y;}return true;};
const fs=require('fs');const path=require('path');const assert=require('assert');const vm=require('vm');
const {readCoreCss}=require('./css-source');
const {readMobileShell}=require('./mobile-shell-source');
const root=path.resolve(__dirname,'..');const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const pkg=JSON.parse(read('package.json'));

const html=read('src/index.html'),sdkReference=read('src/generated/sdk-authoring-reference.js'),kernel=read('src/core/host/studio-kernel-runtime.js'),mcp=read('src/core/services/mcp-runtime.js'),agent=read('src/core/services/connectivity-runtime.js'),app=read('src/generated/runtime/app.js'),main=read('desktop/main.js'),preload=read('desktop/preload.js'),web=read('src/web-bridge.js'),native=read('mobile/plugins/withDkdsAndroidNativeHost.js'),plugin=read('src/plugins/connectivity-center/plugin.js'),css=readCoreCss(root),shell=readMobileShell(root);
const smb=read('src/plugins/connectivity-center/smb-panel.js');
const connectivityManifest=JSON.parse(read('src/plugins/connectivity-center/plugin.json'));
assert(connectivityManifest.scripts.includes('smb-panel.js')&&connectivityManifest.scripts.indexOf('smb-panel.js')<connectivityManifest.scripts.indexOf('plugin.js')&&
  plugin.includes("ctx.modules.require('smbPanel').mount(")&&smb.includes("DKDSPluginModules.define('builtin.connectivity-center','smbPanel'"),
  'Connectivity must mount the declared SMB panel module before its workbench entry.');
assert(html.includes('core/host/optional-runtime-loader.js')&&html.indexOf('core/host/optional-runtime-loader.js')<html.indexOf('core/host/studio-kernel-runtime.js'),'Renderer must install the optional-runtime loader before shared kernel so SDK authoring can load on demand.');
assert(html.includes('core/host/studio-kernel-runtime.js')&&html.includes('core/services/connectivity-runtime.js')&&html.includes('core/services/mcp-runtime.js'),'Main renderer must load shared kernel, Agent and MCP runtimes.');
for(const token of ["id:'sdk.authoring.describe'","id:'sdk.authoring.read'","id:'sdk.authoring.search'","id:'core.capabilities.invoke'","id:'data.artifacts.preview'","id:'data.clean.table'","id:'data.formula.derive'","id:'transform.run.curve'","id:'workflow.run'","id:'plot.inspect'","id:'plot.render'","id:'plugin.package.install'","id:'filesystem.provider.read'","id:'smb.read'","id:'diagnostics.performance'"])assert(kernel.includes(token),`Kernel missing deep tool ${token}`);
assert(kernel.includes('AI Agent and MCP share this registry'),'Kernel registry must explicitly be shared by Agent and MCP.');
assert(app.includes('window.DKDSKernel?.configure?.')&&app.includes('artifactUpsert:kernelArtifactUpsert')&&app.includes('plotRender:kernelPlotRender'),'Owner renderer must bind project/artifact/plot host adapters to kernel.');
assert(mcp.includes("name:'kernel_call'")&&mcp.includes("req.method==='resources/list'")&&mcp.includes("dkds://sdk/files")&&mcp.includes('K.call(row.kernelId'),'MCP must dynamically expose shared kernel and SDK authoring resources.');
assert(agent.includes("accessMode:'full'")&&agent.includes('sdk.authoring.search / sdk.authoring.read')&&agent.includes('async function chat(messages')&&agent.includes('normalizeChatMessages')&&agent.includes('loadMcpSettings'),'Agent must support full-kernel multi-turn chat and persistent MCP settings.');
assert(plugin.includes("menu:'import-data',label:'SMB 网络文件…'")&&!plugin.includes("menu:'open-project'")&&plugin.includes("menu:'manage',label:'AI Agent / MCP…'")&&plugin.includes("ctx.ui.statusBar.add({id:'ai-agent'")&&plugin.includes("@ 数据 / 数据图 / 插件结果"),'SMB must be one type-agnostic import source while AI/MCP lives in software management and status chat.');
assert(!plugin.includes('ctx.ui.activities.add')&&!plugin.includes('ctx.ui.pages.add')&&!plugin.includes("menu:'tools'"),'Desktop must not keep the old Connectivity Center page/activity/tools entry.');
assert(smb.includes('dksmb-layout')&&smb.includes('dksmb-nav')&&smb.includes('dksmb-list-head')&&smb.includes('data-favorite'),'SMB UI must be a file-manager browser with navigation, file list and favorites.');
assert(plugin.includes("ctx.capabilities.invoke('core.ai-context','catalog'")&&plugin.includes("ctx.capabilities.invoke('core.ai-context','resolve'")&&plugin.includes('selectedRefs'),'AI chat must resolve @ mentions through a Core-owned structured context contract.');
assert(app.includes('ingestImportSeedFiles')&&app.includes('options?.files')&&app.includes("'core.project-loader'")&&app.includes("'core.ai-context'"),'Core must accept remote seed files, SMB project payloads and structured AI mention context.');
assert(native.includes('eu.agno3.jcifs:jcifs-ng:2.1.10')&&native.includes('ACTION_OPEN_DOCUMENT_TREE')&&native.includes('MCP Token 不能为空。')&&!native.includes('MCP Token 至少需要 12 个字符'),'Android must keep SMB3/SAF and MCP tokens must have no artificial minimum length.');
const generatedApproval=read('desktop/main-modules/generated-plugin-approval.js');
assert(main.includes("plugins:validateGeneratedPackage")&&main.includes('wireGeneratedPluginApproval')&&generatedApproval.includes("plugins:approveGeneratedPackage")&&generatedApproval.includes("plugins:installGeneratedPackage")&&preload.includes('pluginApproveGeneratedPackage')&&preload.includes('pluginInstallGeneratedPackage')&&web.includes('pluginInstallGeneratedPackage'),'Generated plugin package installation contracts must remain available through the actual native review owner.');
assert(pkg.build.files.includes('services/smb-service.js')&&pkg.build.files.includes('services/mcp-server.js'),'Packaged desktop app must include SMB and MCP host services.');
assert(css.includes('--dkui-divider:rgba(166,181,202,.024)')&&shell.includes("divider: 'rgba(166,181,202,0.04)'")&&shell.includes("controlBorder: 'rgba(166,181,202,0.16)'"),'Desktop/WebView and native mobile shells must separate quiet structural dividers from interactive control borders.');

const sdkContext={window:{},structuredClone,console};vm.createContext(sdkContext);vm.runInContext(sdkReference,sdkContext,{filename:'sdk-authoring-reference.js'});vm.runInContext(kernel,sdkContext,{filename:'studio-kernel-runtime.js'});vm.runInContext(mcp,sdkContext,{filename:'mcp-runtime.js'});
const ref=sdkContext.window.DKDSSdkAuthoringReference,K=sdkContext.window.DKDSKernel,M=sdkContext.window.DKDSMcpRuntime;
assert(ref&&sdkAtLeast(ref.describe().sdkVersion,'1.49.0')&&ref.describe().pluginApiVersion==='1.19.0'&&ref.describe().fileCount>=30,'Generated SDK authoring corpus must contain current complete SDK reference set.');
async function checkAuthoringExample(){
  // Exercise the actual read-only MCP entry with bundled SDK metadata. Never install or run package code.
  const method='plugin.authoring.contract';
  assert.strictEqual(K.get(method).readOnly,true);
  const reply=await M.handle(JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:K.get(method).mcpName,arguments:{}}}),'2025-06-18');
  assert.strictEqual(reply.result.isError,false,reply.result.content[0].text);
  const {minimalPackage:sample,packageFormat}=JSON.parse(reply.result.content[0].text);
  const contract=JSON.parse(read('sdk/contract.json')),schema=JSON.parse(read('sdk/plugin-manifest.schema.json'));
  assert.strictEqual(sample.schema,contract.packageSchema);
  assert.strictEqual(packageFormat.schema,sample.schema);
  assert.strictEqual(sample.manifest.apiVersion,contract.pluginApiVersion);
  assert.deepStrictEqual(packageFormat.requiredPackage,['schema','manifest','files']);
  assert.deepStrictEqual(packageFormat.required,schema.required);
  for(const field of schema.required)assert(Object.hasOwn(sample.manifest,field),'Example is missing '+field);
  const source=sample.files[sample.manifest.entry];
  assert.strictEqual(typeof source,'string');
  assert(source.startsWith('DKDSPlugins.define('+JSON.stringify(sample.manifest)+','),'Inline manifest must match package metadata.');
  new vm.Script(source); // Syntax only.
  const host={window:{},DKDSPlatformPresentationContract:require('../sdk/platform-presentation-contract')};
  host.window.DKDSPlatformPresentationContract=host.DKDSPlatformPresentationContract;
  for(const rel of ['src/core/host/mobile-plugin-package.js','src/core/plugins/contract-runtime.js'])vm.runInNewContext(read(rel),host);
  const check=host.window.DKDSPluginContract.validateManifest(sample.manifest);
  assert(check.ok,check.errors.join('; '));
  for(const normalize of [require('../desktop/plugin-package').normalizePluginPackage,host.window.DKDSMobilePluginPackage.normalize]){
    K.configure({pluginValidate:raw=>normalize(raw)});
    const result=await K.call('plugin.package.validate',{package:sample},{source:'ai-agent'});
    assert.deepStrictEqual(JSON.parse(JSON.stringify(result.manifest)),sample.manifest);
    assert.strictEqual(result.files[sample.manifest.entry],source);
  }
  await require('./helpers/sdk-authoring-zip.cjs')(sample,ref);
}
(async()=>{const desc=await K.call('sdk.authoring.describe',{});await checkAuthoringExample();assert(sdkAtLeast(desc.sdkVersion,'1.49.0'));const templates=await M.handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'resources/templates/list'}),'2025-06-18');assert(templates.result.resourceTemplates.some(row=>row.uriTemplate==='dkds://sdk/file/{path}'),'MCP must publish SDK resource template.');console.log('v3.61.54 kernel AI/MCP, SMB file-manager and @-context contracts passed.');})().catch(error=>{console.error(error);process.exitCode=1;});
