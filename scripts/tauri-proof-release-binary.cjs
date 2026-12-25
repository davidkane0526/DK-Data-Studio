'use strict';
const fs=require('node:fs'),{createHash}=require('node:crypto');
const digest=(io,file)=>createHash('sha256').update(io.readFileSync(file)).digest('hex');
// A top-ci build uses the same Cargo release target as the ordinary opt-in
// host. Keep a byte-exact disposable backup and never leave the QA executable
// at the normal startup-smoke path, even if the hosted proof itself fails.
function protectReleaseBinary(app,backup,io=fs){
 if(!io.lstatSync(app).isFile())throw Error('Ordinary unsigned host is not a regular file.');
 const expected=digest(io,app);
 io.copyFileSync(app,backup,io.constants.COPYFILE_EXCL);
 if(digest(io,backup)!==expected)throw Error('Ordinary unsigned host backup verification failed.');
 let restored=false;
 return ()=>{
  if(restored)return expected;
  if(io.existsSync(app)&&!io.lstatSync(app).isFile())throw Error('Refusing to replace a non-regular proof executable.');
  if(!io.lstatSync(backup).isFile()||digest(io,backup)!==expected)throw Error('Ordinary unsigned host backup no longer verifies.');
  for(let attempt=0;;attempt++){
   try{io.copyFileSync(backup,app);break;}
   catch(error){if(attempt>=4||!['EBUSY','EPERM','EACCES'].includes(error.code))throw error;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);}
  }
  if(digest(io,app)!==expected)throw Error('Ordinary unsigned host restore verification failed.');
  restored=true;return expected;
 };
}
module.exports=Object.freeze({protectReleaseBinary});
