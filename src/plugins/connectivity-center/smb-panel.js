(() => {
  'use strict';
  function mount({ctx,dom,connectivity,esc,fmt,$,setText,setBusy,show,hide,hot={blocked:()=>false,run:fn=>fn()}}){
    const basename=value=>String(value||'').replaceAll('\\','/').split('/').filter(Boolean).pop()||'remote.dat';
    const parentPath=value=>String(value||'').replaceAll('\\','/').replace(/^\/+|\/+$/g,'').split('/').slice(0,-1).join('/');
    // A pasted ordinary UNC is only a draft. Resolve it into the existing
    // server/share/relative-folder route after a deliberate button click.
    const typedPath=value=>/[\\/]/.test(String(value||''));
    function parseUnc(value){
      const raw=String(value||''),invalid=()=>{throw new Error('请输入有效的 SMB UNC 路径。');};
      if(!raw.startsWith('\\\\')||/[\/\x00-\x1f\x7f-\x9f]/.test(raw)||raw.trim()!==raw)invalid();
      const parts=raw.slice(2).split('\\');
      if(parts[parts.length-1]==='')parts.pop();
      const [server,share='',...folders]=parts;
      const label=/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
      if(!server||server.length>253||!server.split('.').every(v=>label.test(v)))invalid();
      if(/^[0-9.]+$/.test(server)&&server.includes('.')&&
        (server.split('.').length!==4||!server.split('.').every(v=>/^(?:0|[1-9]\d{0,2})$/.test(v)&&Number(v)<=255)))invalid();
      const bytes=value=>new TextEncoder().encode(value).length;
      const ordinary=value=>{
        const key=value.split('.')[0].trimEnd().toUpperCase();
        return !!value&&value.trim()===value&&!/[<>:"|?*\\/\x00-\x1f\x7f-\x9f]/.test(value)&&
          !value.endsWith('.')&&bytes(value)<=255&&
          !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|IPC\$|PIPE|MAILSLOT|(?:COM|LPT)[1-9¹²³])$/.test(key);
      };
      const folder=folders.join('/');
      if((parts.length>1&&!ordinary(share))||folders.length>64||bytes(folder)>2048||folders.some(v=>!ordinary(v)))invalid();
      return {server,share,folder};
    }
    const prefsKey='dkds.smb.browser.v1',pickerRouteKey='dkds.smb.picker-route.v1';
    const lastPickerRoute=()=>{try{return localStorage.getItem(pickerRouteKey)==='native';}catch{return false;}};
    let preferPicker=lastPickerRoute();
    function rememberPickerRoute(native){preferPicker=native;try{if(native)localStorage.setItem(pickerRouteKey,'native');else if(lastPickerRoute())localStorage.removeItem(pickerRouteKey);}catch{}}
    const loadPrefs=()=>{try{return {server:'',share:'',domain:'',username:'',guest:false,favorites:[],...JSON.parse(localStorage.getItem(prefsKey)||'{}'),password:''};}catch{return {server:'',share:'',domain:'',username:'',password:'',guest:false,favorites:[]};}};
    const savePrefs=value=>{const current=loadPrefs(),next={...current,...value,password:''};localStorage.setItem(prefsKey,JSON.stringify(next));return next;};

    const smbOverlay=dom.create('div',{className:'dksvc-overlay dkds-overlay hidden',dataset:{dkdsOverlayStack:'foreground',dkdsOverlayEffect:'dim'},html:`
      <div class="dksvc-window dksmb-window dkds-dialog-shell dkds-material-role-elevated" data-dkds-action-density="regular" role="dialog" aria-modal="true">
        <div class="dksvc-head dkds-surface-header"><span class="dksvc-title dkds-surface-title">SMB 网络文件</span><span id="dksmbModeLabel" class="dksvc-sub dkds-meta">导入数据</span><button id="dksmbClose" class="dksvc-close dkds-icon-button dkds-panel-close-button" aria-label="关闭">×</button></div>
        <div class="dksmb-layout">
          <aside class="dksmb-nav dkds-material-role-sidebar"><div class="dksmb-nav-title"><span>网络位置</span><button id="dksmbDiscover" class="dksmb-btn dkds-action-button">扫描</button></div><div id="dksmbNav"></div></aside>
          <section class="dksmb-browser dkds-material-role-surface">
            <div class="dksmb-toolbar dkds-material-role-chrome"><button id="dksmbUp" class="dksmb-btn dkds-action-button">↑ 上级</button><div id="dksmbPath" class="dksmb-path">尚未连接 SMB 共享</div><button id="dksmbFavorite" class="dksmb-btn dkds-action-button" data-dkds-tooltip="收藏当前共享">☆</button><button id="dksmbRefresh" class="dksmb-btn dkds-action-button">刷新</button></div>
            <div class="dksmb-list-head dkds-surface-muted"><span></span><span>名称</span><span>大小</span><span>修改时间</span></div><div id="dksmbList" class="dksmb-list dkds-list dkds-material-role-surface"><div class="dksmb-empty">输入服务器地址或点击左侧扫描网络设备。</div></div>
            <div class="dksmb-connection dkds-material-role-sidebar"><input id="dksmbServer" placeholder="服务器 / UNC" aria-label="服务器名称、IP 或 UNC 路径"><input id="dksmbShare" placeholder="共享"><input id="dksmbDomain" placeholder="域（可选）"><input id="dksmbUser" placeholder="用户名"><input id="dksmbPassword" type="password" placeholder="密码"><label class="dksmb-guest dkds-check"><input id="dksmbGuest" type="checkbox">访客</label></div>
          </section>
        </div>
        <div class="dksmb-foot dkds-material-role-chrome"><button id="dksmbNativeBrowse" class="dksmb-btn dkds-action-button hidden" data-dkds-action-layout="standalone" aria-label="浏览 Windows 网络目录">浏览…</button><button id="dksmbShares" class="dksmb-btn dkds-action-button" data-dkds-action-layout="standalone">列出共享</button><span id="dksmbFootNote" class="dksmb-foot-note"></span><button id="dksmbCancel" class="dksmb-btn dkds-action-button" data-dkds-action-layout="standalone">取消</button><button id="dksmbCommit" class="dksmb-primary primary dkds-action-button" data-dkds-action-layout="standalone" disabled>导入所选文件</button></div>
      </div>`});
    dom.append(dom.query('body'),smbOverlay);

    const smbMove=ctx.ui.layout.move({id:'smb-browser-dialog',target:$('.dksmb-window'),handle:$('.dksmb-window .dksvc-head'),bounds:smbOverlay});
    // ---- SMB file manager -------------------------------------------------
    let smbMode='auto',smbPath='',smbEntries=[],selectedPaths=new Set(),servers=[],shares=[],smbBusy=false;
    let legacyTypedEdited=false,legacyRequestGeneration=0,nativeLocation=null,nativeAvailable=false,nativePickBusy=false,smbReadBusy=false,manualDraft=null,disposed=false;
    const pref=loadPrefs();
    $('#dksmbServer').value=pref.server||'';$('#dksmbShare').value=pref.share||'';$('#dksmbDomain').value=pref.domain||'';$('#dksmbUser').value=pref.username||'';$('#dksmbGuest').checked=!!pref.guest;
    const connection=()=>({server:$('#dksmbServer').value.trim(),share:$('#dksmbShare').value.trim(),domain:$('#dksmbGuest').checked?'':$('#dksmbDomain').value.trim(),username:$('#dksmbGuest').checked?'':$('#dksmbUser').value.trim(),password:$('#dksmbGuest').checked?'':$('#dksmbPassword').value});
    const favoriteKey=(server,share)=>`${server}/${share}`.toLowerCase();
    const favorites=()=>Array.isArray(loadPrefs().favorites)?loadPrefs().favorites:[];
    const pathDraft=()=>!nativeSmbPicker&&!nativeLocation&&(legacyTypedEdited||typedPath($('#dksmbServer').value));
    const persistSmb=()=>!nativeSmbPicker&&!nativeLocation&&!pathDraft()&&savePrefs({...connection(),password:'',guest:$('#dksmbGuest').checked});
    const activeNative=()=>!!nativeLocation;
    const nativeWorking=()=>nativePickBusy||smbBusy||smbReadBusy;
    const visible=(node,yes)=>{if(yes)node.classList.remove('hidden');else node.classList.add('hidden');};
    function renderUncDraftControls(){
      if(nativeSmbPicker){visible($('#dksmbNativeBrowse'),false);return;}
      visible($('#dksmbNativeBrowse'),nativeAvailable);
      $('#dksmbNativeBrowse').disabled=nativeWorking();
      $('#dksmbServer').readOnly=activeNative();
      $('#dksmbShare').readOnly=activeNative();
      for(const id of ['dksmbDomain','dksmbUser','dksmbPassword'])visible($('#'+id),!activeNative());
      const guestLabel=$('#dksmbGuest').closest('label');if(guestLabel)visible(guestLabel,!activeNative());
      visible($('#dksmbDiscover'),!activeNative());
      if(activeNative()){
        $('#dksmbShare').disabled=false;
        if($('#dksmbShares').dataset.busy!=='true')setText('#dksmbShares','手动连接');
        $('#dksmbFavorite').disabled=true;return;
      }
      const raw=$('#dksmbServer').value,isPath=typedPath(raw);
      $('#dksmbShare').disabled=isPath;
      let label='列出共享';
      if(isPath){try{if(parseUnc(raw).share)label='打开共享';}catch{label='打开共享';}}
      if($('#dksmbShares').dataset.busy!=='true')setText('#dksmbShares',label);
      $('#dksmbFavorite').disabled=pathDraft();
    }
    function clearDraftResults(){
      legacyRequestGeneration++;smbPath='';smbEntries=[];selectedPaths.clear();shares=[];
    }
    function applyTypedPath(){
      if(nativeSmbPicker||activeNative())return false;
      const raw=$('#dksmbServer').value;
      if(typedPath(raw)){
        const parsed=parseUnc(raw);clearDraftResults();
        $('#dksmbServer').value=parsed.server;$('#dksmbShare').value=parsed.share;smbPath=parsed.folder;
      }
      legacyTypedEdited=false;renderUncDraftControls();renderSmbNav();renderSmbFiles();
      return !!connection().share;
    }
    function renderSmbNav(){
      if(nativeLocation){$('#dksmbNav').innerHTML=`<div class="dksmb-nav-row dkds-list-item active"><span>▤</span><span>${esc(nativeLocation.share)}<small>${esc(nativeLocation.server)}</small></span></div>`;return;}
      const current=connection(),fav=nativeSmbPicker?[]:favorites();
      const faveHtml=fav.length?`<div class="dksmb-nav-title"><span>收藏</span></div>${fav.map((row,i)=>`<button class="dksmb-nav-row dkds-list-item" data-favorite="${i}"><span>★</span><span>${esc(row.share)}<small>${esc(row.server)}</small></span></button>`).join('')}`:'';
      const deviceHtml=servers.length?servers.map((row,i)=>`<button class="dksmb-nav-row dkds-list-item ${String(row.address||row.name)===current.server?'active':''}" data-server="${i}"><span>▣</span><span>${esc(row.name||row.address)}<small>${esc(row.address||'')}</small></span></button>`).join(''):'<div class="dksmb-empty">尚未扫描设备</div>';
      const shareHtml=shares.length?`<div class="dksmb-nav-title"><span>共享</span></div>${shares.map((name,i)=>`<button class="dksmb-nav-row dkds-list-item ${name===current.share?'active':''}" data-share="${i}"><span>▤</span><span>${esc(name)}</span></button>`).join('')}`:'';
      $('#dksmbNav').innerHTML=`${faveHtml}<div class="dksmb-nav-title"><span>网络设备</span></div>${deviceHtml}${shareHtml}`;
    }
    function renderSmbFiles(){
      const host=$('#dksmbList');const c=nativeLocation||connection(),displayPath=[nativeLocation?.folder||(nativeSmbPicker?nativeFolder:''),smbPath].filter(Boolean).join('/');
      renderUncDraftControls();
      setText('#dksmbPath',(nativeSmbPicker||activeNative()||!preferPicker)&&!pathDraft()&&c.server&&c.share?`\\\\${c.server}\\${c.share}${displayPath?`\\${displayPath.replaceAll('/','\\')}`:''}`:'尚未连接 SMB 共享');
      if(!smbEntries.length){host.innerHTML='<div class="dksmb-empty">当前目录没有可浏览的文件。</div>';}
      else host.innerHTML=smbEntries.map((row,i)=>`<div class="dksmb-row dkds-list-item ${selectedPaths.has(row.path)?'selected':''}" data-entry="${i}"><span>${row.directory?'▸':`<input type="checkbox" ${selectedPaths.has(row.path)?'checked':''}>`}</span><span class="dksmb-name">${row.directory?'📁':'·'} ${esc(row.name)}</span><span class="dksmb-meta">${row.directory?'文件夹':fmt(row.size)}</span><span class="dksmb-meta">${esc(row.modifiedAt?String(row.modifiedAt).replace('T',' ').slice(0,16):'')}</span></div>`).join('');
      const commit=$('#dksmbCommit');commit.disabled=pathDraft()||nativeWorking()||!selectedPaths.size;commit.textContent=smbMode==='auto'?`打开所选文件${selectedPaths.size?` (${selectedPaths.size})`:''}`:`导入所选文件${selectedPaths.size?` (${selectedPaths.size})`:''}`;
      const fav=favorites().some(row=>favoriteKey(row.server,row.share)===favoriteKey(c.server,c.share));$('#dksmbFavorite').textContent=fav?'★':'☆';
      setText('#dksmbModeLabel',smbMode==='auto'?'自动识别':'导入数据');
    }
    const nativeSmbPicker=connectivity.smb.nativePicker;
    if(nativeSmbPicker){
      $('#dksmbServer').value='';$('#dksmbShare').value='';
      $('#dksmbDiscover').classList.add('hidden');
      for(const id of ['dksmbServer','dksmbShare'])$('#'+id).readOnly=true;
      for(const id of ['dksmbDomain','dksmbUser','dksmbPassword','dksmbGuest','dksmbFavorite'])$('#'+id).classList.add('hidden');
      $('#dksmbGuest').closest('label')?.classList.add('hidden');
      setText('#dksmbShares','选取共享目录');
      setText('#dksmbFootNote','在 Windows 窗口中输入 \\\\服务器\\共享，也可选择已连接的映射网络驱动器。使用系统 SMB 登录。');
    }
    let nativeFolder='';
    async function checkPickerStatus(){
      if(nativeSmbPicker||typeof connectivity.smb.pickerStatus!=='function')return;
      try{const available=await connectivity.smb.pickerStatus();if(!disposed){nativeAvailable=available===true;renderUncDraftControls();}}catch{}
    }
    function captureManualDraft(){return {values:['dksmbServer','dksmbShare','dksmbDomain','dksmbUser','dksmbPassword'].map(id=>$('#'+id).value),guest:$('#dksmbGuest').checked,typed:legacyTypedEdited};}
    function restoreManualDraft(){
      if(!manualDraft)return;
      ['dksmbServer','dksmbShare','dksmbDomain','dksmbUser','dksmbPassword'].forEach((id,i)=>$('#'+id).value=manualDraft.values[i]);
      $('#dksmbGuest').checked=manualDraft.guest;legacyTypedEdited=manualDraft.typed;manualDraft=null;
    }
    async function chooseNative(event){return hot.run(async()=>{
      if(event.isTrusted!==true||!nativeAvailable||nativeWorking()||disposed)return;
      nativePickBusy=true;const generation=legacyRequestGeneration;renderSmbFiles();
      try{
        const chosen=await connectivity.smb.pickerPick();
        if(disposed||generation!==legacyRequestGeneration){await connectivity.smb.pickerClose().catch(()=>{});return;}
        if(!chosen)return;
        if(!nativeLocation)manualDraft=captureManualDraft();
        clearDraftResults();nativeLocation=chosen;legacyTypedEdited=false;
        $('#dksmbServer').value=chosen.server;$('#dksmbShare').value=chosen.share;
        for(const id of ['dksmbDomain','dksmbUser','dksmbPassword'])$('#'+id).value='';
        $('#dksmbGuest').checked=false;rememberPickerRoute(true);
        renderSmbNav();await refreshSmb('');
      }finally{nativePickBusy=false;if(!disposed)renderSmbFiles();}
    });}
    async function leaveNative(event){
      if(event.isTrusted!==true||!nativeLocation||nativeWorking())return;
      nativePickBusy=true;nativeLocation=null;clearDraftResults();restoreManualDraft();rememberPickerRoute(false);
      try{if(await connectivity.smb.pickerRevoke()!==true)throw Error('原生 SMB 目录正在结束。');}finally{nativePickBusy=false;renderSmbNav();renderSmbFiles();}
    }
    async function refreshShares(){return hot.run(async()=>{
      if(nativeSmbPicker){
        const chosen=await connectivity.smb.pickFolder();
        if(!chosen)return;
        $('#dksmbServer').value=chosen.server;$('#dksmbShare').value=chosen.share;
        nativeFolder=chosen.folder;smbPath='';selectedPaths.clear();shares=[chosen.share];
        servers=[{address:chosen.server,name:chosen.server}];renderSmbNav();await refreshSmb();return;
      }
      if(pathDraft()||activeNative())return;
      rememberPickerRoute(false);const c=connection(),generation=legacyRequestGeneration;if(!c.server)throw new Error('请输入 SMB 服务器地址。');persistSmb();const found=await connectivity.smb.listShares(c)||[];if(generation!==legacyRequestGeneration)return;shares=found;renderSmbNav();ctx.status.set(`SMB：发现 ${shares.length} 个共享。`);
    });}
    async function refreshSmb(target=smbPath){return hot.run(async()=>{
      if(pathDraft()||(activeNative()&&smbBusy))return;
      const native=nativeLocation,c=native||connection(),generation=legacyRequestGeneration;
      if(!c.server||!c.share)throw new Error('请先选择服务器和共享。');
      if(!native){rememberPickerRoute(false);persistSmb();}
      smbBusy=true;renderSmbFiles();try{
        const found=await (native?connectivity.smb.pickerList(target):connectivity.smb.list(c,target))||[];
        if(generation!==legacyRequestGeneration||nativeLocation!==native)return;
        if(native)smbPath=target;smbEntries=found;selectedPaths=new Set([...selectedPaths].filter(path=>smbEntries.some(row=>row.path===path)));
      }finally{smbBusy=false;if(!disposed)renderSmbFiles();}
    });}
    async function discover(){return hot.run(async()=>{const found=await connectivity.smb.discover()||[];servers=(Array.isArray(found)?found:[]).map(row=>typeof row==='string'?{name:row,address:row}:{name:String(row.name||row.address||''),address:String(row.address||row.name||'')}).filter(row=>row.address);renderSmbNav();ctx.status.set(`SMB：扫描到 ${servers.length} 台设备。`);});}
    function openSmb(mode='auto'){if(hot.blocked())return false;smbMode=mode==='auto'?'auto':'data';selectedPaths.clear();show(smbOverlay);dom.frame(()=>smbMove.clamp({persist:false}));renderSmbNav();renderSmbFiles();void checkPickerStatus();if(!preferPicker&&!activeNative()&&!pathDraft()&&connection().server&&connection().share)void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));}
    function closeSmb(){hide(smbOverlay);}
    function cancelSmb(){
      closeSmb();
      if((nativeLocation||nativePickBusy)&&nativeWorking()){
        const wasNative=!!nativeLocation;nativeLocation=null;clearDraftResults();
        if(wasNative){restoreManualDraft();rememberPickerRoute(true);}
        try{void Promise.resolve(connectivity.smb.pickerClose()).catch(()=>{});}catch{}
        if(!disposed){renderSmbNav();renderSmbFiles();}
      }
    }
    dom.on($('#dksmbServer'),'input',()=>{
      if(nativeSmbPicker||activeNative()||(!legacyTypedEdited&&!typedPath($('#dksmbServer').value)))return;
      if(!legacyTypedEdited)$('#dksmbShare').value='';
      legacyTypedEdited=true;clearDraftResults();renderSmbNav();renderSmbFiles();
    });
    function explicitPathAction(event,refresh){
      if(activeNative())return event.isTrusted===true?(refresh?refreshSmb():leaveNative(event)):undefined;
      if(preferPicker&&event.isTrusted!==true)return;
      if(nativePickBusy||smbReadBusy)return;
      if(!pathDraft())return refresh?refreshSmb():refreshShares();
      if(event.isTrusted!==true||smbBusy)return;
      if(refresh&&typedPath($('#dksmbServer').value)&&!parseUnc($('#dksmbServer').value).share)
        throw new Error('请先选择 SMB 共享。');
      const hasShare=applyTypedPath();
      if(refresh&&!hasShare)throw new Error('请先选择 SMB 共享。');
      return hasShare?refreshSmb():refreshShares();
    }
    dom.on($('#dksmbClose'),'click',cancelSmb);dom.on($('#dksmbCancel'),'click',cancelSmb);dom.on(smbOverlay,'click',event=>{if(event.target===smbOverlay)cancelSmb();});
    dom.on($('#dksmbNativeBrowse'),'click',event=>{if(event.isTrusted!==true)return;return setBusy('#dksmbNativeBrowse',()=>chooseNative(event)).catch(err=>ctx.status.set('SMB：'+err.message)).finally(()=>{if(!disposed)renderUncDraftControls();});});
    dom.on($('#dksmbDiscover'),'click',event=>{if(activeNative()||nativePickBusy||((pathDraft()||preferPicker)&&event.isTrusted!==true))return;ctx.status.set('SMB：正在扫描局域网设备…');return setBusy('#dksmbDiscover',discover,'扫描中').catch(err=>ctx.status.set(`SMB 扫描失败：${err.message}`));});
    dom.on($('#dksmbShares'),'click',event=>{if(pathDraft()&&event.isTrusted!==true)return;return setBusy('#dksmbShares',()=>explicitPathAction(event,false)).catch(err=>ctx.status.set(`SMB 共享失败：${err.message}`)).finally(renderUncDraftControls);});
    dom.on($('#dksmbRefresh'),'click',event=>{if(pathDraft()&&event.isTrusted!==true)return;return setBusy('#dksmbRefresh',()=>explicitPathAction(event,true)).catch(err=>ctx.status.set(`SMB 刷新失败：${err.message}`)).finally(renderUncDraftControls);});
    dom.on($('#dksmbUp'),'click',event=>{if(pathDraft()||!smbPath||nativePickBusy||smbReadBusy||(activeNative()&&(!event.isTrusted||smbBusy)))return;const target=parentPath(smbPath);if(!activeNative())smbPath=target;void refreshSmb(target).catch(err=>ctx.status.set(`SMB：${err.message}`));});
    dom.on($('#dksmbNav'),'click',event=>{
      if(nativeSmbPicker||activeNative()||nativePickBusy||smbReadBusy||((pathDraft()||preferPicker)&&event.isTrusted!==true))return;
      const fav=event.target?.closest?.('[data-favorite]');if(fav){const row=favorites()[Number(fav.dataset.favorite)];if(!row)return;if(pathDraft()){clearDraftResults();legacyTypedEdited=false;}$('#dksmbServer').value=row.server;$('#dksmbShare').value=row.share;smbPath='';void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));return;}
      const server=event.target?.closest?.('[data-server]');if(server){const row=servers[Number(server.dataset.server)];if(!row)return;if(pathDraft()){clearDraftResults();legacyTypedEdited=false;}$('#dksmbServer').value=row.address;$('#dksmbShare').value='';smbPath='';shares=[];renderUncDraftControls();renderSmbNav();void refreshShares().catch(err=>ctx.status.set(`SMB：${err.message}`));return;}
      const share=event.target?.closest?.('[data-share]');if(share&&!pathDraft()){const name=shares[Number(share.dataset.share)];if(!name)return;$('#dksmbShare').value=name;smbPath='';selectedPaths.clear();void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));}
    });
    dom.on($('#dksmbList'),'click',event=>{if(pathDraft()||nativePickBusy||smbReadBusy||(activeNative()&&(!event.isTrusted||smbBusy)))return;const hit=event.target?.closest?.('[data-entry]');if(!hit)return;const row=smbEntries[Number(hit.dataset.entry)];if(!row)return;if(row.directory){if(event.detail>=2){if(!activeNative())smbPath=row.path;selectedPaths.clear();void refreshSmb(row.path).catch(err=>ctx.status.set(`SMB：${err.message}`));}return;}if(selectedPaths.has(row.path))selectedPaths.delete(row.path);else selectedPaths.add(row.path);renderSmbFiles();});
    dom.on($('#dksmbFavorite'),'click',()=>{if(pathDraft()||activeNative()||nativePickBusy)return;const c=connection();if(!c.server||!c.share)return;let rows=favorites(),key=favoriteKey(c.server,c.share);if(rows.some(row=>favoriteKey(row.server,row.share)===key))rows=rows.filter(row=>favoriteKey(row.server,row.share)!==key);else rows.push({server:c.server,share:c.share});savePrefs({favorites:rows});renderSmbNav();renderSmbFiles();});
    dom.on($('#dksmbCommit'),'click',event=>{if(pathDraft()||nativeWorking()||(activeNative()&&!event.isTrusted))return;return setBusy('#dksmbCommit',async()=>{
      const native=nativeLocation,c=native||connection(),paths=[...selectedPaths],generation=legacyRequestGeneration;
      if(!paths.length)return;smbReadBusy=true;
      const rows=await (native?connectivity.smb.pickerRead(paths):connectivity.smb.read(c,paths));if(disposed||nativeLocation!==native||generation!==legacyRequestGeneration)return;
      if(!rows?.length)throw new Error('SMB 未返回文件内容。');
      if(smbMode==='auto'){
        const files=[];let projects=0;
        for(let index=0;index<rows.length;index++){
          const row=rows[index],name=basename(row.name||paths[index]),path=`smb://${c.server}/${c.share}/${[native?.folder||(nativeSmbPicker?nativeFolder:''),String(row.name||paths[index]).replace(/^\/+/, '')].filter(Boolean).join('/')}`;
          let project=false;
          if(name.toLowerCase().endsWith('.json'))project=!!(await ctx.capabilities.invoke('core.project-loader','isProjectBase64',{base64:row.base64,name,path}));
          if(project){await ctx.capabilities.invoke('core.project-loader','openBase64',{base64:row.base64,path,name});projects++;}
          else files.push({name,path,base64:row.base64,size:Math.floor(String(row.base64||'').length*3/4)});
        }
        if(files.length)ctx.data.importWorkbench.open({files,source:'smb'});closeSmb();ctx.status.set(projects&&files.length?`SMB：自动打开 ${projects} 个工程，其余 ${files.length} 个文件进入导入工作台。`:projects?`SMB：已打开 ${projects} 个工程。`:`已将 ${files.length} 个 SMB 文件送入导入工作台。`);return;
      }
      const files=rows.map((row,index)=>({name:basename(row.name||paths[index]),path:`smb://${c.server}/${c.share}/${[native?.folder||(nativeSmbPicker?nativeFolder:''),String(row.name||paths[index]).replace(/^\/+/, '')].filter(Boolean).join('/')}`,base64:row.base64,size:Math.floor(String(row.base64||'').length*3/4)}));
      ctx.data.importWorkbench.open({files,source:'smb'});closeSmb();ctx.status.set(`已将 ${files.length} 个 SMB 文件送入导入工作台。`);
    }).catch(err=>ctx.status.set(`SMB 读取失败：${err.message}`)).finally(()=>{smbReadBusy=false;if(!disposed)renderSmbFiles();});});

    function hotUpdateIdle(){if(nativeWorking()||!smbOverlay.classList.contains('hidden'))return false;if(nativeSmbPicker||activeNative())return true;if($('#dksmbPassword')?.value)return false;if(typedPath($('#dksmbServer').value))return false;const saved=loadPrefs(),c=connection();return ['server','share','domain','username'].every(id=>String(c[id]||'')===String(saved.guest&&['domain','username'].includes(id)?'':saved[id]||''))&&!!$('#dksmbGuest').checked===!!saved.guest;}
    return Object.freeze({openSmb,hotUpdateIdle,dispose:()=>{disposed=true;if(nativeLocation||nativePickBusy){try{void Promise.resolve(connectivity.smb.pickerClose()).catch(()=>{});}catch{}nativeLocation=null;clearDraftResults();}smbOverlay.remove();}});
  }
  window.DKDSPluginModules.define('builtin.connectivity-center','smbPanel',Object.freeze({mount}),{replace:true});
})();
