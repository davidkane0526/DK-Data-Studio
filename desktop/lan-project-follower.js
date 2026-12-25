'use strict';
// Separate loopback-only project follower. Never dispatches through the
// legacy wildcard LAN static server or accepts its pairing credentials.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const TTL=2*60*60*1000;
const ID=/^[a-f0-9]{48}$/;
const HTTP_HEADERS={
 'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
};
const token=()=>crypto.randomBytes(24).toString('hex');
const pairKey=()=>String(crypto.randomInt(0,10000)).padStart(4,'0');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const html=(title,body)=>'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><style>body{font:16px system-ui;margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f6fc;color:#15233a}main{width:min(360px,80vw);padding:28px;background:white;border:1px solid #d9e0eb;border-radius:14px}h1{font-size:22px}p{font-size:14px}input,button{font:inherit;padding:9px;margin:4px}</style><main>'+body+'</main>';
const pairPage=html('DKDS · 当前工程配对','<h1>DKDS · 当前工程</h1><p>输入桌面端显示的 4 位配对码。</p><form method="post" action="/api/pair"><input name="key" aria-label="配对码" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autofocus><button>完成配对</button></form><p>完成配对后，请在桌面端点击“共享当前工程”。</p>');
const readyPage=html('DKDS · 等待共享当前工程','<h1>DKDS · 配对完成</h1><p role="status">请在桌面端点击“共享当前工程”，确认后将在浏览器打开当前工程。若已经共享，请查看已打开的工程标签页。</p><p>独立网页版请在桌面端切换服务模式。</p>');
const viewer=()=>fs.readFileSync(path.join(__dirname,'lan-current-project.html'));
const script=()=>fs.readFileSync(path.join(__dirname,'lan-current-project.js'));
const integer=v=>typeof v==='string'&&/^\d{1,16}$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
function one(req,name){
 const values=req.headersDistinct?.[name];
 if(values)return values.length===1?values[0]:null;
 return typeof req.headers?.[name]==='string'?req.headers[name]:null;
}
function cookie(req){
 const raw=one(req,'cookie');if(!raw)return null;
 const hits=raw.split(';').map(v=>v.trim()).filter(v=>v.startsWith('dkds_project_pair='));
 const v=hits.length===1?hits[0].slice('dkds_project_pair='.length):null;
 return ID.test(v||'')?v:null;
}
function projection(route,query){
 if(!query||query.length>640||query.includes('+'))return null;
 const params=new Map();
 try{for(const item of query.split('&')){
  const i=item.indexOf('=');if(i<1)return null;
  const key=item.slice(0,i),value=decodeURIComponent(item.slice(i+1));
  if(params.has(key))return null;params.set(key,value);
 }}catch{return null;}
 const v=k=>integer(params.get(k));
 if(route==='/api/desktop-project/index'||route==='/api/desktop-project/workflows'){
  if([...params.keys()].some(k=>!['offset','revision'].includes(k)))return null;
  const offset=v('offset'),revision=params.has('revision')?v('revision'):null;
  if(offset===null||offset>100000||params.has('revision')&&revision===null||offset!==0&&revision===null)return null;
  return {kind:route.endsWith('/index')?'index':'workflows',cursor:{offset,revision}};
 }
 if(route!=='/api/desktop-project/rows'||params.size!==5||[...params.keys()].some(k=>!['id','lifetime','revision','start','limit'].includes(k)))return null;
 const artifactId=params.get('id'),lifetime=v('lifetime'),revision=v('revision'),start=v('start'),limit=v('limit');
 if(!artifactId||Buffer.byteLength(artifactId)>160||/[\x00-\x1f\x7f-\x9f]/.test(artifactId)||!lifetime||revision===null||start===null||!limit||limit>100)return null;
 return {kind:'rows',range:{artifactId,lifetime,revision,start,limit}};
}
function respond(res,status,body='',headers={}){
 const b=Buffer.isBuffer(body)?body:Buffer.from(body);
 res.writeHead(status,{...HTTP_HEADERS,'Content-Type':'text/plain; charset=utf-8','Content-Length':b.length,...headers});
 res.end(b);
}
const redirect=(res,location,headers={})=>respond(res,303,'',{Location:location,...headers});
function readPair(req){return new Promise(resolve=>{
 if(one(req,'content-type')!=='application/x-www-form-urlencoded'){resolve(null);return;}
 let data='',done=false;
 const finish=v=>{if(!done){done=true;resolve(v);}};
 req.on('data',chunk=>{if(done)return;data+=chunk;if(data.length>128){finish(null);req.destroy();}});
 req.on('end',()=>finish(/^key=\d{4}$/.test(data)?data.slice(4):null));req.on('error',()=>finish(null));req.on('aborted',()=>finish(null));
});}
class ScopedProjectFollower {
 constructor({port,notify=()=>{},now=Date.now}){
  this.port=port;this.notify=notify;this.now=now;this.key=pairKey();this.session=null;this.grant=null;this.expiry=null;this.attempts=0;this.window=now();this.retired=false;
 }
 get origin(){return 'http://127.0.0.1:'+this.port;}
 paired(){return !this.retired&&this.session;}
 active(){
  if(this.grant&&(!this.paired()||this.grant.session!==this.session||this.now()>=this.grant.expires||!this.grant.owner.live()))this.revoke(false);
  return !!this.grant;
 }
 revoke(signal=true){const old=this.grant;this.grant=null;clearTimeout(this.expiry);this.expiry=null;if(old&&signal)this.notify();}
 rotate(){const old=this.key;this.key=pairKey();if(old===this.key)this.key=String((Number(old)+1)%10000).padStart(4,'0');this.session=null;this.revoke(false);this.notify();}
 retire(){this.retired=true;this.session=null;this.revoke(false);}
 grantTo(session,owner){
  if(!session||session!==this.paired()||!owner?.live())throw Error('当前配对或工程已变更。');
  this.revoke(false);const view=token();this.grant={view,session,owner,expires:this.now()+TTL};
  this.expiry=setTimeout(()=>this.revoke(),TTL);this.expiry.unref?.();this.notify();
  return this.origin+'/desktop-project#view='+view+'&mode=project';
 }
 pair(res,key){
  if(this.now()-this.window>=60000){this.window=this.now();this.attempts=0;}
  if(this.attempts>=24){respond(res,429,'稍后重试');return;}
  if(!/^\d{4}$/.test(key||'')||!same(key,this.key)){this.attempts++;respond(res,403,'配对码不正确');return;}
  if(this.session){respond(res,409,'已有配对浏览器，请在桌面刷新配对码后重试。');return;}
  this.session=token();this.notify();
  redirect(res,'/project-pair-ready',{'Set-Cookie':'dkds_project_pair='+this.session+'; HttpOnly; SameSite=Strict; Path=/'});
 }
 async handle(req,res){
  const authority='127.0.0.1:'+this.port;
  if(this.retired||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||
     one(req,'host')!==authority||(req.headers.origin!==undefined&&one(req,'origin')!==this.origin)){respond(res,403);return;}
  if(typeof req.url!=='string'||req.url.length>2048){respond(res,400);return;}
  const [route,query,...extra]=req.url.split('?');
  const session=cookie(req),authorized=!!session&&same(session,this.session);
  if(extra.length){respond(res,400);return;}
  if(req.method==='GET'&&['/','/pair'].includes(route)){
   if(authorized){redirect(res,'/project-pair-ready');return;}
   if(query&&/^key=\d{4}$/.test(query)){this.pair(res,query.slice(4));return;}
   respond(res,200,pairPage,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'same-origin'});return;
  }
  if(req.method==='POST'&&route==='/api/pair'&&!query){
   if(authorized){redirect(res,'/project-pair-ready');return;}
   const key=await readPair(req);if(res.destroyed)return;
   this.pair(res,key);return;
  }
  if(req.method==='POST'&&route==='/api/logout'&&!query){
   if(!authorized){respond(res,403);return;}
   this.session=null;this.revoke(false);this.notify();
   respond(res,200,'',{'Set-Cookie':'dkds_project_pair=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});return;
  }
  if(req.method==='GET'&&!query&&['/project-pair-ready','/desktop-project','/desktop-project-view.js'].includes(route)){
   if(!authorized){redirect(res,'/');return;}
   if(route==='/project-pair-ready')respond(res,200,readyPage,{'Content-Type':'text/html; charset=utf-8'});
   else if(route==='/desktop-project')respond(res,200,viewer(),{'Content-Type':'text/html; charset=utf-8'});
   else respond(res,200,script(),{'Content-Type':'application/javascript; charset=utf-8'});
   return;
  }
  if(route.startsWith('/api/desktop-project')){
   const view=one(req,'x-dkds-project-view');
   if(req.method!=='GET'||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&one(req,'content-length')!=='0')||
     !authorized||!this.active()||!ID.test(view||'')||!same(view,this.grant.view)){respond(res,403);return;}
   const q=projection(route,query);if(!q){respond(res,400);return;}
   const grant=this.grant;
   const result=await grant.owner.read(q).catch(()=>({status:403}));
   if(!this.active()||this.grant!==grant||!same(session,this.session)){respond(res,403);return;}
   if(result.status===403){this.revoke();respond(res,403);return;}
   if(result.status!==200){respond(res,result.status===503?503:409);return;}
   respond(res,200,JSON.stringify(result.payload),{'Content-Type':'application/json; charset=utf-8'});return;
  }
  // No static app or legacy API fallback on the project listener.
  respond(res,404);
 }
}
module.exports=Object.freeze({ScopedProjectFollower,projection});
