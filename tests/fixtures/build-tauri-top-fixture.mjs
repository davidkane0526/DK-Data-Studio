// Regenerate the deterministic SDK-authored, non-production Windows TOP fixture.
import {writePackage} from '../../sdk/format2/plugin-package-codec.mjs';
import {writeFileSync} from 'node:fs';
const id='org.dkds.fixture.nativetop',activity='fixture-native-top';
const manifest={id,name:'External ZIP TOP QA',version:'1.0.0',apiVersion:'1.19.0',pluginType:'workbench',enabled:true,entry:'plugin.js',scripts:['support.js','plugin.js'],styles:['fixture.css'],
 requiresCore:['runtime','status','workspace','data.model','data.artifacts','ui.workspace','ui.unit-templates','ui.activities','ui.top-workspace','ui.pages'],
 capabilities:['ui.page','ui.top-workspace','ui.plugin-workspace'],
 platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'adaptive'}},
 workspace:{role:'top',activity,icon:'◇',title:'External ZIP TOP QA'},
 window:{activity,title:'External ZIP TOP QA',width:1200,height:760,minWidth:820,minHeight:560,prewarm:false,reuse:true,persistence:'project',artifactHydration:'live'}};
const source=`DKDSPlugins.define(${JSON.stringify(manifest)},async ctx=>{
  if(globalThis.__dkdsFixtureSupport!==17)throw Error('ZIP support script did not run before entry');
  const act='fixture-native-top',pageId='fixtureNativeTopPage';
  let value=1;
  ctx.project.registerSlice('qa',{serialize:()=>({value}),restore:x=>{value=x?.value??1;sync();},reset:()=>{value=1;sync();}});
  ctx.ui.activities.add({id:act,label:'Fixture Native TOP',icon:'◇',openMode:'window',artifactHydration:'live',onActivate:()=>{ctx.workspace.openPage(pageId);sync();}});
  const page=ctx.ui.pages.add({id:'fixture-native-top-page',pageId,activity:act,label:'Fixture Native TOP',title:'Fixture Native TOP',toolbar:false,html:''});
  const units=ctx.ui.unitTemplates;
  const body=units.page.create(page,{variant:'analysis'}).element;
  const host=units.layout.create(body,{variant:'identity'});
  const workbench=units.workspace.create(host,{variant:'standard',header:false,activity:act,primaryScroll:'safe'});
  const main=units.layout.create(null,{variant:'stack-comfortable'});
  const form=document.createElement('div');
  const field=document.createElement('input');field.id='fixtureTopValue';field.type='number';form.append(field);
  const el=document.createElement('output');el.id='fixtureTopProtection';form.append(el);
  const seed=document.createElement('button');seed.textContent='Seed normal project';seed.id='fixtureTopSeed';form.append(seed);
  const result=document.createElement('button');result.textContent='Append child result';result.id='fixtureTopAppend';form.append(result);
  const row=(id,y)=>ctx.data.model.createSeries({id,x:[0,1],y:[y,y+1]});
  seed.onclick=()=>ctx.data.artifacts.add(row('external-top-prior',31));
  result.onclick=()=>{
    let protection=0;
    try{ctx.data.artifacts.remove('external-top-prior');}catch{protection++;}
    try{ctx.data.artifacts.upsert(row('external-top-prior',-1));}catch{protection++;}
    el.textContent=String(protection);
    if(protection===2)ctx.data.artifacts.add(row('external-top-result',Number(result.dataset.fixtureReading??41)));
  };
  field.onchange=()=>{value=Number(field.value);ctx.project.capture();};
  function sync(){field.value=String(value);}
  sync();
  main.append(form);
  workbench.compose({primary:{id:'main',label:'主界面',presentationRole:'scientific-primary',scroll:'safe',titlePolicy:'host-only',mainNode:main},primes:[],subs:[]});
  ctx.ui.topWorkspace.register({id:act,activity:act,label:'Fixture Native TOP',icon:'◇',layout:{mode:'native',root:{selector:'#fixtureNativeTopPage .dkds-plugin-workspace'},primary:{id:'main',role:'analysis-primary',presentationRole:'scientific-primary',priority:100,collapsible:false},prime:[],sub:[]}});
  globalThis.__dkdsTopTcp=()=>ctx.services.require('tcp');
  globalThis.__dkdsTopFixtureRead=()=>({value, prior:ctx.data.artifacts.get('external-top-prior')?.y?.[0], result:ctx.data.artifacts.get('external-top-result')?.y?.[0]});
  return {deactivate(){workbench.dispose?.();}};
});
`;
const files={'plugin.js':source,'support.js':'globalThis.__dkdsFixtureSupport=17;\n','fixture.css':'#fixtureTopValue{max-width:10rem}\n','opaque.txt':'not executable\n'};
writeFileSync(new URL('./tauri-format2-top-sample.b64',import.meta.url),writePackage({manifest,files}).toString('base64')+'\n');
