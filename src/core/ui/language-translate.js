(function(root){
 'use strict';
 // Translates interface text with tables of {Chinese: English}. "§" in both stands for a value.
 // The web host and the Android shell share this file.
 const CJK=/[\u3400-\u9fff]/,ALL=/[\u3400-\u9fff]/g;
 const MARKS={'，':', ','。':'. ','：':': ','；':'; ','（':' (','）':')','、':', ','“':'"','”':'"','！':'! ','？':'? ','「':'"','」':'"','／':'/','　':' '};
 const squeeze=text=>text.replace(/\s+/g,' ').trim();
 const count=text=>(text.match(ALL)||[]).length;
 const escape=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 function create(){
  let exact=new Map(),patterns=[],pieces=new Map(),bits=new Map();
  const cache=new Map();
  function build(tables){
   exact=new Map();patterns=[];pieces=new Map();bits=new Map();cache.clear();
   // "a · b" is a row of separate texts, so each of them counts by itself too.
   const rows=[],parted=[];
   for(const table of tables)for(const [key,value] of Object.entries(table)){
    rows.push([key,value]);
    const left=key.split(/ ?· ?/),right=value.split(/ ?· ?/);
    if(left.length>1&&left.length===right.length)left.forEach((part,i)=>{
     if(part.split('§').length===right[i].split('§').length)parted.push([part,right[i]]);
    });
   }
   for(const [index,[key,value]] of [...rows,...parted].entries()){
    const source=squeeze(key);
    if(!CJK.test(source))continue;
    if(!source.includes('§')){
     const known=exact.has(source);
     if(known&&index>=rows.length)continue;
     exact.set(source,value);
     if(known)continue;
     const list=pieces.get(source[0])||[];
     list.push(source);pieces.set(source[0],list);
     continue;
    }
    const parts=source.split('§'),longest=parts.reduce((a,b)=>b.length>a.length?b:a,'');
    const english=value.split('§');
    parts.forEach((part,i)=>{
     const bit=squeeze(part),word=squeeze(english[i]||'');
     if(count(bit)>1&&word&&!bits.has(bit))bits.set(bit,word);
    });
    patterns.push({weight:count(source),longest,value:value.split('§'),test:new RegExp('^'+parts.map(escape).join('([\\s\\S]*?)')+'$')});
   }
   // The words around the values also help with text put together from several phrases.
   for(const bit of bits.keys())if(!exact.has(bit)){
    const list=pieces.get(bit[0])||[];
    list.push(bit);pieces.set(bit[0],list);
   }
   for(const list of pieces.values())list.sort((a,b)=>b.length-a.length);
   patterns.sort((a,b)=>b.weight-a.weight);
  }
  const punctuate=text=>text.replace(/[，。：；（）、“”！？「」／　]/g,mark=>MARKS[mark]).replace(/ {2,}/g,' ').replace(/\( /g,'(').replace(/ ([,.;:)])/g,'$1').trim();
  function pattern(text){
   for(const row of patterns){
    if(!text.includes(row.longest))continue;
    const match=row.test.exec(text);
    // A single character such as "3 列" is only trusted around plain values.
    if(match&&!(row.weight<2&&match.slice(1).some(part=>CJK.test(part))))return row.value.map((part,i)=>part+(i<match.length-1?translate(match[i+1]):'')).join('').trim();
   }
   return null;
  }
  // Text put together from several phrases.
  function assemble(text){
   let out='',i=0,done=0,best=0;
   while(i<text.length){
    const found=pieces.get(text[i])?.find(phrase=>text.startsWith(phrase,i));
    if(!found){out+=text[i++];continue;}
    const english=exact.get(found)??bits.get(found);
    if(/[\w)"%:;,]$/.test(out)&&/^[\w("]/.test(english))out+=' ';
    out+=english;i+=found.length;done+=count(found);best=Math.max(best,count(found));
    if(i<text.length&&/[\w:;,]$/.test(english)&&/[A-Za-z0-9]/.test(text[i]))out+=' ';
   }
   const total=count(text);
   // A name somebody typed is left alone unless most of it is known text.
   if(done===total||best>=4&&done>=total/2)return punctuate(out);
   return text;
  }
  function translate(value){
   const text=String(value??'');
   if(!CJK.test(text))return text;
   const known=cache.get(text);
   if(known!==undefined)return known;
   const [,head,body,tail]=/^(\s*)([\s\S]*?)(\s*)$/.exec(text),plain=squeeze(body);
   const out=head+(exact.get(plain)??(plain.includes(' · ')?plain.split(' · ').map(translate).join(' · '):pattern(plain)??assemble(plain)))+tail;
   if(cache.size>4000)cache.clear();
   cache.set(text,out);
   return out;
  }
  return Object.freeze({build,translate,has:text=>CJK.test(String(text??''))});
 }
 const api=Object.freeze({create});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 else (typeof window!=='undefined'?window:root).DKDSLanguageTranslate=api;
})(typeof globalThis!=='undefined'?globalThis:this);
