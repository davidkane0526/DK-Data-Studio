'use strict';
const {hostState, esc, resolveElement, cleanupCall}=require('../foundation/shortcuts');

const {bindModalKeyboard}=require('./keyboard');

  class DialogService {
    constructor(){this.overlays=new Set();}
    toneIcon(tone){return ({error:'!',warning:'!',success:'✓',info:'i'})[String(tone||'info')]||'i';}
    closeAll(){for(const overlay of [...this.overlays])overlay.__dkdsClose?.('dismiss');}
    show(spec={}){
      if(spec.signal?.aborted)return Promise.resolve(spec.cancelAction||'dismiss');
      if(typeof document==='undefined'||!document.body)return Promise.resolve(spec.defaultAction||'dismiss');
      const options={tone:'info',title:'提示',message:'',detail:'',meta:[],actions:[{id:'ok',label:'知道了',kind:'primary'}],dismissible:true,...spec};
      const actions=Array.isArray(options.actions)&&options.actions.length?options.actions:[{id:'ok',label:'知道了',kind:'primary'}];
      return new Promise(resolve=>{
        const previous=document.activeElement;
        const overlay=document.createElement('div');overlay.className='dkds-dialog-overlay';overlay.dataset.tone=String(options.tone||'info');
        const dialog=document.createElement('section');dialog.className=`dkds-dialog dkds-dialog-${String(options.tone||'info')}`;if(options.size==='comfortable')dialog.dataset.dkdsDialogSize='comfortable';dialog.setAttribute('role',options.tone==='error'?'alertdialog':'dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',String(options.title||'提示'));
        const header=document.createElement('header');header.className='dkds-dialog-header';
        const icon=document.createElement('span');icon.className='dkds-dialog-icon';icon.setAttribute('aria-hidden','true');icon.textContent=this.toneIcon(options.tone);
        const titleWrap=document.createElement('div');titleWrap.className='dkds-dialog-title-wrap';
        const title=document.createElement('strong');title.className='dkds-dialog-title';title.textContent=String(options.title||'提示');titleWrap.appendChild(title);
        if(options.subtitle){const subtitle=document.createElement('span');subtitle.className='dkds-dialog-subtitle';subtitle.textContent=String(options.subtitle);titleWrap.appendChild(subtitle);}
        header.append(icon,titleWrap);
        if(options.dismissible!==false){const x=document.createElement('button');x.type='button';x.className='dkds-dialog-close dkds-panel-close-button';x.dataset.dkdsComponentIdentity='toolbarAction';x.dataset.dkdsComponentIdentityOwner='core-dialog';x.dataset.dkdsComponentVariant='quiet';x.dataset.dkdsComponentVariantOwner='core-dialog';x.setAttribute('aria-label','关闭');x.textContent='×';header.appendChild(x);}
        const body=document.createElement('div');body.className='dkds-dialog-body';
        if(options.message){const message=document.createElement('p');message.className='dkds-dialog-message';message.textContent=String(options.message);body.appendChild(message);}
        const meta=Array.isArray(options.meta)?options.meta.filter(row=>row&&row.value!==undefined&&row.value!==null&&String(row.value)!==''):[];
        if(meta.length){const grid=document.createElement('dl');grid.className='dkds-dialog-meta';for(const row of meta){const dt=document.createElement('dt');dt.textContent=String(row.label||'');const dd=document.createElement('dd');dd.textContent=String(row.value);grid.append(dt,dd);}body.appendChild(grid);}
        if(options.detail){const details=document.createElement('details');details.className='dkds-dialog-details';if(options.detailOpen)details.open=true;const summary=document.createElement('summary');summary.textContent=String(options.detailLabel||'详细信息');const pre=document.createElement('pre');pre.textContent=String(options.detail);details.append(summary,pre);body.appendChild(details);}
        let inputNode=null;
        if(options.input&&typeof options.input==='object'){
          const field=document.createElement('label');field.className='dkds-dialog-field';const label=document.createElement('span');label.textContent=String(options.input.label||'');field.appendChild(label);
          if(String(options.input.type||'text')==='select'){inputNode=document.createElement('select');for(const row of options.input.options||[]){const option=document.createElement('option');option.value=String(row?.value??row?.id??row??'');option.textContent=String(row?.label??row?.title??row?.value??row?.id??row??'');inputNode.appendChild(option);}inputNode.value=String(options.input.value??'');}
          else{inputNode=document.createElement('input');inputNode.type=String(options.input.type||'text');inputNode.value=String(options.input.value??'');inputNode.placeholder=String(options.input.placeholder||'');}
          field.appendChild(inputNode);body.appendChild(field);
        }
        const footer=document.createElement('footer');footer.className='dkds-dialog-footer';
        const cleanup=[];let settled=false;
        const close=value=>{if(settled)return;settled=true;this.overlays.delete(overlay);overlay.remove();for(const fn of cleanup.splice(0))cleanupCall(fn);resolve(options.input?{action:value,value:String(inputNode?.value??'')}:value);};
        overlay.__dkdsClose=close;this.overlays.add(overlay);
        if(options.signal){
          const abort=()=>close(options.cancelAction||'dismiss');
          options.signal.addEventListener('abort',abort,{once:true});
          cleanup.push(()=>options.signal.removeEventListener('abort',abort));
          if(options.signal.aborted){abort();return;}
        }
        for(const action of actions){const kind=String(action.kind||'secondary');const variant=kind==='danger'?'destructive':(kind==='primary'?'primary':'secondary');const button=document.createElement('button');button.type='button';button.className=`dkds-dialog-action ${kind}`;button.dataset.dkdsComponentIdentity='toolbarAction';button.dataset.dkdsComponentIdentityOwner='core-dialog';button.dataset.dkdsComponentVariant=variant;button.dataset.dkdsComponentVariantOwner='core-dialog';button.dataset.dialogAction=String(action.id||'ok');
          if(action.nativeSave==='export')button.dataset.dkdsNativeSave='export';
          button.disabled=action.disabled===true;button.textContent=String(action.label||action.id||'确定');if(action.autofocus)button.autofocus=true;button.addEventListener('click',()=>close(action.id||'ok'));footer.appendChild(button);}
        dialog.append(header,body,footer);globalThis.DKDSMaterialSurface?.apply?.(dialog,'elevated');overlay.appendChild(dialog);document.body.appendChild(overlay);
        const closeButton=header.querySelector('.dkds-dialog-close');if(closeButton)closeButton.addEventListener('click',()=>close(options.cancelAction||'dismiss'));
        const onPointer=event=>{if(options.dismissOnBackdrop===true&&event.target===overlay)close(options.cancelAction||'dismiss');};overlay.addEventListener('pointerdown',onPointer);cleanup.push(()=>overlay.removeEventListener('pointerdown',onPointer));
        const focusTarget=inputNode||footer.querySelector('[autofocus]:enabled')||footer.querySelector('.primary:enabled')||footer.querySelector('button:enabled')||closeButton;
        cleanup.push(bindModalKeyboard(dialog,{opener:previous,initial:focusTarget,onCancel:options.dismissible===false?null:()=>close(options.cancelAction||'dismiss'),
          onInputEnter:input=>{
            if(input!==inputNode||!options.defaultAction||options.defaultAction===options.cancelAction)return false;
            const action=actions.find(a=>a.id===options.defaultAction),button=[...footer.children].find(b=>b.dataset.dialogAction===options.defaultAction);
            if(!action||!button||button.disabled||button.getAttribute('aria-disabled')==='true'||action.kind==='danger'||action.nativeSave)return false;
            close(action.id);return true;
          }}));
      });
    }
    alert(spec={}){return this.show({...spec,actions:spec.actions||[{id:'ok',label:spec.okLabel||'知道了',kind:'primary',autofocus:true}],defaultAction:'ok',cancelAction:'ok'});}
    async confirm(spec={}){const value=await this.show({...spec,actions:spec.actions||[{id:'cancel',label:spec.cancelLabel||'取消',kind:'secondary'},{id:'confirm',label:spec.confirmLabel||'确定',kind:spec.destructive?'danger':'primary',autofocus:true}],defaultAction:'confirm',cancelAction:'cancel'});return value==='confirm';}
    async prompt(spec={}){const result=await this.show({...spec,input:spec.input||{type:'text',label:spec.inputLabel||'',value:spec.value||''},actions:spec.actions||[{id:'cancel',label:spec.cancelLabel||'取消',kind:'secondary'},{id:'confirm',label:spec.confirmLabel||'确定',kind:'primary',autofocus:true}],defaultAction:'confirm',cancelAction:'cancel'});return result?.action==='confirm'?result.value:null;}
  }
  const dialogService=new DialogService();


  // Keep keyboard navigation inside this modal. Both window-capture shortcut
  // routers honor the marker only for events originating in this overlay.
  function scopeProfile(overlay){
    overlay.dataset.dkdsProfile='';
    const opener=document.activeElement;
    overlay.__dkdsReturnFocus=opener?.closest?.('.menu-anchor')?.querySelector('.menu-trigger')||opener;
    const dialog=overlay.querySelector('[role="dialog"]');
    dialog.setAttribute('aria-label',dialog.querySelector('header strong').textContent);
    overlay.addEventListener('keydown',event=>{
      event.stopPropagation(); // do not also undo, navigate or deselect the project
      if(event.key!=='Tab')return;
      const items=[...dialog.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled,summary')]
        .filter(node=>node.tabIndex>=0&&node.getClientRects().length);
      const first=items[0],last=items.at(-1);
      if(first&&event.target===(event.shiftKey?first:last)){
        event.preventDefault();(event.shiftKey?last:first).focus();
      }
    });
  }

  // Optional profile transfer for a structured host form. An import is a
  // validated field patch, never a call to set/reset or a project import.
  function profileActions({body,transfer,controls,collect,updatePreview,feedback}){
    const {action}=window.DKDSComponents;
    const picker=document.createElement('input');
    picker.type='file';picker.accept='.json,application/json';picker.hidden=true;
    let revision=0,previous=null;
    const read=input=>input.type==='checkbox'?input.checked:input.value;
    const fill=(input,value)=>{if(input.type==='checkbox')input.checked=value;else input.value=value;};
    const load=action({label:'导入布局',variant:'quiet',dataset:{profileAction:'import'},onClick:()=>picker.click()});
    const save=action({label:'导出布局',variant:'quiet',dataset:{profileAction:'export'},nativeSave:'export',onClick:async()=>{
      const started=++revision;
      let content;
      try{content=transfer.encode(collect());}
      catch(err){feedback(err.message,true);return;}
      try{
        const saved=await window.DKDSIO.saveText({defaultName:transfer.defaultName,content,
          filters:[{name:'JSON',extensions:['json']}],source:'core.settings.profile'});
        if(started===revision&&body.isConnected)feedback(saved?'布局已导出。':'未导出布局。');
      }catch{if(started===revision&&body.isConnected)feedback('无法导出布局，请检查文件权限。',true);}
    }});
    const undo=action({label:'撤销导入',variant:'quiet',dataset:{profileAction:'undo'},disabled:true,onClick:()=>{
      if(!previous)return;
      // Do not overwrite manual edits made after the import.
      for(const {input,before,imported} of previous)if(read(input)===imported)fill(input,before);
      reset();load.focus();updatePreview();feedback('已撤销导入。');
    }});
    const reset=()=>{revision++;previous=null;undo.disabled=true;};
    picker.addEventListener('change',async()=>{
      const file=picker.files?.[0];picker.value='';
      if(!file)return;
      const started=++revision;
      if(file.size>transfer.maxBytes){feedback('请选择不超过 256 KB 的 JSON 文件。',true);return;}
      let text;
      try{text=await file.text();}
      catch{if(started===revision&&body.isConnected)feedback('无法读取布局文件。',true);return;}
      if(started!==revision||!body.isConnected)return;
      try{
        const patch=transfer.decode(text);
        const changes=Object.entries(patch).map(([id,value])=>{
          const {input}=controls.get(id);
          return {input,before:read(input),value};
        });
        for(const item of changes){fill(item.input,item.value);item.imported=read(item.input);}
        previous=changes;undo.disabled=false;
        updatePreview();feedback('已载入预览。点击应用才会保存。');
      }catch(err){feedback(err.message,true);}
    });
    // A slow read may not overwrite newer edits, a reset or another import.
    body.addEventListener('input',e=>{if(e.target!==picker)revision++;});
    // A standalone wrapping layout, not a full-width shared toolbar skin.
    // Keep all three semantic actions at the canonical regular hit height.
    const group=document.createElement('div');group.dataset.profileTransfer='';group.dataset.dkdsActionDensity='regular';
    group.setAttribute('role','group');group.setAttribute('aria-label','布局导入与导出');group.append(load,save,undo);
    body.prepend(group,picker);
    return reset;
  }

  class SettingsSurface {
    constructor(scope,id,spec={}){
      this.scope=scope||null;this.owner=String(scope?.owner||spec.owner||'core');this.id=String(id||spec.id||'defaults');this.spec={title:'插件设置',fields:[],defaults:{},...spec};this.listeners=new Set();this.dialog=null;this.value=this.read();
    }
    storageKey(){return `${hostState.storagePrefix}.settings.v1.${this.owner}.${this.id}`;}
    normalize(value={}){return {...(this.spec.defaults||{}),...(value&&typeof value==='object'?value:{})};}
    read(){try{return this.normalize(JSON.parse(localStorage.getItem(this.storageKey())||'null')||{});}catch{return this.normalize({});}}
    get(key){const value=this.normalize(this.value);return key===undefined?{...value}:value?.[key];}
    commit(next,meta,reset=false){
      // Existing plugin surfaces retain their in-memory fallback. Strict
      // host preferences must commit before either value or listeners change.
      try{
        if(reset)localStorage.removeItem(this.storageKey());
        else localStorage.setItem(this.storageKey(),JSON.stringify(next));
      }catch(err){
        if(this.spec.requirePersistence===true)throw new Error('无法保存设置，请检查本机存储空间和访问权限。',{cause:err});
      }
      this.value=next;
      for(const fn of this.listeners)try{fn({...next},meta);}catch(err){console.warn('[DKDS settings change]',err);}
      return {...next};
    }
    set(patch={},meta={}){
      const base=this.spec.replaceOnSave===true?{}:this.value;
      return this.commit(this.normalize({...base,...(patch&&typeof patch==='object'?patch:{})}),meta);
    }
    reset(meta={}){return this.commit(this.normalize({}),{...meta,reset:true},true);}
    subscribe(fn,{immediate=false}={}){if(typeof fn!=='function')return()=>{};this.listeners.add(fn);if(immediate)fn(this.get(),{initial:true});return()=>this.listeners.delete(fn);}
    fieldOptions(field){const rows=Array.isArray(field?.options)?field.options:[];return rows.map(row=>typeof row==='object'?{value:String(row.value??row.id??''),label:String(row.label??row.title??row.value??row.id??'')}:{value:String(row),label:String(row)});}
    createControl(field,value){
      const type=String(field?.type||'text');let input;if(type==='select'){input=document.createElement('select');for(const row of this.fieldOptions(field)){const option=document.createElement('option');option.value=row.value;option.textContent=row.label;input.appendChild(option);}input.value=String(value??'');}
      else if(type==='boolean'||type==='checkbox'){input=document.createElement('input');input.type='checkbox';input.checked=!!value;}
      else{input=document.createElement('input');input.type=type==='number'?'number':'text';if(type==='number'&&field.step!==undefined)input.step=String(field.step);if(type==='number'&&field.min!==undefined)input.min=String(field.min);if(type==='number'&&field.max!==undefined)input.max=String(field.max);input.value=value??'';}
      input.dataset.settingId=String(field.id||'');return input;
    }
    controlValue(field,input){const type=String(field?.type||'text');if(type==='boolean'||type==='checkbox')return !!input.checked;if(type==='number'){const n=Number(input.value);return Number.isFinite(n)?n:(field.default??this.spec.defaults?.[field.id]??null);}return String(input.value??'');}
    close(reason='close'){
      const overlay=this.dialog,opener=overlay?.__dkdsReturnFocus;
      this.dialog=null;overlay?.remove?.();
      if(opener?.isConnected&&!opener.closest?.('[inert]'))opener.focus?.({preventScroll:true});
      overlay?.dispatchEvent?.(new CustomEvent('dkds:settings-closed',{detail:{reason}}));
    }
    open(options={}){
      this.close('replace');const description=options.description??this.spec.description;
      const overlay=document.createElement('div');overlay.className='dkds-settings-overlay dkds-overlay';overlay.dataset.dkdsOverlayStack='foreground';overlay.innerHTML=`<section class="dkds-settings-dialog dkds-dialog-shell" role="dialog" aria-modal="true"><header><div><strong>${esc(options.title||this.spec.title||'插件设置')}</strong>${description?`<span>${esc(description)}</span>`:''}</div><button type="button" class="dkds-panel-close-button" data-action="close" aria-label="关闭">×</button></header><div class="dkds-settings-body"></div><footer><button type="button" data-action="reset">恢复默认</button><span></span><button type="button" data-action="cancel">取消</button><button type="button" class="primary" data-action="apply">应用</button></footer></section>`;globalThis.DKDSMaterialSurface?.apply?.(overlay.querySelector('.dkds-settings-dialog'),'elevated');
      document.body.appendChild(overlay);this.dialog=overlay;const body=overlay.querySelector('.dkds-settings-body'),controls=new Map(),form=options.form,current=form?.values||this.get();
      for(const field of form?.fields||this.spec.fields||[]){if(!field?.id)continue;const row=document.createElement('label');row.className=`dkds-settings-field ${String(field.type||'text')==='boolean'||String(field.type||'text')==='checkbox'?'is-check':''}`;const text=document.createElement('span');text.className='dkds-settings-label';text.textContent=String(field.label||field.id);const input=this.createControl(field,current[field.id]);controls.set(String(field.id),{field,input});if(field.hidden){input.type='hidden';body.appendChild(input);continue;}if(String(field.type||'')==='boolean'||String(field.type||'')==='checkbox'){row.append(input,text);}else{row.append(text,input);}if(field.description){const help=document.createElement('small');help.textContent=String(field.description);row.appendChild(help);}body.appendChild(row);}
      const collect=()=>{
        const patch={};
        for(const [id,row] of controls)patch[id]=this.controlValue(row.field,row.input);
        return patch;
      };
      let resetDraft=false,preview=null,error=null,busy=false,revision=0;
      const updatePreview=()=>{
        if(!preview||busy)return;
        const id=++revision;
        const show=(text,failed=false)=>{
          if(id!==revision||!preview.isConnected)return;
          preview.removeAttribute('aria-busy');
          preview.setAttribute('role',failed?'alert':'status');
          preview.textContent=text;
        };
        const value=form.preview(collect());
        if(value?.then){
          preview.setAttribute('aria-busy','true');
          value.then(text=>show(text),err=>show(err.message,true));
        }
        else show(value);
      };
      if(form?.preview){
        preview=document.createElement('small');preview.setAttribute('aria-live','polite');
        body.prepend(preview);body.addEventListener('input',updatePreview);body.addEventListener('change',updatePreview);updatePreview();
      }
      const feedback=(message,failed=false)=>{
        error?.remove();error=null;
        if(!message)return;
        error=document.createElement('small');
        error.setAttribute('role',failed?'alert':'status');
        error.textContent=message;body.prepend(error);
        error.scrollIntoView?.({block:'nearest'});
      };
      if(form?.profile)scopeProfile(overlay);
      for(const {field,input} of controls.values()){
        if(!field.presets?.length||!window.DKDSComponents)continue;
        const {action,actionGroup}=window.DKDSComponents;
        const actions=field.presets.map(row=>action({label:row.label,dataset:{settingPreset:row.value},
          onClick:()=>{input.value=String(row.value);input.dispatchEvent(new Event('input',{bubbles:true}));}}));
        input.closest('label').after(actionGroup({wrap:true,actions}));
      }
      const resetProfile=form?.transfer&&window.DKDSComponents?
        profileActions({body,transfer:form.transfer,controls,collect,updatePreview,feedback}):null;
      const complete=(operation,reason)=>{
        if(!operation?.then){this.close(reason);return;}
        busy=true;revision++;
        overlay.setAttribute('aria-busy','true');
        const items=[...overlay.querySelectorAll('button:enabled,input:enabled,select:enabled')];
        for(const item of items)item.disabled=true;
        operation.then(()=>this.close(reason),err=>{
          busy=false;overlay.removeAttribute('aria-busy');
          preview?.removeAttribute('aria-busy');
          for(const item of items)item.disabled=false;
          feedback(err.message,true);
        });
      };
      const finish=action=>{
        if(busy)return;
        if(action!=='apply'&&action!=='reset'){complete(form?.cancel?.(),action);return;}
        const reset=action==='reset';
        let next;
        if(form){
          // A structured host form owns validation/commit. Reset is a draft
          // until Apply. Cancel never overwrites the last saved settings.
          feedback();
          if(!reset){
            try{complete(form.submit(collect(),resetDraft),action);}
            catch(err){feedback(String(err?.message||'无法保存设置。'),true);}
            return;
          }
          resetProfile?.();resetDraft=true;next=form.defaults;
        }else next=reset?this.reset({source:'settings-dialog'}):this.set(collect(),{source:'settings-dialog'});
        if(reset){
          for(const [id,row] of controls){
            const value=next[id],type=String(row.field.type||'text');
            if(type==='boolean'||type==='checkbox')row.input.checked=!!value;else row.input.value=value??'';
          }
          if(form){updatePreview();return;}
        }
        const detail=reset?{surface:this,reset:true}:{surface:this};
        try{this.spec.onApply?.(next,detail);}catch(err){console.warn('[DKDS settings apply]',err);}
        try{options.onApply?.(next,detail);}catch{}
        if(!reset)this.close(action);
      };
      overlay.addEventListener('click',event=>{const action=event.target?.closest?.('[data-action]')?.dataset?.action;if(action)finish(action);else if(event.target===overlay)finish('cancel');});overlay.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();finish('cancel');}});Promise.resolve().then(()=>overlay.querySelector('select,input,button')?.focus?.());return overlay;
    }
    button(container,options={}){const host=resolveElement(container);if(!host)return null;const button=document.createElement('button');button.type='button';button.className=String(options.className||'');button.textContent=String(options.label||'设置');button.setAttribute('aria-label',String(options.label||options.title||'设置'));button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();this.open(options);});host.appendChild(button);return button;}
    dispose(){this.close();this.listeners.clear();}
  }

  class SettingsRegistry {
    constructor(scope){this.scope=scope;this.rows=new Map();}
    define(id,spec={}){const key=String(id||spec.id||'defaults');let row=this.rows.get(key);if(row){row.spec={...row.spec,...spec};row.value=row.read();return row;}row=new SettingsSurface(this.scope,key,spec);this.rows.set(key,row);return row;}
    get(id='defaults'){return this.rows.get(String(id))||null;}
    dispose(){for(const row of this.rows.values())row.dispose?.();this.rows.clear();}
  }

module.exports=Object.freeze({DialogService, dialogService, SettingsSurface, SettingsRegistry});
