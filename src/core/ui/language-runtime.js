(function(){
 'use strict';
 // The interface language of the app, for Core and every plugin: ctx.ui.parts.language.
 // Text is written in Chinese; in English the page shows its translation. A plugin either asks
 // current() for its own wording or registers a table of {Chinese: English}.
 const KEY='dkds.language',LANGUAGES=['zh-CN','en'];
 const ATTRIBUTES=['title','aria-label','placeholder','label','alt'];
 const translator=window.DKDSLanguageTranslate.create();
 const tables=new Map(),listeners=new Set(),shown=new WeakMap();
 const read=()=>{try{return localStorage.getItem(KEY);}catch{return null;}};
 let language=read()==='en'?'en':'zh-CN',built=false,observer=null,announcing=0;
 const chosen=()=>LANGUAGES.includes(read());
 function text(value){
  if(language!=='en')return String(value??'');
  if(!built){translator.build(tables.values());built=true;}
  return translator.translate(value);
 }
 const typed=element=>element?.closest?.('textarea,script,style,[contenteditable="true"],[translate="no"]');
 function keep(node,name,source,english){
  const row=shown.get(node)||{};
  row[name]=[source,english];shown.set(node,row);
 }
 function textNode(node){
  if(!translator.has(node.data)||typed(node.parentElement))return;
  const english=text(node.data);
  if(english!==node.data){keep(node,'',node.data,english);node.data=english;}
 }
 function attribute(element,name){
  const value=element.getAttribute(name);
  if(!translator.has(value)||element.closest('[translate="no"]'))return;
  const english=text(value);
  if(english!==value){keep(element,name,value,english);element.setAttribute(name,english);}
 }
 function visit(root,onText,onElement){
  if(root.nodeType===3){onText(root);return;}
  if(root.nodeType!==1&&root.nodeType!==9)return;
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
  for(let node=walker.currentNode;node;node=walker.nextNode())
   if(node.nodeType===3)onText(node);else if(node.nodeType===1)onElement(node);
 }
 const toEnglish=root=>visit(root,textNode,element=>{for(const name of ATTRIBUTES)if(element.hasAttribute(name))attribute(element,name);});
 function toChinese(root){
  const back=node=>{
   const row=shown.get(node);
   if(!row)return;
   shown.delete(node);
   for(const [name,[source,english]] of Object.entries(row)){
    if(!name){if(node.data===english)node.data=source;}
    else if(node.getAttribute(name)===english)node.setAttribute(name,source);
   }
  };
  visit(root,back,back);
 }
 function watch(){
  if(observer||!document.documentElement)return;
  observer=new MutationObserver(rows=>{
   for(const row of rows){
    if(row.type==='characterData')textNode(row.target);
    else if(row.type==='attributes')attribute(row.target,row.attributeName);
    else for(const node of row.addedNodes)toEnglish(node);
   }
  });
  observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:ATTRIBUTES});
 }
 function apply(){
  if(!document.documentElement)return;
  document.documentElement.lang=language;
  if(language==='en'){watch();toEnglish(document.documentElement);}
  else{observer?.disconnect();observer=null;toChinese(document.documentElement);}
 }
 function announce(){
  for(const listener of [...listeners])try{listener(language);}catch(error){console.error('[DKDS language]',error);}
 }
 function set(next,{persist=true}={}){
  if(!LANGUAGES.includes(next)||next===language)return language;
  language=next;
  if(persist)try{localStorage.setItem(KEY,next);}catch{}
  // Owners that write their own wording go first; the rest is translated after them.
  announce();apply();
  return language;
 }
 function register(owner,table){
  const id=String(owner);
  tables.set(id,table||{});built=false;
  if(language==='en'){
   if(observer)toEnglish(document.documentElement);
   announcing=announcing||setTimeout(()=>{announcing=0;for(const send of mirrors)send(snapshot());},200);
  }
  return ()=>{tables.delete(id);built=false;};
 }
 // The Android shell draws its own text and gets the language and the tables.
 const mirrors=new Set();
 const snapshot=()=>({language,tables:language==='en'?[...tables.values()]:[]});
 function mirror(send){
  mirrors.add(send);send(snapshot());
  const stop=subscribe(()=>send(snapshot()));
  return ()=>{mirrors.delete(send);stop();};
 }
 function subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);}
 window.addEventListener?.('storage',event=>{if(event.key===KEY)set(event.newValue==='en'?'en':'zh-CN',{persist:false});});
 for(const name of ['alert','confirm','prompt']){
  const native=window[name]?.bind(window);
  if(native)window[name]=(message,...rest)=>native(text(message),...rest);
 }
 const api=Object.freeze({current:()=>language,set,toggle:()=>set(language==='en'?'zh-CN':'en'),chosen,subscribe,register,text,mirror});
 window.DKDSLanguage=api;
 apply();
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',apply,{once:true});
})();
