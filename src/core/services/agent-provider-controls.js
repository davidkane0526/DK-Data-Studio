(() => {
  'use strict';
  const mime={csv:'text/csv',md:'text/markdown',txt:'text/plain',json:'application/json',
    webp:'image/webp',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',pdf:'application/pdf'};
  function mount(container,callbacks={},deps){
    const doc=container.ownerDocument;
    const el=(tag,parent,label)=>{
      const node=doc.createElement(tag);
      if(label!=null)node.textContent=label;
      parent.append(node);return node;
    };
    // This is host UI mounted inside the Agent popup. Use the same public Unit
    // runtime as workspaces, scoped to this single mount and released with it.
    const scope=window.DKDSUI.createScope('core.agent-provider-controls',{root:container});
    const units=scope.unitTemplates;
    const disclosure=(host,title)=>units.section.create(host,{variant:'disclosure',title});
    const outer=disclosure(container,'云端选项'),details=outer.element,summary=outer.header;
    const body=units.layout.create(outer.body,{variant:'stack-compact',geometry:{padding:'3px 7px',gap:'2px'}});
    // Native hidden wrappers deliberately have no Layout geometry: an inline
    // display:grid on the same node would override the HTML hidden attribute.
    const inputs=el('div',body),fields=units.layout.create(inputs,{variant:'stack-compact'});
    const choices=units.layout.create(fields,{variant:'action-grid-2',geometry:{gap:'0px'}});
    const option=(key,title,host=choices)=>{
      const item=units.check.create(host,{name:key,label:title});
      // Check is an inline primitive. In a settings row, enlarge its actual
      // label, not an inert surrounding box; keep checkbox semantics native.
      units.layout.apply(item.element,{variant:'identity',geometry:{minHeight:'34px'}});
      return item.input;
    };
    const compute=option('compute','云端计算'),schema=option('schema','结构化表格'),
      stream=option('stream','流式显示'),background=option('background','后台任务（服务端保存）');
    const followSlot=el('div',choices),follow=option('resume','接着上次云端结果',followSlot);
    const quota=units.field.create(fields,{kind:'select',label:'输出上限',value:'4096',
      options:[1024,4096,8192,16384].map(n=>({label:n+' tokens',value:String(n)}))});
    units.field.shellLayout(quota.element,{inlineLabel:{controlMinPx:0,singleRow:true}});
    const tokens=quota.control;
    const feedback=el('div',body),policy=units.note.create(feedback,{variant:'normal'});
    const recipientNote=el('strong',policy),note=el('div',policy);
    const status=units.note.create(feedback,{variant:'meta'}),results=el('div',feedback);
    status.setAttribute('role','status');
    const log=disclosure(body,'本次会话传输记录'),logs=log.element,entries=el('ol',log.body);
    let active=true,generation=0,last=null,pending=null,delta='',available=false;
    const trace=value=>{
      const time=new Date().toLocaleTimeString();
      el('li',entries,time+' · '+value);
      if(entries.children.length>24)entries.firstElementChild.remove();
    };
    function controls(){
      let recipient;
      try{recipient=window.DKDSAgentProvider.target(deps);}catch{}
      available=recipient?.presetId==='openai'&&recipient.official&&!!(window.DKDSTauriAgentHost||window.electronAPI)?.agentProviderRequest;
      inputs.hidden=!available;
      recipientNote.textContent=available?'服务商：'+recipient.label:'云端选项在此不可用';
      note.textContent=available?'仅发送已选资料和本次问题。独立上传的文件 1 小时后过期。计算和后台服务可能另计费，余额未知。'
        :'这些选项需要 OpenAI 官方接口和新版桌面或安卓客户端。其他模型仍可使用已接入的能力。';
      followSlot.hidden=!last?.resume||last.status!=='completed';
    }
    function reset(){
      generation++;pending?.cancel();pending=null;last=null;delta='';
      for(const field of [compute,schema,stream,background,follow])field.checked=false;
      tokens.value='4096';status.textContent='';results.replaceChildren();entries.replaceChildren();
      details.open=false;logs.open=false;summary.textContent='云端选项';controls();
    }
    function action(parent,title,fn,save=false){
      const {button}=units.action.create(parent,{direct:true,label:title,nativeSave:save?'export':undefined});
      button.addEventListener('click',async event=>{
        if(!event.isTrusted||button.disabled)return;
        const id=generation;
        button.disabled=true;
        try{await fn();}
        catch(error){if(active&&generation===id)status.textContent=error.message;}
        finally{button.disabled=false;}
      });
      return button;
    }
    function showFile(item,result){
      const row=el('div',results),fileName=item.name;
      el('span',row,fileName+' ');
      const start=action(row,'获取文件',async()=>{
        if(pending)throw Error('已有文件正在获取。');
        const id=generation;
        pending=window.DKDSAgentProvider.prepare(deps);
        const handle=pending;
        const stop=action(row,'取消',()=>handle.cancel());
        let file;
        try{file=await handle.download(item,{onEvent});}
        finally{stop.remove();if(pending===handle)pending=null;}
        if(!active||id!==generation||!handle.current())return;
        start.remove();
        const extension=fileName.split('.').pop().toLowerCase();
        const type=Object.hasOwn(mime,extension)?mime[extension]:'application/octet-stream';
        action(row,'保存到本机',async()=>{
          if(!handle.current())throw Error('当前工程或 AI 服务已变更。');
          const saved=await deps.api('saveBase64',{defaultName:fileName,base64:file.base64,mimeType:type,
            source:'agent.result',filters:[{name:'结果文件',extensions:[/^[a-z0-9]{1,10}$/.test(extension)?extension:'*']}]});
          if(id===generation)status.textContent=saved?'已保存 '+fileName:'未保存文件。';
        },true);
        if(callbacks.saveResult&&type.startsWith('image/')){
          action(row,'保存为派生图片',async()=>{
            if(!handle.current())throw Error('当前工程或 AI 服务已变更。');
            const image=await window.DKDSAgentProvider.inspectImage(file,type);
            if(!active||id!==generation||!handle.current())return;
            const {provider,model,compute,responseId,usage}=result;
            const saved=await callbacks.saveResult({...image,name:fileName,provider,model,compute,responseId,usage});
            if(id===generation&&saved)status.textContent='已保存派生图片：'+saved.name+' · '+image.width+' × '+image.height;
          });
        }
        if(callbacks.saveResult&&['csv','json','md','txt'].includes(extension)){
          action(row,'保存为派生表',async()=>{
            if(!handle.current())throw Error('当前工程或 AI 服务已变更。');
            const bytes=Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0));
            const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
            const {provider,model,compute,responseId,usage}=result;
            const saved=await callbacks.saveResult({text,name:fileName,mime:type,provider,model,compute,responseId,usage});
            if(id===generation&&saved)status.textContent='已保存派生表：'+saved.name+' · '+saved.rows+' 行';
          });
        }
      });
    }
    function present(result){
      if(!active||!result)return;
      last=result;follow.checked=false;results.replaceChildren();controls();
      const {usage,compute,status:state,files=[],provider,model,responseId}=result;
      const metering=usage?'输入 '+(usage.input??'?')+' / 输出 '+(usage.output??'?')+' tokens':'用量未知';
      const evidence=compute?.verified?' · 有执行记录':compute?.requested?' · 未核验执行':'';
      const preview=result.coverage?.kind==='provider-preview'?' · CSV 预览上限 1,000 行':'';
      status.textContent=provider+' · '+model+' · '+state+' · '+metering+evidence+preview;
      summary.textContent='云端选项 · '+(files.length?files.length+' 个文件':state==='completed'?'查看用量':state);
      trace(status.textContent+(responseId?' · '+responseId:''));
      if(compute?.calls?.length){
        const proof=disclosure(results,'查看云端计算记录');
        const area=units.field.create(proof.body,{kind:'textarea',label:'执行记录',readOnly:true}).control;
        area.rows=5;
        area.value=compute.calls.map(call=>[call.id,call.status,call.code,...call.outputs.map(x=>x.logs||x.type)].join('\n')).join('\n\n');
      }
      if(files.length){details.open=true;el('div',results,'云端容器闲置后可能过期，请及时下载。');files.forEach(item=>showFile(item,result));}
    }
    function onEvent(event){
      if(!active)return;
      const size=event.size==null?'':' · '+event.size+' 字节';
      switch(event.type){
        case 'response.output_text.delta':
          delta=(delta+event.delta).slice(-150);
          status.textContent='接收中（非最终结果） · '+delta;return;
        case 'upload.staged':
          status.textContent='正在分块读取 '+Math.round(event.bytes/event.size*100)+'%';return;
        case 'request.start':delta='';results.replaceChildren();status.textContent='已发起请求 · '+event.route;break;
        case 'upload.start':status.textContent='准备上传'+size;break;
        case 'upload.sending':status.textContent='正在上传'+size;break;
        case 'upload.completed':status.textContent='上传完成'+size+' · '+event.fileId;break;
        case 'file.preview':status.textContent='CSV 预览上限 '+event.maxRows+' 行，未核验全表';break;
        case 'download.start':status.textContent='正在获取结果文件';break;
        case 'download.completed':status.textContent='已获取结果'+size;break;
        case 'transfer.failed':status.textContent=event.message;break;
        default:return;
      }
      trace(event.provider+' · '+event.model+' · '+status.textContent);
    }
    function options(){
      controls();
      const id=generation,valid=()=>active&&generation===id;
      const enabled=available&&(compute.checked||schema.checked||stream.checked||background.checked||follow.checked||tokens.value!=='4096');
      return {active:enabled,compute:available&&compute.checked,schema:available&&schema.checked,stream:available&&stream.checked,
        background:available&&background.checked,maxOutputTokens:available?Number(tokens.value):4096,
        resume:available&&follow.checked?last?.resume:null,
        onEvent:event=>{if(valid())onEvent(event);},onResult:result=>{if(valid())present(result);}};
    }
    stream.addEventListener('change',()=>{if(stream.checked)background.checked=false;});
    background.addEventListener('change',()=>{if(background.checked)stream.checked=false;});
    details.addEventListener('toggle',()=>{if(details.open)controls();});
    reset();
    return Object.freeze({options,reset,present,dispose(){active=false;generation++;pending?.cancel();pending=null;last=null;scope.dispose();details.remove();}});
  }
  window.DKDSAgentProviderControls=Object.freeze({mount});
})();
