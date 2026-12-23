'use strict';

// Separate from generic chat JSON: fixed first-party origin, multipart bytes,
// streamed event forwarding and bounded binary reads, not renderer-supplied URLs.
const MAX_FILE=49999999, MAX_DOWNLOAD=16*1024*1024, MAX_JSON=8*1024*1024;
const identifier=value=>{
  if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{1,180}$/.test(value))throw Error('Invalid provider reference.');
  return value;
};
async function readBody(response,limit,onChunk){
  const chunks=[];let total=0;
  if(!response.body)return Buffer.alloc(0);
  for await(const chunk of response.body){
    total+=chunk.byteLength;
    if(total>limit)throw Error('Provider result exceeds local byte budget.');
    if(onChunk)onChunk(chunk);else chunks.push(chunk);
  }
  return onChunk?null:Buffer.concat(chunks,total);
}
async function readEvents(response,emit){
  let partial='',final=null,lines=[];
  const decoder=new TextDecoder();
  const line=value=>{
    if(value.startsWith('data:'))lines.push(value.slice(5).trimStart());
    if(value||!lines.length)return;
    const data=lines.join('\n');lines=[];
    if(data==='[DONE]')return;
    const event=JSON.parse(data);
    if(event.type==='error')throw Error('Provider stream failed.');
    if(/^response\.(completed|failed|incomplete|cancelled)$/.test(event.type)){
      final=event.response;return;
    }
    if(event.type==='response.output_text.delta'||event.type==='response.created'||event.type==='response.in_progress'){
      emit({type:event.type,delta:typeof event.delta==='string'?event.delta:'',responseId:event.response?.id});
    }
  };
  await readBody(response,4*MAX_JSON,chunk=>{
    const rows=(partial+decoder.decode(chunk,{stream:true})).split(/\r?\n/);
    partial=rows.pop();rows.forEach(line);
  });
  line(partial+decoder.decode());line('');
  if(!final)throw Error('Provider stream did not finish.');
  return final;
}
function createProviderTransport({loadKey}){
  const running=new Map(),uploads=new Map();
  function release(id){
    const stage=uploads.get(id);
    if(stage){clearTimeout(stage.timer);uploads.delete(id);}
    return stage;
  }
  function cancel(id){
    const pending=running.get(id);
    pending?.abort();
    return !!release(id)||!!pending;
  }
  function stageChunk(id,{size,offset,base64}){
    if(!Number.isSafeInteger(size)||size<=0||size>MAX_FILE||typeof base64!=='string'||base64.length>512*1024)
      throw Error('Invalid upload size.');
    let row=uploads.get(id);
    if(!row&&offset===0){
      row={size,bytes:Buffer.alloc(size),offset:0};uploads.set(id,row);
    }
    if(!row||row.size!==size||offset!==row.offset)throw Error('Wrong upload offset.');
    const bytes=Buffer.from(base64,'base64');
    if(!bytes.length||offset+bytes.length>size)throw Error('Invalid chunk.');
    bytes.copy(row.bytes,offset);row.offset+=bytes.length;
    clearTimeout(row.timer);row.timer=setTimeout(()=>release(id),120000);row.timer.unref();
    return {ok:true,body:{offset:row.offset}};
  }
  async function request(payload={},emit=()=>{}){
    const {operation,requestId:id}=payload;
    if(!/^pdf-[a-f0-9-]{36}$/i.test(id)||running.has(id))throw Error('Invalid provider request ID.');
    if(operation==='stage')return stageChunk(id,payload);
    const key=loadKey('openai');
    if(!key){release(id);throw Error('Missing API key.');}
    const headers={Authorization:'Bearer '+key};
    let path,method='POST',body;
    switch(operation){
      case 'upload': {
        const row=release(id),ext=payload.extension;
        if(!row||row.offset!==row.size||!['pdf','png','jpg','webp','csv','txt'].includes(ext))
          throw Error('Incomplete provider upload.');
        const mime={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',webp:'image/webp',csv:'text/csv',txt:'text/plain'}[ext];
        path='/files';body=new FormData();body.set('purpose','user_data');
        body.set('expires_after[anchor]','created_at');body.set('expires_after[seconds]','3600');
        body.set('file',new Blob([row.bytes],{type:mime}),'document.'+ext);
        break;
      }
      case 'respond':
        path='/responses';headers['Content-Type']='application/json';body=JSON.stringify(payload.body);break;
      case 'retrieve':
        path='/responses/'+identifier(payload.responseId)+'?include%5B%5D=code_interpreter_call.outputs';method='GET';break;
      case 'cancel':path='/responses/'+identifier(payload.responseId)+'/cancel';break;
      case 'download':
        path='/containers/'+identifier(payload.containerId)+'/files/'+identifier(payload.fileId)+'/content';method='GET';break;
      default:throw Error('Unknown provider operation.');
    }
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),120000);
    running.set(id,controller);
    try{
      const response=await fetch('https://api.openai.com/v1'+path,{method,body,headers,signal:controller.signal,redirect:'manual'});
      const {ok,status}=response;
      if(!ok){await response.body?.cancel?.();return {ok,status};}
      if(operation==='download'){
        const bytes=await readBody(response,MAX_DOWNLOAD);
        return {ok,status,body:{base64:bytes.toString('base64'),size:bytes.length}};
      }
      const data=operation==='respond'&&payload.body?.stream
        ?await readEvents(response,event=>emit({requestId:id,...event}))
        :JSON.parse((await readBody(response,MAX_JSON)).toString('utf8'));
      return {ok,status,body:data};
    }finally{clearTimeout(timer);running.delete(id);}
  }
  return Object.freeze({request,cancel});
}
module.exports={createProviderTransport};
