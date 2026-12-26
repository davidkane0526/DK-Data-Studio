(() => {
  'use strict';
  function mount({ctx,dom,connectivity,esc,fmt,$,setText,setBusy,show,hide,hot={blocked:()=>false,run:fn=>fn()}}){
    const basename=value=>String(value||'').replaceAll('\\','/').split('/').filter(Boolean).pop()||'remote.dat';
    const parentPath=value=>String(value||'').replaceAll('\\','/').replace(/^\/+|\/+$/g,'').split('/').slice(0,-1).join('/');
    const prefsKey='dkds.smb.browser.v1',nativePrefsKey='dkds.smb.native-browser.v1';
    const nativeSmbPicker=connectivity.smb.nativePicker;
    const loadPrefs=()=>{try{return {server:'',share:'',domain:'',username:'',guest:false,favorites:[],...JSON.parse(localStorage.getItem(prefsKey)||'{}'),password:''};}catch{return {server:'',share:'',domain:'',username:'',password:'',guest:false,favorites:[]};}};
    const savePrefs=value=>{const current=loadPrefs(),next={...current,...value,password:''};localStorage.setItem(prefsKey,JSON.stringify(next));return next;};
    // Native hints are separate from the non-native credential form. Store only
    // explicitly selected Windows locations, never a credential, grant or draft.
    const nativeRecord=row=>row&&typeof row.server==='string'&&row.server.length>0&&row.server.length<=253&&
      typeof row.share==='string'&&row.share.length>0&&row.share.length<=255&&
      typeof row.folder==='string'&&row.folder.length<=2048
        ?{server:row.server,share:row.share,folder:row.folder}:null;
    const loadNativePrefs=()=>{try{const value=JSON.parse(localStorage.getItem(nativePrefsKey)||'{}');return {last:nativeRecord(value?.last),favorites:Array.isArray(value?.favorites)?value.favorites.slice(0,32).map(nativeRecord).filter(Boolean):[]};}catch{return {last:null,favorites:[]};}};
    const saveNativePrefs=patch=>{const value={...loadNativePrefs(),...patch};const clean={last:nativeRecord(value.last),favorites:value.favorites.slice(0,32).map(nativeRecord).filter(Boolean)};try{localStorage.setItem(nativePrefsKey,JSON.stringify(clean));}catch{ctx.status.set('SMB 位置无法保存；本次选择仍可使用。');}};
    const nativeKey=row=>JSON.stringify([row.server.toLowerCase(),row.share.toLowerCase(),row.folder.toLowerCase()]);
    const sameShare=(a,b)=>!!a&&!!b&&a.server.toLowerCase()===b.server.toLowerCase()&&a.share.toLowerCase()===b.share.toLowerCase();

    const smbOverlay=dom.create('div',{className:'dksvc-overlay dkds-overlay hidden',dataset:{dkdsOverlayStack:'foreground',dkdsOverlayEffect:'dim'},html:`
      <div class="dksvc-window dksmb-window dkds-dialog-shell dkds-material-role-elevated" data-dkds-action-density="regular" role="dialog" aria-modal="true">
        <div class="dksvc-head dkds-surface-header"><span class="dksvc-title dkds-surface-title">SMB 网络文件</span><span id="dksmbModeLabel" class="dksvc-sub dkds-meta">导入数据</span><button id="dksmbClose" class="dksvc-close dkds-icon-button dkds-panel-close-button" aria-label="关闭">×</button></div>
        <div class="dksmb-layout">
          <aside class="dksmb-nav dkds-material-role-sidebar"><div class="dksmb-nav-title"><span>网络位置</span><button id="dksmbDiscover" class="dksmb-btn dkds-action-button">扫描</button></div><div id="dksmbNav"></div></aside>
          <section class="dksmb-browser dkds-material-role-surface">
            <div class="dksmb-toolbar dkds-material-role-chrome"><button id="dksmbUp" class="dksmb-btn dkds-action-button">↑ 上级</button><div id="dksmbPath" class="dksmb-path">尚未连接 SMB 共享</div><button id="dksmbFavorite" class="dksmb-btn dkds-action-button" data-dkds-tooltip="收藏当前共享">☆</button><button id="dksmbRefresh" class="dksmb-btn dkds-action-button">刷新</button></div>
            <div class="dksmb-list-head dkds-surface-muted"><span></span><span>名称</span><span>大小</span><span>修改时间</span></div><div id="dksmbList" class="dksmb-list dkds-list dkds-material-role-surface"><div class="dksmb-empty">输入服务器地址或点击左侧扫描网络设备。</div></div>
            <div class="dksmb-connection dkds-material-role-sidebar"><input id="dksmbServer" placeholder="服务器 / IP"><input id="dksmbShare" placeholder="共享"><input id="dksmbDomain" placeholder="域（可选）"><input id="dksmbUser" placeholder="用户名"><input id="dksmbPassword" type="password" placeholder="密码"><label class="dksmb-guest dkds-check"><input id="dksmbGuest" type="checkbox">访客</label></div>
          </section>
        </div>
        <div class="dksmb-foot dkds-material-role-chrome"><button id="dksmbShares" class="dksmb-btn dkds-action-button" data-dkds-action-layout="standalone">列出共享</button><span id="dksmbFootNote" class="dksmb-foot-note"></span><button id="dksmbCancel" class="dksmb-btn dkds-action-button" data-dkds-action-layout="standalone">取消</button><button id="dksmbCommit" class="dksmb-primary primary dkds-action-button" data-dkds-action-layout="standalone" disabled>导入所选文件</button></div>
      </div>`});
    dom.append(dom.query('body'),smbOverlay);

    const smbMove=ctx.ui.layout.move({id:'smb-browser-dialog',target:$('.dksmb-window'),handle:$('.dksmb-window .dksvc-head'),bounds:smbOverlay});
    // ---- SMB file manager -------------------------------------------------
    let smbMode='auto',smbPath='',smbEntries=[],selectedPaths=new Set(),servers=[],shares=[],smbBusy=false;
    const pref=nativeSmbPicker?(loadNativePrefs().last||{}):loadPrefs();
    $('#dksmbServer').value=pref.server||'';$('#dksmbShare').value=pref.share||'';$('#dksmbDomain').value=nativeSmbPicker?'':pref.domain||'';$('#dksmbUser').value=nativeSmbPicker?'':pref.username||'';$('#dksmbGuest').checked=!nativeSmbPicker&&!!pref.guest;
    const draft=()=>({server:$('#dksmbServer').value.trim(),share:$('#dksmbShare').value.trim()});
    const connection=()=>({...draft(),domain:$('#dksmbGuest').checked?'':$('#dksmbDomain').value.trim(),username:$('#dksmbGuest').checked?'':$('#dksmbUser').value.trim(),password:$('#dksmbGuest').checked?'':$('#dksmbPassword').value});
    let nativeLocation=null,nativePickerBusy=false,nativeFolder='';
    const nativeAccess=()=>nativeLocation&&sameShare(nativeLocation,draft())?nativeLocation:null;
    const accessConnection=()=>nativeSmbPicker?nativeAccess():connection();
    const nativeFavoriteRow=()=>nativeAccess()?{...nativeLocation,folder:[nativeLocation.folder,smbPath].filter(Boolean).join('/')}:null;
    function typedNativeHint(){
      const row=draft();
      // Full ordinary UNC can be pasted into the server field. Split it into
      // typed components before handing it to the strict native hint validator.
      if(row.server.startsWith('\\\\')){
        if(row.share)throw Error('请填写完整 UNC 路径，或分别填写服务器和共享名称。');
        const parts=row.server.slice(2).split('\\');if(parts.at(-1)==='')parts.pop();
        if(!parts.length||parts.some(part=>!part||part==='.'||part==='..'||part.includes('/'))||parts[0]==='?')throw Error('请输入普通 SMB UNC 路径。');
        return {server:parts[0],share:parts[1]||'',folder:parts.slice(2).join('/')};
      }
      if(!row.server)throw Error('请输入 SMB 服务器 / IP，也可点击浏览。');
      // An explicit server without a share is a native browsing hint only.
      if(!row.share)return {...row,folder:''};
      const previous=nativeAccess()||loadNativePrefs().last;
      return {...row,folder:previous&&sameShare(row,previous)?previous.folder:''};
    }
    const favoriteKey=(server,share)=>`${server}/${share}`.toLowerCase();
    const favorites=()=>Array.isArray(loadPrefs().favorites)?loadPrefs().favorites:[];
    const persistSmb=()=>!nativeSmbPicker&&savePrefs({...connection(),password:'',guest:$('#dksmbGuest').checked});
    function renderSmbNav(){
      const current=connection(),fav=nativeSmbPicker?loadNativePrefs().favorites:favorites();
      if(nativeSmbPicker){
        const last=loadNativePrefs().last,disabled=nativePickerBusy||smbBusy?'disabled':'';
        const favHtml=fav.length?'<div class="dksmb-nav-title"><span>收藏</span></div>'+fav.map((row,i)=>'<button class="dksmb-nav-row dkds-list-item" data-favorite="'+i+'" '+disabled+'><span>★</span><span>'+esc(row.share)+'<small>'+esc([row.server,row.folder].filter(Boolean).join('/'))+'</small></span></button>').join(''):'';
        const lastHtml=last?'<button class="dksmb-nav-row dkds-list-item" data-native-last="1" '+disabled+'><span>▤</span><span>'+esc(last.share)+'<small>'+esc([last.server,last.folder].filter(Boolean).join('/'))+'</small></span></button>':'<div class="dksmb-empty">尚未打开共享</div>';
        $('#dksmbNav').innerHTML=favHtml+'<div class="dksmb-nav-title"><span>最近打开</span></div>'+lastHtml;return;
      }
      const faveHtml=fav.length?`<div class="dksmb-nav-title"><span>收藏</span></div>${fav.map((row,i)=>`<button class="dksmb-nav-row dkds-list-item" data-favorite="${i}"><span>★</span><span>${esc(row.share)}<small>${esc(row.server)}</small></span></button>`).join('')}`:'';
      const deviceHtml=servers.length?servers.map((row,i)=>`<button class="dksmb-nav-row dkds-list-item ${String(row.address||row.name)===current.server?'active':''}" data-server="${i}"><span>▣</span><span>${esc(row.name||row.address)}<small>${esc(row.address||'')}</small></span></button>`).join(''):'<div class="dksmb-empty">尚未扫描设备</div>';
      const shareHtml=shares.length?`<div class="dksmb-nav-title"><span>共享</span></div>${shares.map((name,i)=>`<button class="dksmb-nav-row dkds-list-item ${name===current.share?'active':''}" data-share="${i}"><span>▤</span><span>${esc(name)}</span></button>`).join('')}`:'';
      $('#dksmbNav').innerHTML=`${faveHtml}<div class="dksmb-nav-title"><span>网络设备</span></div>${deviceHtml}${shareHtml}`;
    }
    function renderSmbFiles(){
      const host=$('#dksmbList');const granted=accessConnection(),c=granted||{},displayPath=[nativeSmbPicker?nativeFolder:'',smbPath].filter(Boolean).join('/');
      setText('#dksmbPath',c.server&&c.share?`\\\\${c.server}\\${c.share}${displayPath?`\\${displayPath.replaceAll('/','\\')}`:''}`:'尚未连接 SMB 共享');
      if(nativeSmbPicker&&!granted){host.innerHTML='<div class="dksmb-empty">输入服务器 / IP 浏览共享，也可直接指定共享。</div>';}
      else if(!smbEntries.length){host.innerHTML='<div class="dksmb-empty">当前目录没有可浏览的文件。</div>';}
      else host.innerHTML=smbEntries.map((row,i)=>`<div class="dksmb-row dkds-list-item ${selectedPaths.has(row.path)?'selected':''}" data-entry="${i}"><span>${row.directory?'▸':`<input type="checkbox" ${selectedPaths.has(row.path)?'checked':''}>`}</span><span class="dksmb-name">${row.directory?'📁':'·'} ${esc(row.name)}</span><span class="dksmb-meta">${row.directory?'文件夹':fmt(row.size)}</span><span class="dksmb-meta">${esc(row.modifiedAt?String(row.modifiedAt).replace('T',' ').slice(0,16):'')}</span></div>`).join('');
      const commit=$('#dksmbCommit');commit.disabled=smbBusy||nativePickerBusy||!granted||!selectedPaths.size;commit.textContent=smbMode==='auto'?`打开所选文件${selectedPaths.size?` (${selectedPaths.size})`:''}`:`导入所选文件${selectedPaths.size?` (${selectedPaths.size})`:''}`;
      const activeNativeFavorite=nativeFavoriteRow();
      const fav=nativeSmbPicker?!!activeNativeFavorite&&loadNativePrefs().favorites.some(row=>nativeKey(row)===nativeKey(activeNativeFavorite)):favorites().some(row=>favoriteKey(row.server,row.share)===favoriteKey(c.server,c.share));
      $('#dksmbFavorite').textContent=fav?'★':'☆';
      if(nativeSmbPicker){
        const busy=nativePickerBusy||smbBusy;
        for(const id of ['dksmbServer','dksmbShare','dksmbDiscover','dksmbShares'])$('#'+id).disabled=busy;
        $('#dksmbRefresh').disabled=busy||!granted;$('#dksmbUp').disabled=busy||!granted||!smbPath;$('#dksmbFavorite').disabled=busy||!activeNativeFavorite;
      }
      setText('#dksmbModeLabel',smbMode==='auto'?'自动识别':'导入数据');
    }
    if(nativeSmbPicker){
      for(const id of ['dksmbDomain','dksmbUser','dksmbPassword','dksmbGuest'])$('#'+id).classList.add('hidden');
      $('#dksmbGuest').closest('label')?.classList.add('hidden');
      $('#dksmbServer').placeholder='服务器 / IP 或 UNC 路径';
      $('#dksmbShare').placeholder='共享（可选）';
      setText('#dksmbDiscover','浏览…');
      setText('#dksmbShares','打开共享');
      setText('#dksmbFootNote','使用 Windows SMB 登录。');
      for(const id of ['dksmbServer','dksmbShare'])dom.on($('#'+id),'input',()=>{
        // Typing changes only a draft, never a native grant or network call.
        if(nativeLocation&&!sameShare(nativeLocation,draft())){nativeLocation=null;nativeFolder='';smbEntries=[];smbPath='';selectedPaths.clear();}
        renderSmbNav();renderSmbFiles();
      });
    }
    async function refreshShares(hint){return hot.run(async()=>{
      if(nativeSmbPicker){
        if(nativePickerBusy||smbBusy)return;
        const suggestion=hint===undefined?typedNativeHint():hint;
        nativePickerBusy=true;renderSmbNav();renderSmbFiles();
        try{
          const chosen=await connectivity.smb.pickFolder(suggestion);
          if(!chosen)return;
          const row=nativeRecord(chosen);if(!row)throw Error('Windows 返回了无效的 SMB 位置。');
          nativeLocation=row;$('#dksmbServer').value=row.server;$('#dksmbShare').value=row.share;
          nativeFolder=row.folder;smbPath='';smbEntries=[];selectedPaths.clear();
          saveNativePrefs({last:row});renderSmbNav();await refreshSmb();
        }finally{nativePickerBusy=false;renderSmbNav();renderSmbFiles();}
        return;
      }
      const c=connection();if(!c.server)throw new Error('请输入 SMB 服务器地址。');persistSmb();shares=await connectivity.smb.listShares(c)||[];renderSmbNav();ctx.status.set(`SMB：发现 ${shares.length} 个共享。`);
    });}
    async function refreshSmb(){return hot.run(async()=>{
      const c=accessConnection();if(!c?.server||!c.share)throw new Error(nativeSmbPicker?'请先打开服务器共享。':'请先选择服务器和共享。');if(nativeSmbPicker&&smbBusy)return;persistSmb();smbBusy=true;renderSmbFiles();try{const entries=await connectivity.smb.list(c,smbPath)||[];if(!nativeSmbPicker||nativeAccess()===c){smbEntries=entries;selectedPaths=new Set([...selectedPaths].filter(path=>smbEntries.some(row=>row.path===path)));}}finally{smbBusy=false;renderSmbFiles();}
    });}
    async function discover(){return hot.run(async()=>{const found=await connectivity.smb.discover()||[];servers=(Array.isArray(found)?found:[]).map(row=>typeof row==='string'?{name:row,address:row}:{name:String(row.name||row.address||''),address:String(row.address||row.name||'')}).filter(row=>row.address);renderSmbNav();ctx.status.set(`SMB：扫描到 ${servers.length} 台设备。`);});}
    function openSmb(mode='auto'){if(hot.blocked())return false;smbMode=mode==='auto'?'auto':'data';selectedPaths.clear();show(smbOverlay);dom.frame(()=>smbMove.clamp({persist:false}));renderSmbNav();renderSmbFiles();if(!nativeSmbPicker&&connection().server&&connection().share)void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));}
    function closeSmb(){hide(smbOverlay);}
    dom.on($('#dksmbClose'),'click',closeSmb);dom.on($('#dksmbCancel'),'click',closeSmb);dom.on(smbOverlay,'click',event=>{if(event.target===smbOverlay)closeSmb();});
    dom.on($('#dksmbDiscover'),'click',event=>{if(nativeSmbPicker){if(!event.isTrusted)return;return setBusy('#dksmbDiscover',()=>refreshShares(null)).catch(err=>ctx.status.set('SMB 选择失败：'+err.message));}ctx.status.set('SMB：正在扫描局域网设备…');return setBusy('#dksmbDiscover',discover,'扫描中').catch(err=>ctx.status.set(`SMB 扫描失败：${err.message}`));});
    dom.on($('#dksmbShares'),'click',event=>{if(nativeSmbPicker&&!event.isTrusted)return;return setBusy('#dksmbShares',()=>refreshShares()).catch(err=>ctx.status.set(`SMB 共享失败：${err.message}`));});
    dom.on($('#dksmbRefresh'),'click',event=>{if(nativeSmbPicker&&(!event.isTrusted||nativePickerBusy||smbBusy||!nativeAccess()))return;return setBusy('#dksmbRefresh',refreshSmb).catch(err=>ctx.status.set(`SMB 刷新失败：${err.message}`));});
    dom.on($('#dksmbUp'),'click',event=>{if(nativeSmbPicker&&(!event.isTrusted||nativePickerBusy||smbBusy||!nativeAccess()))return;if(!smbPath)return;smbPath=parentPath(smbPath);void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));});
    dom.on($('#dksmbNav'),'click',event=>{
      if(nativeSmbPicker){
        if(!event.isTrusted||nativePickerBusy||smbBusy)return;
        const prefs=loadNativePrefs(),favorite=event.target?.closest?.('[data-favorite]'),last=event.target?.closest?.('[data-native-last]');
        const row=favorite?prefs.favorites[Number(favorite.dataset.favorite)]:last?prefs.last:null;
        if(row)void refreshShares(row).catch(err=>ctx.status.set('SMB 选择失败：'+err.message));
        return;
      }
      const fav=event.target?.closest?.('[data-favorite]');if(fav){const row=favorites()[Number(fav.dataset.favorite)];if(!row)return;$('#dksmbServer').value=row.server;$('#dksmbShare').value=row.share;smbPath='';void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));return;}
      const server=event.target?.closest?.('[data-server]');if(server){const row=servers[Number(server.dataset.server)];if(!row)return;$('#dksmbServer').value=row.address;$('#dksmbShare').value='';smbPath='';shares=[];renderSmbNav();void refreshShares().catch(err=>ctx.status.set(`SMB：${err.message}`));return;}
      const share=event.target?.closest?.('[data-share]');if(share){const name=shares[Number(share.dataset.share)];if(!name)return;$('#dksmbShare').value=name;smbPath='';selectedPaths.clear();void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));}
    });
    dom.on($('#dksmbList'),'click',event=>{if(nativeSmbPicker&&(!event.isTrusted||nativePickerBusy||smbBusy||!nativeAccess()))return;const hit=event.target?.closest?.('[data-entry]');if(!hit)return;const row=smbEntries[Number(hit.dataset.entry)];if(!row)return;if(row.directory){if(event.detail>=2){smbPath=row.path;selectedPaths.clear();void refreshSmb().catch(err=>ctx.status.set(`SMB：${err.message}`));}return;}if(selectedPaths.has(row.path))selectedPaths.delete(row.path);else selectedPaths.add(row.path);renderSmbFiles();});
    dom.on($('#dksmbFavorite'),'click',event=>{if(nativeSmbPicker){
      if(!event.isTrusted||nativePickerBusy||smbBusy)return;const row=nativeFavoriteRow();if(!row)return;
      let rows=loadNativePrefs().favorites,key=nativeKey(row);
      if(rows.some(item=>nativeKey(item)===key))rows=rows.filter(item=>nativeKey(item)!==key);
      else rows=[...rows.slice(-31),row];
      saveNativePrefs({favorites:rows});renderSmbNav();renderSmbFiles();return;
    }const c=connection();if(!c.server||!c.share)return;let rows=favorites(),key=favoriteKey(c.server,c.share);if(rows.some(row=>favoriteKey(row.server,row.share)===key))rows=rows.filter(row=>favoriteKey(row.server,row.share)!==key);else rows.push({server:c.server,share:c.share});savePrefs({favorites:rows});renderSmbNav();renderSmbFiles();});
    dom.on($('#dksmbCommit'),'click',event=>{if(nativeSmbPicker&&(!event.isTrusted||nativePickerBusy||smbBusy||!nativeAccess()))return;return setBusy('#dksmbCommit',async()=>{
      const c=accessConnection(),paths=[...selectedPaths];if(!c||!paths.length||nativePickerBusy||smbBusy)return;const rows=await connectivity.smb.read(c,paths);if(!rows?.length)throw new Error('SMB 未返回文件内容。');
      if(smbMode==='auto'){
        const files=[];let projects=0;
        for(let index=0;index<rows.length;index++){
          const row=rows[index],name=basename(row.name||paths[index]),path=`smb://${c.server}/${c.share}/${[nativeSmbPicker?nativeFolder:'',String(row.name||paths[index]).replace(/^\/+/, '')].filter(Boolean).join('/')}`;
          let project=false;
          if(name.toLowerCase().endsWith('.json'))project=!!(await ctx.capabilities.invoke('core.project-loader','isProjectBase64',{base64:row.base64,name,path}));
          if(project){await ctx.capabilities.invoke('core.project-loader','openBase64',{base64:row.base64,path,name});projects++;}
          else files.push({name,path,base64:row.base64,size:Math.floor(String(row.base64||'').length*3/4)});
        }
        if(files.length)ctx.data.importWorkbench.open({files,source:'smb'});closeSmb();ctx.status.set(projects&&files.length?`SMB：自动打开 ${projects} 个工程，其余 ${files.length} 个文件进入导入工作台。`:projects?`SMB：已打开 ${projects} 个工程。`:`已将 ${files.length} 个 SMB 文件送入导入工作台。`);return;
      }
      const files=rows.map((row,index)=>({name:basename(row.name||paths[index]),path:`smb://${c.server}/${c.share}/${[nativeSmbPicker?nativeFolder:'',String(row.name||paths[index]).replace(/^\/+/, '')].filter(Boolean).join('/')}`,base64:row.base64,size:Math.floor(String(row.base64||'').length*3/4)}));
      ctx.data.importWorkbench.open({files,source:'smb'});closeSmb();ctx.status.set(`已将 ${files.length} 个 SMB 文件送入导入工作台。`);
    }).catch(err=>ctx.status.set(`SMB 读取失败：${err.message}`));});

    function hotUpdateIdle(){if(smbBusy||nativePickerBusy||!smbOverlay.classList.contains('hidden')||$('#dksmbPassword')?.value)return false;if(nativeSmbPicker){const saved=loadNativePrefs().last,d=draft();return saved?sameShare(saved,d):!d.server&&!d.share;}const saved=loadPrefs(),c=connection();return ['server','share','domain','username'].every(id=>String(c[id]||'')===String(saved.guest&&['domain','username'].includes(id)?'':saved[id]||''))&&!!$('#dksmbGuest').checked===!!saved.guest;}
    return Object.freeze({openSmb,hotUpdateIdle,dispose:()=>smbOverlay.remove()});
  }
  window.DKDSPluginModules.define('builtin.connectivity-center','smbPanel',Object.freeze({mount}),{replace:true});
})();
