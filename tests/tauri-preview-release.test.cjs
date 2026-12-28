'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const r=require('../scripts/tauri-preview-release.cjs');
test('release request pins the exact dedicated public key and numeric monotonic version',()=>{
 const key=Buffer.from('public fixture'),fp=crypto.createHash('sha256').update(key).digest('hex');
 assert.equal(r.validateRequest({version:'0.1.1',publicKeySha256:fp},key,'0.1.0'),'0.1.1');
 assert.throws(()=>r.validateRequest({version:'0.1.1',publicKeySha256:fp},Buffer.from('another key'),'0.1.0'));
 for(const version of ['0.1.0','0.0.1','3.72.83-a1','1.02.3','0.1.1-beta'])
   assert.throws(()=>r.validateRequest({version,publicKeySha256:fp},key,'0.1.0'));
});
test('existing index must be the same channel and strictly older',()=>{
 const old={version:'0.1.1',platforms:{'windows-x86_64':{url:'https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v0.1.1/DK-Data-Studio-Tauri-Preview-Setup-0.1.1-x64.exe'}}};
 r.validatePrior(null,'0.1.1');r.validatePrior(old,'0.1.2');
 assert.throws(()=>r.validatePrior(old,'0.1.1'));
 assert.throws(()=>r.validatePrior(old,'0.1.0'));
 assert.throws(()=>r.validatePrior({...old,platforms:{'windows-x86_64':{url:'https://github.com/davidkane0526/DK-Test-Studio/releases/download/foreign.exe'}}},'0.1.2'));
});
test('disposable and protected releases share the locked native build and bundle recipe',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const root=path.join(__dirname,'..');
 const workflow=fs.readFileSync(path.join(root,'.github/workflows/tauri-preview-release.yml'),'utf8');
 const build=fs.readFileSync(path.join(root,'scripts/build-tauri-preview-release.ps1'),'utf8');
 assert.equal((workflow.match(/\.\/scripts\/build-tauri-preview-release\.ps1 -Overlay/g)||[]).length,2);
 assert.match(build,/\$env:TAURI_CONFIG = \[IO.File\]::ReadAllText\(\$overlayPath\)/);
 assert.match(build,/\$features = 'custom-protocol,experimental-top,preview-updater,native-project-sharing,native-window-recording-internal,paired-peer'/);
 assert.match(build,/cargo \+stable build --locked --release .*--features \$features/);
 assert.match(build,/tauri bundle --ci --no-sign --no-binary-patching --features \$features .*--config \$overlayPath/);
 assert.doesNotMatch(workflow,/tauri build --ci/);
});
test('only explicitly known pre-baseline Tauri releases can recover without both signed UI assets',()=>{
 const {verifiedBaselinePair}=require('../scripts/tauri-preview-release.cjs');
 const baseline='DKDS-Tauri-UI-baseline.json';
 for(const version of ['0.1.1','0.1.2','0.1.3'])assert.deepEqual(verifiedBaselinePair([],version),[]);
 assert.throws(()=>verifiedBaselinePair([],'0.1.4'),/incomplete/);
 assert.throws(()=>verifiedBaselinePair([{name:baseline}],'0.1.3'),/incomplete/);
 assert.deepEqual(verifiedBaselinePair([{name:baseline},{name:baseline+'.sig'}],'0.1.4'),[baseline,baseline+'.sig']);
});

test('read-only paired MCP is default off and a strictly boolean signed-release opt-in',()=>{
 const fs=require('node:fs'),path=require('node:path'),key=Buffer.from('public fixture');
 const fp=crypto.createHash('sha256').update(key).digest('hex'),request={version:'0.1.1',publicKeySha256:fp};
 assert.equal(r.pairedStatusFeature(request),'ordinary');
 assert.equal(r.pairedStatusFeature({...request,pairedStatusMcp:false}),'ordinary');
 assert.equal(r.pairedStatusFeature({...request,pairedStatusMcp:true}),'paired-status-mcp-candidate');
 for(const flag of ['true',1,null,{},[]])assert.throws(()=>r.validateRequest({...request,pairedStatusMcp:flag},key,'0.1.0'),/boolean/);
 for(const flag of [false,true])assert.equal(r.validateRequest({...request,pairedStatusMcp:flag},key,'0.1.0'),'0.1.1');
 const root=path.join(__dirname,'..'),build=fs.readFileSync(path.join(root,'scripts/build-tauri-preview-release.ps1'),'utf8');
 const flow=fs.readFileSync(path.join(root,'.github/workflows/tauri-preview-release.yml'),'utf8');
 assert.match(build,/if \(\$PairedStatusMcp\) \{[\s\S]*?\$features \+= ',paired-status-mcp-candidate'/);
 assert.match(flow,/if \(\$pairedStatus -ceq 'paired-status-mcp-candidate'\) \{ \$featureArgs\.PairedStatusMcp = \$true \}/);
 assert.doesNotMatch(build,/\$features = '[^']*paired-status-mcp-candidate'/);
});

test('current-test scope requires both explicit booleans and never changes the ordinary or status-only lane',()=>{
 const request={version:'1.0.1'};
 assert.equal(r.pairedStatusFeature({...request,pairedStatusMcp:true,pairedTestContextMcp:true}),'paired-test-context-candidate');
 assert.equal(r.pairedStatusFeature({...request,pairedStatusMcp:true,pairedTestContextMcp:false}),'paired-status-mcp-candidate');
 assert.equal(r.pairedStatusFeature({...request,pairedTestContextMcp:false}),'ordinary');
 for(const flag of ['true',1,null,{},[]])assert.throws(()=>r.pairedStatusFeature({...request,pairedStatusMcp:true,pairedTestContextMcp:flag}),/boolean/);
 assert.throws(()=>r.pairedStatusFeature({...request,pairedTestContextMcp:true}),/explicit paired-status/);
 assert.throws(()=>r.pairedStatusFeature({...request,pairedStatusMcp:false,pairedTestContextMcp:true}),/explicit paired-status/);
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','.github/workflows/tauri-preview-release.yml'),'utf8');
 assert.match(source,/paired-test-context-candidate'\) \{ \$featureArgs\.PairedStatusMcp = \$true; \$featureArgs\.PairedTestContextMcp = \$true \}/);
});


test('selected-routine signed product requires all three explicit booleans and excludes proof builds',()=>{
 const request={version:'1.0.1'},readOnly={...request,pairedStatusMcp:true,pairedTestContextMcp:true};
 assert.equal(r.pairedStatusFeature({...readOnly,pairedSelectedRoutineMcp:false}),'paired-test-context-candidate');
 assert.equal(r.pairedStatusFeature({...readOnly,pairedSelectedRoutineMcp:true}),'paired-run-product-candidate');
 for(const flag of ['true',1,null,{},[]])assert.throws(()=>r.pairedStatusFeature({...readOnly,pairedSelectedRoutineMcp:flag}),/boolean/);
 for(const x of [request,{...readOnly,pairedStatusMcp:false},{...readOnly,pairedTestContextMcp:false},{...request,pairedStatusMcp:true}])
   assert.throws(()=>r.pairedStatusFeature({...x,pairedSelectedRoutineMcp:true}),/both explicit|explicit paired-status/);
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const workflow=fs.readFileSync(path.join(root,'.github/workflows/tauri-preview-release.yml'),'utf8');
 const build=fs.readFileSync(path.join(root,'scripts/build-tauri-preview-release.ps1'),'utf8');
 assert.match(workflow,/paired-run-product-candidate'\) \{ \$featureArgs\.PairedStatusMcp = \$true; \$featureArgs\.PairedTestContextMcp = \$true; \$featureArgs\.PairedSelectedRoutineMcp = \$true \}/);
 assert.match(workflow,/needs: \[shared-ui-health, selected-routine-product\]/);
 assert.match(build,/if \(\$PairedSelectedRoutineMcp\)[\s\S]*?if \(\$exactDKTS\)[\s\S]*?if \(!\$OfficialHotMain\)[\s\S]*?0\.8\.290[\s\S]*?paired-routine-bridge\.js[\s\S]*?\$features \+= ',paired-run-product-candidate'/);
 assert.doesNotMatch(build,/\$features = '[^']*paired-run-product-candidate'/);
 assert.match(build,/Proof-only features are forbidden in a signed release/);
 assert.doesNotMatch(build,/\$features \+= '[^']*(?:top-ci|dkts-shadow-ci|paired-run-control-candidate|paired-run-renderer-candidate|paired-run-product-branded-proof|official-hot-main-proof)/);
});
