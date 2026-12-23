'use strict';
// Hosted paired experiment only. Run AFTER the normal staged benchmark has
// instrumented the trusted Core assets. No product switch, no CSP changes.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {planResources}=require('./tauri-top-preruntime-probe.cjs');
const rootPath='/src/plugin-window/index.html';
const hash=s=>createHash('sha256').update(s,'utf8').digest('hex');
const norm=s=>s.replace(/\r\n/g,'\n');
const fileRuntime=plan=>plan.scripts.at(-1);
function aggregate(html,read,inlineRuntime=false){
 const css=norm(read('/src/core.css')),plan=planResources(html,css),sourceTags=[];
 const get=p=>{const s=norm(read(p));if(!s||s.includes('\0'))throw Error('Invalid authored aggregate asset');return s;};
 // The exact admitted imports use only self-contained data SVG URLs. Fail closed on
 // newly added URL syntax or additional import/charset/namespace rules rather
 // than change their resolution. Keep named layer order and rule text intact.
 const validCss=s=>{
   const urlCheck=s.replace(/\burl\("data:image\/svg\+xml,[^"\r\n]*"\)/g,'');
   if(/<\/style\b/i.test(s)||/@(?:import|charset|namespace)\b|\b(?:url|(?:-webkit-)?image-set|src)\s*\(/i.test(urlCheck))
     throw Error('CSS requires explicit rebasing/review before aggregation');
   return s;
 };
 let n=0;
 const flat=css.replace(/@import\s+url\("([^"]+)"\)\s+layer\(([^)]*)\);/g,(_,raw,layer)=>{
   const file=plan.imports[n++];if(!file||!/^dkds\.[a-z-]+$/.test(layer))throw Error('Unexpected CSS layer');
   return '@layer '+layer+' {\n'+validCss(get(file))+'\n}';
 });
 if(n!==37||/@import\b/.test(flat))throw Error('Incomplete CSS import flattening');
 validCss(flat);
 const style=validCss(get(plan.styles[1]));
 let script=0,styleIndex=0,runtimeBytes=null;
 const output=html.replace(/<link\b[^>]*?\brel="stylesheet"[^>]*?\bhref="([^"]+)"[^>]*>|<script\b[^>]*?\bsrc="([^"]+)"[^>]*><\/script>/g,(tag,href,src)=>{
   if(href){
     const id=styleIndex++;if(id>=2)throw Error('Unexpected stylesheet');
     return '<style data-dkds-fixture-style="'+id+'">'+(id===0?flat:style)+'</style>';
   }
   const id=script++;
   if(id===47){
     if(tag!=='<script defer src="./runtime.js"></script>')throw Error('Deferred runtime seam drift');
     if(!inlineRuntime)return tag;
     runtimeBytes=get(fileRuntime(plan));
     // A literal inline module retains browser-native deferred scheduling.
     // Runtime is a single IIFE with no module imports, top-level globals,
     // currentScript dependence or sloppy-only syntax. Re-review any drift.
     if(!/^\s*\(\(\)\s*=>\s*\{/.test(runtimeBytes)||!runtimeBytes.trimEnd().endsWith('})();')||
        /<\/?script\b|<!--|\b(?:this|arguments|eval|var|with)\b|document\s*\.\s*(?:currentScript|scripts|write(?:ln)?)\b|\bimport\s*\(|\bimport\.meta/.test(runtimeBytes))throw Error('Deferred runtime module semantics need review');
     new Function('"use strict";\n'+runtimeBytes);
     return '<script type="module" data-dkds-fixture-runtime="1">'+runtimeBytes+'</script>';
   }
   const file=plan.scripts[id],bytes=get(file);
   if(!file||!/^<script src="[^"]+"><\/script>$/.test(tag)||
      /<\/?script\b|<!--|document\s*\.\s*(?:currentScript|scripts|write(?:ln)?)\b|import\.meta/i.test(bytes))
      throw Error('Classic script semantics need review: '+id);
   sourceTags.push(bytes);
   // Separate literal tags preserve parser location, strict directives,
   // global declarations, error isolation and separate script execution.
   return '<script>'+bytes+'</script>';
 });
 if(script!==48||styleIndex!==2||sourceTags.length!==47)throw Error('Unexpected parser asset counts');
 const inline=[...output.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
 if(inline.length!==47||inline.some((s,i)=>s!==sourceTags[i])||(inlineRuntime?output.match(/<script type="module" data-dkds-fixture-runtime="1">([\s\S]*?)<\/script>/)?.[1]!==runtimeBytes:!output.includes('<script defer src="./runtime.js"></script>')))throw Error('Aggregate script bytes/order changed');
 const styles=[...output.matchAll(/<style data-dkds-fixture-style="[01]">([\s\S]*?)<\/style>/g)].map(m=>m[1]);
 if(styles.length!==2||styles[0]!==flat||styles[1]!==style)throw Error('Aggregate stylesheet bytes changed');
 // Verify the same original non-resource HTML, including titlebar/docks and
 // script placement. Removing replacements leaves precisely the same skeleton.
 const originalSkeleton=html.replace(/<link\b[^>]*?\brel="stylesheet"[^>]*?\bhref="[^"]+"[^>]*>|<script\b[^>]*?\bsrc="[^"]+"[^>]*><\/script>/g,'[fixture-static-asset]');
 const outputSkeleton=output.replace(/<style data-dkds-fixture-style="[01]">[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<script defer src="\.\/runtime\.js"><\/script>|<script type="module" data-dkds-fixture-runtime="1">[\s\S]*?<\/script>/g,'[fixture-static-asset]');
 if(originalSkeleton!==outputSkeleton)throw Error('Aggregate parser skeleton changed');
 return {html:output,manifest:{classicCount:47,layerCount:37,stylesheets:2,deferredCount:1,inlineRuntime,runtimeSha256:runtimeBytes===null?null:hash(runtimeBytes),scriptSha256:sourceTags.map(hash),cssSha256:styles.map(hash),htmlSha256:hash(output)}};
}
function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!(process.argv.length===2||process.argv.length===3&&process.argv[2]==='--inline-runtime'))throw Error('Hosted aggregate fixture only');
 const dist=path.resolve('dist/tauri-web'),entry=path.join(dist,rootPath.slice(1));
 const read=p=>fs.readFileSync(path.join(dist,p.slice(1)),'utf8');
 const result=aggregate(read(rootPath),read,process.argv[2]==='--inline-runtime');
 fs.writeFileSync(entry,result.html,'utf8');
 console.log('TOP_AGGREGATE_MANIFEST '+JSON.stringify(result.manifest));
}
if(require.main===module)main();
module.exports={aggregate};
