'use strict';
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)
 throw Error('Hosted Windows only.');
const root=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-top-hot-registry-')),qa=path.join(root,'native-zip-fixture');
fs.mkdirSync(qa);fs.mkdirSync(path.join(qa,'hot-registry'));
try{
 const child=spawnSync(path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe'),[],{
  env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview'),DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'native-top-hot-registry-proof'},
  stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:150000});
 if(child.stdout)process.stdout.write(child.stdout);if(child.stderr)process.stderr.write(child.stderr);
 if(child.error)throw child.error;
 if(child.status!==0||!child.stdout?.includes('PASS native TOP registry:'))throw Error('Native synthetic candidate proof failed.');
 const base=path.join(qa,'plugin-installed','org.dkds.fixture.nativetop');
 const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const old=createHash('sha256').update(Buffer.from(fs.readFileSync('tests/fixtures/tauri-format2-hot-owner-sample.b64','utf8').trim(),'base64')).digest('hex');
 const next='d4cad5c4b1d2299e786b49c6bf5c43e7e4eba496966638bca3e1fbb239f414b9';
 assert.equal(fs.readFileSync(path.join(base,'.next-start'),'utf8'),next);
 assert.equal(hash(path.join(base,old+'.dkplugin')),old);
 assert.equal(hash(path.join(base,'.revisions',next+'.dkplugin')),next);
 const saved=JSON.parse(fs.readFileSync(path.join(qa,'hot-registry','published-workspace.dkds.json'),'utf8'));
 const rows=saved.dataModel.artifacts;
 const prior=rows.find(row=>row.id==='external-top-prior'),result=rows.find(row=>row.id==='external-top-result');
 assert.deepEqual(prior.x,[0,1]);assert.deepEqual(prior.y,[31,32]);
 assert.deepEqual(result.x,[0,1]);assert.deepEqual(result.y,[41,42]);
 assert.equal(saved.plugins['org.dkds.fixture.nativetop'].qa.value,9);
 assert.equal(rows.filter(row=>row.id==='external-top-prior').length,1);
 assert.equal(rows.filter(row=>row.id==='external-top-result').length,1);
 console.log('PASS persisted authoritative project: exact original and appended synthetic rows and plugin slice, immutable old/new ZIP, durable selector.');
}finally{
 try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
 catch(error){if(!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;console.error('Disposable candidate proof cleanup: '+error.code);}
}
