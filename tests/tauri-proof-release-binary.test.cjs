'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {protectReleaseBinary}=require('../scripts/tauri-proof-release-binary.cjs');
function fixture(){
 const files=new Map([['normal.exe',Buffer.from('normal production bytes')]]),kinds=new Map();
 const io={constants:{COPYFILE_EXCL:1},existsSync:p=>files.has(p),lstatSync:p=>({isFile:()=>files.has(p)&&kinds.get(p)!=='symlink'}),
  readFileSync:p=>Buffer.from(files.get(p)),copyFileSync(a,b,flag){if(flag===1&&files.has(b))throw Error('exists');files.set(b,Buffer.from(files.get(a)));}};
 return {files,kinds,io};
}
test('ordinary unsigned executable restored exactly after hosted proof overwrite',()=>{
 const {files,io}=fixture(),restore=protectReleaseBinary('normal.exe','backup.exe',io);
 const original=Buffer.from(files.get('normal.exe'));files.set('normal.exe',Buffer.from('top-ci proof'));
 const digest=restore();assert.match(digest,/^[a-f0-9]{64}$/);assert.deepEqual(files.get('normal.exe'),original);
 assert.equal(restore(),digest);
});
test('ordinary executable restored after failed build removed it; non-regular replacement rejected',()=>{
 const f=fixture(),restore=protectReleaseBinary('normal.exe','backup.exe',f.io);
 f.files.delete('normal.exe');restore();assert.deepEqual(f.files.get('normal.exe'),Buffer.from('normal production bytes'));
 const g=fixture(),refuse=protectReleaseBinary('normal.exe','backup.exe',g.io);g.kinds.set('normal.exe','symlink');
 assert.throws(refuse,/non-regular/);
});
test('restore verifies retained backup and refuses corrupted bytes',()=>{
 const {files,io}=fixture(),restore=protectReleaseBinary('normal.exe','backup.exe',io);
 files.set('backup.exe',Buffer.from('not original'));assert.throws(restore,/backup no longer verifies/);assert.deepEqual(files.get('normal.exe'),Buffer.from('normal production bytes'));
});
