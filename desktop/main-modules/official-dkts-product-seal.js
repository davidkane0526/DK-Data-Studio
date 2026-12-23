'use strict';
// Native trust anchor comes only from the actual packaged derived DKTS app.
// No renderer input, environment key substitution, userData key, or network
// content can establish the official update public key or bundled baseline.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {generation}=require('./plugin-hot-runtime');
const {ARCHIVE_MAX}=require('./official-dkts-plugin-verifier');
const APP_ID='studio.dk.test',PLUGIN_ID='com.dkts.keithley-4200';
// DKTS dedicated recovery channel exactKey() fingerprint (not app updater key).
const KEY_SHA256='0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function readBounded(root,relative,max){
 const file=path.join(root,relative),size=fs.statSync(file).size;
 if(!Number.isSafeInteger(size)||size<1||size>max)throw Error('Packaged official DKTS trust file is out of bounds.');
 const bytes=fs.readFileSync(file);if(bytes.length!==size)throw Error('Packaged official DKTS trust file changed.');return bytes;
}
function load({app,appRoot,productAppId,readPackage,readBuiltinPlugin}){
 // DKDS and portable developer source trees retain their ordinary host routes.
 // An actual installed/portable packaged DKTS uses exactly the immutable asar.
 if(app?.isPackaged!==true||productAppId!==APP_ID||typeof appRoot!=='string'||path.resolve(appRoot)!==path.resolve(app.getAppPath())||path.basename(appRoot).toLowerCase()!=='app.asar')return null;
 const product=JSON.parse(readBounded(appRoot,'package.json',1024*1024).toString('utf8'));
 if(product.name!=='dk-test-studio-host'||(product.build?.appId&&product.build.appId!==APP_ID)||product.sdkExportIdentity?.appName!=='DK Test Studio'||!product.sdkExportIdentity?.coreVersion)return null;
 const seal=JSON.parse(readBounded(appRoot,'config/dkts-official-plugin-seal.json',16*1024).toString('utf8'));
 const fields=['schema','appId','encodedPublicKey','expectedKeySha256','coreVersion','baselineVersion','baselineArchiveSha256'];
 if(Object.keys(seal).length!==fields.length||!fields.every(k=>Object.hasOwn(seal,k))||seal.schema!==1||seal.appId!==APP_ID||seal.coreVersion!==product.sdkExportIdentity.coreVersion||seal.expectedKeySha256!==KEY_SHA256||!hex(seal.baselineArchiveSha256)||typeof seal.encodedPublicKey!=='string'||sha(Buffer.from(seal.encodedPublicKey))!==seal.expectedKeySha256)throw Error('Packaged official DKTS public seal mismatch.');
 const archive=readBounded(appRoot,'src/generated/dkts-official-baseline.dkplugin',ARCHIVE_MAX);
 if(sha(archive)!==seal.baselineArchiveSha256)throw Error('Packaged official DKTS archive seal mismatch.');
 const pkg=readPackage(archive),builtin=readBuiltinPlugin(PLUGIN_ID);
 if(pkg?.manifest?.id!==PLUGIN_ID||pkg.manifest.version!==seal.baselineVersion||builtin?.manifest?.version!==seal.baselineVersion||!generation(pkg)||generation(pkg)!==generation(builtin))throw Error('Packaged official baseline does not match the actual bundled DKTS runtime.');
 return Object.freeze({encodedPublicKey:seal.encodedPublicKey,expectedKeySha256:seal.expectedKeySha256,coreVersion:seal.coreVersion,baselineVersion:seal.baselineVersion,baselineArchive:archive,baselineArchiveSha256:seal.baselineArchiveSha256});
}
module.exports=Object.freeze({load});