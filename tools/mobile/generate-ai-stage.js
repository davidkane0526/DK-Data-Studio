#!/usr/bin/env node
'use strict';
// Builds mobile/src/ai/aiStageHtml.ts from the AI light used by the desktop window.
const fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'../..'),target=path.join(root,'mobile/src/ai/aiStageHtml.ts');
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n?/g,'\n');
function build(){
  const css=read('src/styles/motion/recipes.css'),start=css.indexOf('/* AI light');
  if(start<0)throw new Error('AI light styles are missing in src/styles/motion/recipes.css');
  const end=css.indexOf('/* End of AI light */',start);
  if(end<0)throw new Error('AI light styles have no end mark');
  // The layer has no theme runtime, so it carries the smallest style writer.
  const gate="window.DKDSStyleGate={set:function(e,p,v){e.style.setProperty(p,v);}};";
  const html='<!doctype html><html><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">'+
    '<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}\n'+css.slice(start,end)+'</style></head>'+
    '<body><script>window.DKDSAiStageMode=true;'+gate+'</script><script>'+read('src/core/host/mobile-interface-viewport.js')+'</script><script>'+read('src/core/host/ai-presence.js')+'</script></body></html>';
  return 'export const AI_STAGE_HTML = '+JSON.stringify(html)+';\n';
}
if(require.main===module){fs.writeFileSync(target,build());console.log('AI light page generated.');}
module.exports={build,target};
