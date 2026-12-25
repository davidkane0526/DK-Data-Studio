'use strict';
const MARKER='analysis.algorithm.cooperative-hot-update';
const empty=v=>v==null||Array.isArray(v)&&v.length===0;
const only=(v,x)=>Array.isArray(v)&&v.length===1&&v[0]===x;
const word=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v);
function contract(m){
 const a=m?.algorithmProvides?.[0];
 return m?.pluginType==='algorithm'&&m.algorithmProvider===true&&!!semver(m.version)&&only(m.requiresCore,'analysis.algorithms')&&only(m.capabilities,MARKER)
  &&Array.isArray(m.algorithmProvides)&&m.algorithmProvides.length===1&&word(a?.category)&&word(a?.id)&&typeof a.title==='string'&&a.title.trim()===a.title&&!!a.title&&a.version===m.version
  &&only(m.algorithmCategories,a.category)&&only(m.scripts,m.entry)&&typeof m.entry==='string'
  &&!m.systemCritical&&!m.defaultSuper&&['window','workspace','data','ui','platformPresentation'].every(k=>m[k]==null)
  &&['tasks','styles','dependencies','pluginDependencies'].every(k=>empty(m[k]));
}
const requests=m=>m?.pluginType==='algorithm'&&m.capabilities?.includes?.(MARKER);
function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
 return value;
}
function semver(value){
 if(typeof value!=='string')return null;
 const m=/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(value);
 if(!m)return null;
 const core=m.slice(1,4).map(BigInt),pre=m[4]?.split('.')||[];
 if(core.some(n=>n>18446744073709551615n)||pre.some(x=>/^[0-9]+$/.test(x)&&x.length>1&&x[0]==='0'))return null;
 return {core,pre};
}
function higher(next,old){
 const a=semver(next),b=semver(old);if(!a||!b)return false;
 for(let i=0;i<3;i++)if(a.core[i]!==b.core[i])return a.core[i]>b.core[i];
 if(!a.pre.length||!b.pre.length)return !a.pre.length&&!!b.pre.length;
 for(let i=0;i<Math.max(a.pre.length,b.pre.length);i++){
  const x=a.pre[i],y=b.pre[i];if(x===undefined||y===undefined)return x!==undefined;
  if(x===y)continue;const xn=/^[0-9]+$/.test(x),yn=/^[0-9]+$/.test(y);
  if(xn&&yn)return BigInt(x)>BigInt(y);
  if(xn!==yn)return !xn;
  return x>y;
 }
 return false;
}
function compatible(old,next){
 if(!contract(old)||!contract(next)||!higher(next.version,old.version))return false;
 // Both operands are raw native-approved manifests, not loader defaults.
 // Both renderer and desktop native stages use strict SemVer precedence.
 const normalized={...next,version:old.version,algorithmProvides:[{...next.algorithmProvides[0],version:old.algorithmProvides[0].version}]};
 return JSON.stringify(canonical(old))===JSON.stringify(canonical(normalized));
}
module.exports=Object.freeze({requests,contract,compatible});
