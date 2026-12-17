'use strict';
// A local File grant is ephemeral. The parser has no project path, no native
// file API and no URL to fetch. PDF text order is not visual verification.
let reader;
function loadPdfReader(){
  if(reader)return reader;
  reader=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='generated/document-reader/reader.js';
    script.onerror=()=>{script.remove();reject(Error('本地 PDF 阅读组件不可用。请更新客户端，或选择发送完整 PDF。'));};
    script.onload=async()=>{
      const assets=script.dkdsPdfAssets;
      script.remove();
      const local=bytes=>URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
      const entry=local(assets.api);
      try{
        const lib=await import(entry);
        lib.GlobalWorkerOptions.workerSrc=local(assets.worker);
        const cmaps=assets.cmaps;
        class LocalMaps {
          async fetch({kind,filename}){
            if(kind!=='cMapUrl'||!Object.hasOwn(cmaps,filename))throw Error('No local CMap available.');
            return Uint8Array.from(atob(cmaps[filename]),char=>char.charCodeAt(0));
          }
        }
        resolve(bytes=>lib.getDocument({data:bytes,isEvalSupported:false,disableFontFace:true,useSystemFonts:false,
          BinaryDataFactory:LocalMaps,useWorkerFetch:false,useWasm:false,stopAtErrors:true,verbosity:0}));
      }catch{reject(Error('当前客户端无法加载 PDF 文字层，请改用完整 PDF。'));}
      finally{URL.revokeObjectURL(entry);}
    };
    document.head.appendChild(script);
  }).catch(error=>{reader=null;throw error;});
  return reader;
}
const CHUNK=6000;
function makeReader(file,current){
  const pdf=/\.pdf$/i.test(file.name);
  const text=/\.(?:txt|csv)$/i.test(file.name);
  let active=true,task,opened,localText,sourceHash;
  const excerpts=new WeakSet();
  const capture=row=>{excerpts.add(row);return Object.freeze(row);};
  function check(){if(!active||!current())throw Error('文档已移除或工程已切换。');}
  async function bytes(){
    check();
    const data=await file.arrayBuffer();
    check();
    if(data.byteLength!==file.size)throw Error('本地文件已改变，请重新选择。');
    const digest=await crypto.subtle.digest('SHA-256',data);
    check();
    sourceHash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    return new Uint8Array(data);
  }
  async function open(){
    if(!pdf&&!text)throw Error('图片不含可分页的文字层，请发送原图。');
    const data=await bytes();
    if(text){
      try{localText=new TextDecoder('utf-8',{fatal:true}).decode(data);}
      catch{throw Error('请将文本转为 UTF-8 后再选择。');}
      return {numPages:Math.max(1,Math.ceil(localText.length/CHUNK))};
    }
    const start=await loadPdfReader();
    check();
    task=start(data);
    try{return await task.promise;}
    catch(err){
      check();
      if(err?.name==='PasswordException')throw Error('无法读取加密 PDF 的文字层。请先在本机解密。');
      throw Error('无法打开 PDF 的文字层，请核对文件或发送完整 PDF。');
    }
  }
  async function page(number){
    check();
    const doc=await (opened??=open());
    check();
    if(!Number.isSafeInteger(number)||number<1||number>doc.numPages)throw Error('请输入 1 到 '+doc.numPages+' 之间的'+(pdf?'物理页码。':'文本块号。'));
    const info={number,total:doc.numPages,sha256:sourceHash,source:pdf?'pdf-text-layer':'utf8-chunk'};
    if(text)return {...info,text:localText.slice((number-1)*CHUNK,number*CHUNK)};
    const selected=await doc.getPage(number);
    try{
      const content=await selected.getTextContent({disableNormalization:true});
      check();
      const body=content.items.map(item=>(item.str||'')+(item.hasEOL?'\n':'')).join('');
      return {...info,text:body};
    }finally{selected.cleanup();}
  }
  async function read(number=1,chunk=1){
    const row=await page(number),totalChunks=Math.max(1,Math.ceil(row.text.length/CHUNK));
    if(!Number.isSafeInteger(chunk)||chunk<1||chunk>totalChunks)throw Error('当前页共 '+totalChunks+' 个文本块。');
    const start=(chunk-1)*CHUNK;
    return capture({...row,chunk,totalChunks,start,end:Math.min(start+CHUNK,row.text.length),text:row.text.slice(start,start+CHUNK)});
  }
  async function find(term,from=1,keepGoing=()=>true,progress=()=>{},fromChar=0){
    const needle=String(term||'').trim().toLowerCase();
    if(!needle||needle.length>160)throw Error('请输入要查找的文字（1–160 个字符）。');
    let count;
    for(let n=from;count===undefined||n<=count;n++){
      if(!keepGoing())throw Error('已停止搜索。');
      const row=await page(n);
      if(!keepGoing())throw Error('已停止搜索。');
      count=row.total;
      progress(n,count);
      const at=row.text.toLowerCase().indexOf(needle,n===from?fromChar:0);
      if(at>=0){
        // Center the preview on a match, including a term crossing a chunk boundary.
        const chunk=Math.floor(at/CHUNK)+1,start=Math.max(0,Math.min(row.text.length-CHUNK,at-200));
        return capture({...row,chunk,totalChunks:Math.ceil(row.text.length/CHUNK),start,end:Math.min(start+CHUNK,row.text.length),
          text:row.text.slice(start,start+CHUNK),match:at-start});
      }
    }
    throw Error('未在所查范围的文字层中找到。扫描图和图表没有做 OCR。');
  }
  return Object.freeze({read,find,owns:part=>excerpts.has(part),revision:async()=>{if(!sourceHash)await bytes();check();return sourceHash;},
    close(){active=false;localText=undefined;void task?.destroy().catch(()=>{});}});
}
module.exports=Object.freeze({makeReader});
