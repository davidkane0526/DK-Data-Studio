'use strict';
/*
 * DK Data Studio Windows updater for the portable executable and the
 * installed (Setup) edition. Only the original GitHub repository's preview
 * package of the running edition is accepted, with a GitHub API SHA-256
 * digest and, when WINDOWS_SIGNERS is set, one of the pinned signers.
 * Renderer receives a narrow check/status/install interface, never a URL/path.
 */
const https=require('node:https');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {pipeline}=require('node:stream/promises');
const {Transform}=require('node:stream');
const RELEASES='https://api.github.com/repos/davidkane0526/DK-Data-Studio/releases?per_page=100';
const PREVIEW=/^dkds-windows-v(\d+\.\d+\.\d+)-(a\d{4,})$/;
const PORTABLE=/^DK-Data-Studio-Portable-(\d+\.\d+\.\d+)-(a\d{4,})-x64\.exe$/;
const SETUP=/^DK-Data-Studio-Setup-(\d+\.\d+\.\d+)-(a\d{4,})-x64\.exe$/;
// SHA-1 thumbprints of the certificates allowed to sign Windows packages
// (tools/windows/dk-studio-signing.cer). Empty: no signer check.
const WINDOWS_SIGNERS=Object.freeze(['1A4C0243E07E5F26E19E2ACACD2589A855D683B6']);
const LIMIT=180*1024*1024;
// An NSIS installation keeps its uninstaller next to the application.
function installedBySetup(dir){
  try{return fs.readdirSync(dir).some(name=>/^Uninstall .+\.exe$/i.test(name));}
  catch{return false;}
}
// Authenticode of a file: the signer thumbprint and whether the file is intact.
// A self-signed signer that this PC does not trust reports UnknownError.
function readWindowsSignature(file){
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      '$s=Get-AuthenticodeSignature -LiteralPath $env:DKDS_SIGNED_FILE;'+
      '[Console]::Out.Write([string]$s.Status+"|"+[string]$s.SignerCertificate.Thumbprint)'],
    {env:{...process.env,DKDS_SIGNED_FILE:file},stdio:['ignore','pipe','ignore'],windowsHide:true});
    let out='';
    child.stdout.on('data',chunk=>{out+=chunk;});
    child.once('error',reject);
    child.once('close',()=>{
      const [status='',thumbprint='']=out.trim().split('|');
      resolve({status,thumbprint:thumbprint.toUpperCase()});
    });
  });
}
async function verifyWindowsSigner(file,signers=WINDOWS_SIGNERS,read=readWindowsSignature){
  if(!signers.length)return true;
  const {status,thumbprint}=await read(file);
  if(!['Valid','UnknownError'].includes(status))throw Error('更新文件签名无效（'+(status||'未签名')+'）');
  if(!signers.includes(thumbprint))throw Error('更新文件不是由固定证书签名的');
  return true;
}
function trusted(url){
  return url.protocol==='https:'&&(
    url.hostname==='api.github.com'||url.hostname==='github.com'||
    url.hostname==='release-assets.githubusercontent.com'||
    url.hostname.endsWith('.githubusercontent.com')
  );
}
function githubHttpError(status,headers={},endpoint=''){
  const remaining=String(headers['x-ratelimit-remaining']??'');
  const reset=Number(headers['x-ratelimit-reset']||0);
  const retryAfter=Number(headers['retry-after']||0);
  const rateLimited=(status===403||status===429)&&(remaining==='0'||retryAfter>0);
  const time=retryAfter>0?Date.now()+retryAfter*1000:reset>0?reset*1000:0;
  const when=time>0?'，可在 '+new Date(time).toLocaleTimeString('zh-CN')+' 后重试':'';
  const description=rateLimited?'GitHub API 限流':status===403?'GitHub 拒绝访问':'GitHub 请求失败';
  const error=Error(description+' (HTTP '+status+')'+when+' · '+(endpoint.startsWith('https://api.github.com')?'API':'下载'));
  error.httpStatus=status;
  error.retryAt=time;
  return error;
}
function openHttps(urlString,redirects=0){
  return new Promise((resolve,reject)=>{
    let url;
    try{url=new URL(urlString);if(!trusted(url))throw Error('更新来源不可信');}
    catch(e){return reject(e);}
    if(redirects>5)return reject(Error('下载跳转次数过多'));
    const request=https.get(url,{
      headers:{'User-Agent':'DK-Data-Studio-Windows-Updater','Accept':'application/vnd.github+json'},
      timeout:20000
    },response=>{
      if([301,302,303,307,308].includes(response.statusCode)){
        const location=response.headers.location;
        response.resume();
        if(!location)return reject(Error('GitHub 返回无效跳转'));
        let next;try{next=new URL(location,url).toString();}catch(e){return reject(e);}
        return resolve(openHttps(next,redirects+1));
      }
      if(response.statusCode!==200){
        response.resume();
        return reject(githubHttpError(response.statusCode,response.headers,urlString));
      }
      resolve(response);
    });
    request.on('timeout',()=>request.destroy(Error('下载连接超时')));
    request.on('error',reject);
  });
}
const releaseCache=new Map();
const RELEASE_CACHE_MS=5*60*1000;
const RELEASE_STALE_MS=15*60*1000;
async function readJson(url,maximum=2*1024*1024){
  const cacheable=url===RELEASES;
  const cached=cacheable?releaseCache.get(url):null;
  const now=Date.now();
  if(cached?.data&&now-cached.time<RELEASE_CACHE_MS)return cached.data;
  if(cached?.pending)return cached.pending;
  if(cached?.retryAt>now){
    if(cached.data&&now-cached.time<RELEASE_STALE_MS)return cached.data;
    throw Error('GitHub API 暂时限流，请稍后重试');
  }
  const task=readJsonNetwork(url,maximum).then(data=>{
    if(cacheable)releaseCache.set(url,{data,time:Date.now(),retryAt:0});
    return data;
  }).catch(error=>{
    if(cacheable){
      const old=releaseCache.get(url);
      const retryAt=error.retryAt>Date.now()?error.retryAt:
        ([403,429].includes(error.httpStatus)?Date.now()+5*60*1000:0);
      releaseCache.set(url,{data:old?.data,time:old?.time||0,retryAt});
      if(old?.data&&Date.now()-old.time<RELEASE_STALE_MS)return old.data;
    }
    throw error;
  });
  if(cacheable)releaseCache.set(url,{...cached,pending:task});
  return task;
}
async function readJsonNetwork(url,maximum){
  const response=await openHttps(url),parts=[];
  let size=0;
  for await(const part of response){
    size+=part.length;
    if(size>maximum){response.destroy();throw Error('更新清单过大');}
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
function tuple(v){return String(v).split('.').map(Number);}
function newer(a,b){
  const x=tuple(a),y=tuple(b);
  if(x.length!==3||y.length!==3||x.some(n=>!Number.isSafeInteger(n))||y.some(n=>!Number.isSafeInteger(n)))return false;
  return x.some((n,i)=>n>y[i]&&x.slice(0,i).every((value,k)=>value===y[k]));
}
function compareBuildIds(a,b){
  const x=/^a(\d{4,})$/.exec(String(a||'')),y=/^a(\d{4,})$/.exec(String(b||''));
  if(!x||!y)return 0;
  const left=BigInt(x[1]),right=BigInt(y[1]);
  return left===right?0:left>right?1:-1;
}
function pickRelease(releases,currentVersion,kind='portable'){
  let best=null;
  for(const release of releases){
    const releaseMatch=PREVIEW.exec(String(release.tag_name||''));
    if(!releaseMatch||release.draft)continue;
    const releaseVersion=releaseMatch[1],releaseBuildId=releaseMatch[2];
    const assets=Array.isArray(release.assets)?release.assets:[];
    for(const asset of assets){
      const match=(kind==='setup'?SETUP:PORTABLE).exec(String(asset.name||''));
      if(!match||match[1]!==releaseVersion||match[2]!==releaseBuildId||!newer(releaseVersion,currentVersion))continue;
      const expected='https://github.com/davidkane0526/DK-Data-Studio/releases/download/'+release.tag_name+'/';
      if(!String(asset.browser_download_url||'').startsWith(expected))continue;
      if(!/^sha256:[a-f0-9]{64}$/i.test(String(asset.digest||'')))continue;
      if(!Number.isSafeInteger(asset.size)||asset.size<1000000||asset.size>LIMIT)continue;
      if(!best||newer(releaseVersion,best.version)||
        (releaseVersion===best.version&&compareBuildIds(releaseBuildId,best.buildId)>0)){
        best=Object.freeze({version:releaseVersion,buildId:releaseBuildId,url:asset.browser_download_url,
          digest:asset.digest.slice(7).toLowerCase(),size:asset.size});
      }
    }
  }
  return best;
}
function createPortableUpdater({app,userData,scriptPath,currentVersion,portablePath=process.env.PORTABLE_EXECUTABLE_FILE||'',prepareNativeReplacement=null,nativeReplacementFailed=()=>{}}){
  const packaged=process.platform==='win32'&&app?.isPackaged;
  const portableMode=packaged&&path.isAbsolute(portablePath)&&
    path.extname(portablePath).toLowerCase()==='.exe'&&fs.existsSync(portablePath);
  const mode=portableMode?'portable':packaged&&installedBySetup(path.dirname(process.execPath))?'setup':'';
  const enabled=!!mode;
  let state=enabled?'idle':'unsupported',error='',progress=0,candidate=null,file=null,working=false;
  const status=()=>({status:state,version:candidate?.version||currentVersion,error,progress,
    supported:enabled,mode});
  // Once this version runs, the downloaded package and the portable rollback copy are no longer needed.
  if(enabled)setTimeout(()=>{
    if(working)return;
    fs.promises.rm(path.join(userData,'native-updates'),{recursive:true,force:true}).catch(()=>{});
    if(mode==='portable')fs.promises.rm(portablePath+'.dkds-previous',{force:true}).catch(()=>{});
  },30000).unref?.();
  async function check(){
    if(!enabled)return status();
    if(working)return status();
    working=true;state='checking';error='';
    try{
      const releases=await readJson(RELEASES);
      if(!Array.isArray(releases))throw Error('GitHub 版本清单格式错误');
      const next=pickRelease(releases,currentVersion,mode);
      if(!next){candidate=null;state='current';}
      else {
        candidate=next;
        state=file&&file.version===next.version&&file.digest===next.digest?'ready':'available';
      }
    }catch(e){state='error';error=String(e.message||e).slice(0,140);}
    finally{working=false;}
    return status();
  }
  async function install(){
    if(!enabled)throw Error('仅支持 Windows 安装版或便携版应用内更新');
    if(working)throw Error('正在执行更新，请稍后');
    if(!candidate)throw Error('请先检查应用更新');
    if(!newer(candidate.version,currentVersion))throw Error('更新版本必须高于本地版本');
    working=true;
    let staged,drain=null,installerStarted=false;
    try{
      const folder=path.join(userData,'native-updates');
      await fs.promises.mkdir(folder,{recursive:true});
      staged=path.join(folder,'DKDS-'+mode+'-'+candidate.version+'.exe');
      const downloadNeeded=file?.version!==candidate.version||
        file?.digest!==candidate.digest||!fs.existsSync(staged);
      if(downloadNeeded){
        state='downloading';progress=0;error='';
        const temp=staged+'.partial';
        await fs.promises.rm(temp,{force:true});
        const response=await openHttps(candidate.url);
        const hash=crypto.createHash('sha256');let bytes=0;
        const metering=new Transform({transform(chunk,encoding,done){
          bytes+=chunk.length;
          if(bytes>candidate.size||bytes>LIMIT)return done(Error('下载超过预期大小'));
          hash.update(chunk);
          progress=Math.min(99,Math.trunc(bytes*100/candidate.size));
          done(null,chunk);
        }});
        try{
          await pipeline(response,metering,fs.createWriteStream(temp,{flags:'wx'}));
          if(bytes!==candidate.size||hash.digest('hex')!==candidate.digest)
            throw Error('Windows 更新文件的 SHA-256 校验失败');
          await fs.promises.rm(staged,{force:true});
          await fs.promises.rename(temp,staged);
        }catch(e){await fs.promises.rm(temp,{force:true});throw e;}
      }
      state='verifying';
      // A cached EXE is not trusted merely because it passed verification earlier.
      const verifiedHash=crypto.createHash('sha256');
      let verifiedSize=0;
      for await(const chunk of fs.createReadStream(staged)){
        verifiedSize+=chunk.length;
        if(verifiedSize>candidate.size)break;
        verifiedHash.update(chunk);
      }
      if(verifiedSize!==candidate.size||verifiedHash.digest('hex')!==candidate.digest){
        await fs.promises.rm(staged,{force:true});
        file=null;
        throw Error('Windows 更新缓存校验失败，请重新下载');
      }
      try{await verifyWindowsSigner(staged);}
      catch(e){await fs.promises.rm(staged,{force:true});file=null;throw e;}
      file={version:candidate.version,digest:candidate.digest};
      progress=100;state='ready';
      if(typeof prepareNativeReplacement==='function'){
        drain=await prepareNativeReplacement();
        if(!drain?.drained)throw Error('配对工程助手尚未退出，请稍后重试更新。');
        // The exact previously approved signed artifact must still be
        // present after awaiting native child exit/held package release.
        const finalHash=crypto.createHash('sha256');let finalSize=0;
        for await(const chunk of fs.createReadStream(staged)){finalSize+=chunk.length;if(finalSize>candidate.size)break;finalHash.update(chunk);}
        if(finalSize!==candidate.size||finalHash.digest('hex')!==candidate.digest)throw Error('等待配对助手退出时更新文件已变更，请重新检查。');
      }
      if(mode==='setup'){
        // The installer reuses the existing install folder and reopens the app.
        const setup=spawn(staged,['/S','--updated','--force-run'],{detached:true,stdio:'ignore',windowsHide:true});
        await new Promise((resolve,reject)=>{
          setup.once('error',reject);
          setup.once('spawn',resolve);
        });
        installerStarted=true;setup.unref();
        state='restarting';
        setTimeout(()=>app.quit(),350);
        return status();
      }
      if(!fs.existsSync(scriptPath))throw Error('便携更新脚本缺失');
      // Electron packages scripts in app.asar; PowerShell cannot address asar
      // pseudo paths, so write the trusted bundled script to a real local file.
      const preparedScript=path.join(folder,'apply-portable-update.ps1');
      await fs.promises.writeFile(preparedScript,await fs.promises.readFile(scriptPath));
      const command=spawn('powershell.exe',[
        '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
        '-File',preparedScript,'-Source',staged,'-Target',portablePath,
        '-ParentPid',String(process.pid)
      ],{detached:true,stdio:'ignore',windowsHide:true});
      await new Promise((resolve,reject)=>{
        command.once('error',reject);
        command.once('spawn',resolve);
      });
      installerStarted=true;command.unref();
      state='restarting';
      setTimeout(()=>app.quit(),350);
      return status();
    }catch(e){if(drain?.drained&&!installerStarted){try{await nativeReplacementFailed(drain.token);}catch{}}state='error';error=String(e.message||e).slice(0,140);return status();}
    finally{working=false;}
  }
  return Object.freeze({check,install,status});
}
module.exports={createPortableUpdater,pickRelease,installedBySetup,verifyWindowsSigner,WINDOWS_SIGNERS,SETUP,newer,compareBuildIds,trusted,openHttps,readJson,githubHttpError,RELEASES};
