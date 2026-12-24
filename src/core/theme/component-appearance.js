(() => {
  'use strict';
  const VERSION='3.1.0';
  const StyleGate=globalThis.DKDSStyleGate;
  if(!StyleGate)throw new Error('DKDSStyleGate is required before Theme Component Appearance.');
  const STYLE_SOURCE='src/core/theme/component-appearance.js';
  const appearanceToken=(el,token,value)=>StyleGate.setToken(el,token,value,{owner:'core.component-appearance',scope:'runtime-component-token',source:STYLE_SOURCE});
  const removeAppearanceToken=(el,token)=>StyleGate.remove(el,token,{owner:'core.component-appearance',kind:StyleGate.KINDS.CONFIG_TOKEN,scope:'runtime-component-token',source:STYLE_SOURCE});
  const ThemeContract=globalThis.DKDSThemeContract;
  const Semantic=globalThis.DKDSSemanticUI;
  if(!ThemeContract||!Semantic)throw new Error('Theme Component Appearance requires Theme Contract and DKDSSemanticUI.');
  const SLOT_KEYS=Object.freeze(ThemeContract.componentAppearanceKeys?.()||[]);
  const VARIANTS=Object.freeze(ThemeContract.componentVariants?.()||[]);
  const COMPONENT_CONTEXTS=Object.freeze(ThemeContract.componentContexts?.()||['standalone','grouped']);
  const MATERIAL_ROLES=Object.freeze(ThemeContract.materialRoles?.()||[]);
  const COMPONENTS=Object.freeze(Object.fromEntries(Semantic.components().map(row=>[row.id,Object.freeze(row)])));
  const DEPTH_FALLBACK=Object.freeze({shadow:'none',shadowHover:'none',shadowActive:'none',shadowSelected:'none',radius:'var(--dkui-radius)'});
  const FALLBACKS=Object.freeze({
    tab:{surface:'transparent',surfaceHover:'surfaceHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'textSoft',textSoft:'muted',textActive:'activeText',textSelected:'selectionText',border:'transparent',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accent',...DEPTH_FALLBACK},
    toolbarAction:{surface:'transparent',surfaceHover:'controlHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'text',textSoft:'textSoft',textActive:'activeText',textSelected:'selectionText',border:'transparent',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accent',...DEPTH_FALLBACK},
    toolbarGroup:{surface:'surfaceSoft',surfaceHover:'surfaceHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'text',textSoft:'textSoft',textActive:'activeText',textSelected:'selectionText',border:'divider',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accent',shadow:'var(--dkui-shadow-1)',shadowHover:'var(--dkui-shadow-1)',shadowActive:'var(--dkui-shadow-1)',shadowSelected:'var(--dkui-shadow-1)',radius:'var(--dkui-radius)'},
    panelHeader:{surface:'role.chrome.surface',surfaceHover:'surfaceHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'role.chrome.text',textSoft:'muted',textActive:'activeText',textSelected:'selectionText',border:'role.chrome.border',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accent',...DEPTH_FALLBACK},
    inspectorHeader:{surface:'role.chrome.surface',surfaceHover:'surfaceHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'role.chrome.text',textSoft:'muted',textActive:'activeText',textSelected:'selectionText',border:'role.chrome.border',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accentAlt',...DEPTH_FALLBACK},
    menuItem:{surface:'transparent',surfaceHover:'controlHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'text',textSoft:'textSoft',textActive:'activeText',textSelected:'selectionText',border:'transparent',borderHover:'transparent',borderActive:'selectionBorder',indicator:'accent',...DEPTH_FALLBACK},
    chip:{surface:'surfaceSoft',surfaceHover:'surfaceHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'textSoft',textSoft:'muted',textActive:'activeText',textSelected:'selectionText',border:'transparent',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accentAlt',...DEPTH_FALLBACK},
    statusBar:{surface:'role.chrome.surface',surfaceHover:'surfaceHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'role.chrome.text',textSoft:'muted',textActive:'activeText',textSelected:'selectionText',border:'role.chrome.border',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accent',...DEPTH_FALLBACK},
    floatingChrome:{surface:'role.floating.surface',surfaceHover:'surfaceHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'role.floating.text',textSoft:'muted',textActive:'activeText',textSelected:'selectionText',border:'role.floating.border',borderHover:'controlBorder',borderActive:'selectionBorder',indicator:'accentAlt',shadow:'var(--dkui-shadow-1)',shadowHover:'var(--dkui-shadow-1)',shadowActive:'var(--dkui-shadow-1)',shadowSelected:'var(--dkui-shadow-1)',radius:'var(--dkui-radius)'},
    treeRow:{surface:'transparent',surfaceHover:'controlHover',surfaceActive:'activeSurface',surfaceSelected:'selectionSurface',text:'text',textSoft:'textSoft',textActive:'activeText',textSelected:'selectionText',border:'transparent',borderHover:'transparent',borderActive:'selectionBorder',indicator:'accent',...DEPTH_FALLBACK},
    field:{surface:'controlBg',surfaceHover:'controlHover',surfaceActive:'controlBg',surfaceSelected:'controlBg',text:'text',textSoft:'muted',textActive:'text',textSelected:'text',border:'controlBorder',borderHover:'controlBorderHover',borderActive:'accent',indicator:'focus',...DEPTH_FALLBACK}
  });
  const kebabCache=new Map();
  const kebab=value=>{const text=String(value||'');if(kebabCache.has(text))return kebabCache.get(text);const css=text.replace(/[A-Z]/g,m=>`-${m.toLowerCase()}`);if(kebabCache.size<256)kebabCache.set(text,css);return css;};
  const cssVar=(component,slot)=>`--dkui-component-${kebab(component)}-${kebab(slot)}`;
  const variantCssVar=(component,variant,slot)=>`--dkui-component-${kebab(component)}-variant-${kebab(variant)}-${kebab(slot)}`;
  const fallbackValue=(component,slot)=>{
    const value=FALLBACKS[component]?.[slot]||'';
    if(!value)return '';
    if(value==='transparent'||value==='none'||value.startsWith('var('))return value;
    if(value.startsWith('role.')){const [,role,key]=value.split('.');return `var(--dkui-role-${role}-${key})`;}
    return `var(--dkui-${kebab(value)})`;
  };
  function stateSlots(state){
    if(state==='selected')return {surface:'surfaceSelected',text:'textSelected',border:'borderActive',shadow:'shadowSelected',radius:'radius'};
    if(state==='active')return {surface:'surfaceActive',text:'textActive',border:'borderActive',shadow:'shadowActive',radius:'radius'};
    if(state==='hover')return {surface:'surfaceHover',text:'text',border:'borderHover',shadow:'shadowHover',radius:'radius'};
    if(state==='disabled')return {surface:'surface',text:'textSoft',border:'border',shadow:'shadow',radius:'radius'};
    return {surface:'surface',text:'text',border:'border',shadow:'shadow',radius:'radius'};
  }
  function contextFor(target){return Semantic.componentContextOf?.(target)||'standalone';}
  function roleFor(target){return Semantic.nearestMaterialRole?.(target)||'';}
  function materialContextFor(target){return Semantic.nearestMaterialContext?.(target)||'';}
  function variantDelta(baseRow={},resolvedRow={},variant=''){
    if(!variant)return {};
    const out={};
    for(const key of SLOT_KEYS){
      const value=resolvedRow?.[key];
      if(value!==undefined&&value!==baseRow?.[key])out[key]=value;
    }
    return out;
  }
  function themeResolved(target,id,variant){
    const profile=globalThis.DKDSTheme?.preview?.()||{},context=contextFor(target),role=roleFor(target),materialContext=materialContextFor(target),appearance=profile.appearance||{};
    const baseRow=ThemeContract.resolveComponentAppearance?.(appearance,id,{context,role,variant:'',materialContext})||{};
    const row=ThemeContract.resolveComponentAppearance?.(appearance,id,{context,role,variant,materialContext})||baseRow;
    const variantRow=variantDelta(baseRow,row,variant);
    return {profile,baseRow,row,variantRow,context,role,materialContext};
  }
  // Only reconcile tokens owned by this runtime. A freshly cloned node may
  // already contain old inline component tokens, so inspect those once; never
  // enumerate all possible component×variant×slot names per assignment.
  const appliedTokens=new WeakMap(),ownedTokenNames=new Set();
  for(const component of Object.keys(COMPONENTS))for(const slot of SLOT_KEYS){
    ownedTokenNames.add(cssVar(component,slot));
    for(const variant of VARIANTS)ownedTokenNames.add(variantCssVar(component,variant,slot));
  }
  for(const component of ['tab','toolbarAction'])for(const state of ['idle','hover','active','selected'])ownedTokenNames.add(`--dkui-component-${kebab(component)}-contrast-${state}`);
  function reconcileElementVars(target,desired){
    if(!target?.style)return;
    const tracked=appliedTokens.get(target);
    const previous=tracked||new Set(Array.from({length:target.style.length},(_,i)=>target.style.item(i)).filter(token=>ownedTokenNames.has(token)));
    for(const token of previous)if(!desired.has(token)&&target.style.getPropertyValue(token)!=='')removeAppearanceToken(target,token);
    for(const [token,value] of desired){
      if(!tracked||!tracked.has(token)||target.style.getPropertyValue(token).trim()!==value.trim())appearanceToken(target,token,value);
    }
    appliedTokens.set(target,new Set(desired.keys()));
  }
  const setData=(target,key,value)=>{const next=String(value??'');if(String(target?.dataset?.[key]??'')===next)return false;target.dataset[key]=next;return true;};
  const clearData=(target,key)=>{if(!target?.dataset||target.dataset[key]===undefined)return false;delete target.dataset[key];return true;};
  // Only literal colors admitted by Theme Contract are considered. No CSS
  // probe, DOM paint reads, eval or dynamic property lookup is involved.
  function contrastRgba(value){
    const s=String(value??'').trim().toLowerCase();if(!s)return null;
    if(s==='transparent')return [0,0,0,0];
    const clamp=(n,max)=>Math.max(0,Math.min(max,n));
    const hex=s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
    if(hex){const h=hex[1].length<5?[...hex[1]].map(c=>c+c).join(''):hex[1];return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)).concat(h.length===8?parseInt(h.slice(6),16)/255:1);}
    const m=s.match(/^(rgba?|hsla?)\(([^()]*)\)$/);if(!m)return null;
    const parts=m[2].split(',').map(v=>v.trim());if(parts.length<3||parts.length>4||parts.some(v=>!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)%?$/.test(v)))return null;
    const number=(v,max)=>clamp(parseFloat(v)*(v.endsWith('%')?max/100:1),max);
    const alpha=parts.length===4?number(parts[3],1):1;
    if(m[1].startsWith('rgb'))return parts.slice(0,3).map(v=>number(v,255)).concat(alpha);
    if(!parts[1].endsWith('%')||!parts[2].endsWith('%'))return null;
    const h=((parseFloat(parts[0])%360)+360)%360/60,c=(1-Math.abs(2*number(parts[2],1)-1))*number(parts[1],1),x=c*(1-Math.abs(h%2-1)),n=number(parts[2],1)-c/2;
    const rgb=h<1?[c,x,0]:h<2?[x,c,0]:h<3?[0,c,x]:h<4?[0,x,c]:h<5?[x,0,c]:[c,0,x];return rgb.map(v=>(v+n)*255).concat(alpha);
  }
  const contrastOver=(fg,bg)=>fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3])).concat(1);
  const contrastLum=c=>c.slice(0,3).map(v=>{const n=v/255;return n<=.04045?n/12.92:Math.pow((n+.055)/1.055,2.4);}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  const contrastRatio=(a,b)=>{const x=contrastLum(a),y=contrastLum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
  const contrastCache=new Map();
  function chooseDarkForeground(authored,fill,backdrops){
    const fg=contrastRgba(authored),bg=contrastRgba(fill);if(!fg||!bg)return '';
    const actual=backdrops.map(parent=>contrastOver(bg,parent));
    if(!actual.length)return '';
    const cacheKey=JSON.stringify([authored,fill,backdrops]);if(contrastCache.has(cacheKey))return contrastCache.get(cacheKey);
    const worst=c=>Math.min(...actual.map(surface=>contrastRatio(contrastOver(c,surface),surface)));
    const white=contrastRgba('#fff'),black=contrastRgba('#000');
    const chosen=worst(fg)>=4.5?String(authored):worst(white)>=worst(black)?'#fff':'#000';
    if(contrastCache.size>=256)contrastCache.clear();contrastCache.set(cacheKey,chosen);return chosen;
  }
  function contrastVariant(profile,id,role,context,variant){
    const component=profile.appearance?.components?.[id]||{},roles=component.roles?.[role]||{},contexts=component.contexts?.[context]||{},roleContext=roles.contexts?.[context]||{};
    return {...component.variants?.[variant],...roles.variants?.[variant],...contexts.variants?.[variant],...roleContext.variants?.[variant]};
  }
  function appendDarkContrast(target,id,variant,resolved,desired){
    // Preserve the historical white fallback for profiles that never author
    // component foreground slots. CSS only consumes these tokens on its
    // already-scoped dark filled/active/selected controls.
    if(!['toolbarAction','tab'].includes(id)||resolved.profile?.mode!=='dark')return;
    const forced=id==='toolbarAction'?'.primary,.strong,.active,.selected,[aria-pressed="true"],[aria-selected="true"],[data-dkds-component-variant="primary"],[data-dkds-component-variant="active"],[data-dkds-component-variant="selected"]':'.active,.selected,[aria-pressed="true"],[aria-selected="true"]';
    if(!target.matches?.(forced))return;
    const profile=resolved.profile,t=profile.tokens||{},r=resolved.baseRow||{},v=contrastVariant(profile,id,resolved.role,resolved.context,variant);
    const roleSlot={chrome:'surfaceElevated',sidebar:'surfaceSidebar',surface:'surface',elevated:'surfaceElevated',popover:'surfaceElevated',control:'controlBg',floating:'surfaceElevated'}[resolved.role]||'surface';
    const canvas=contrastRgba(t.canvas),bases=canvas?[contrastOver(canvas,[17,24,39,1])]:[[17,24,39,1],[48,59,73,1]],roleColor=contrastRgba(profile.appearance?.roles?.[resolved.role]?.surface||t[roleSlot]||t.surface);
    let parents=roleColor?bases.map(bg=>contrastOver(roleColor,bg)):bases;
    if(roleColor&&['thin-glass','soft-glass','liquid-glass'].includes(profile.recipes?.[resolved.role])){
      // The role may be translucent over its canvas. Evaluate both the nominal
      // role color and its bounded material-fill composition, not a guessed
      // single opaque backdrop. The Core readability floors remain authoritative.
      const material=ThemeContract.resolveMaterialContext(profile.material||{},resolved.role,resolved.materialContext),raw=String(material.materialTintOpacity??'1'),fraction=Number.parseFloat(raw)/(raw.endsWith('%')?100:1),floor={chrome:.58,sidebar:.62,surface:1,elevated:.72,popover:.78,control:1,floating:.58}[resolved.role]||0;
      if(Number.isFinite(fraction)){const translucent=[...roleColor.slice(0,3),roleColor[3]*Math.max(floor,Math.min(1,Math.max(0,fraction)))];parents=parents.concat(bases.map(bg=>contrastOver(translucent,bg)));}
    }
    const p=target.parentElement,segmented=id==='toolbarAction'&&(p?.classList?.contains?.('dkds-segmented-command-group')||p?.classList?.contains?.('menu-anchor')&&p.parentElement?.classList?.contains?.('dkds-segmented-command-group'));
    // Group-owned command strips use group paint, not the child's variant fill.
    const group=segmented?ThemeContract.resolveComponentAppearance(profile.appearance||{},'toolbarGroup',{role:resolved.role,context:resolved.context}):null;
    if(group){const groupFill=contrastRgba(group.surface||t.surfaceSoft);if(groupFill)parents=parents.map(bg=>contrastOver(groupFill,bg));}
    const mode=variant==='active'||variant==='selected'?variant:'idle',primary=variant==='primary';
    const baseText=state=>state==='idle'?r.text:state==='active'?r.textActive:r.textSelected;
    const baseSurface=state=>state==='idle'?r.surface:state==='hover'?r.surfaceHover:state==='active'?r.surfaceActive:r.surfaceSelected;
    const fallback=state=>state==='active'?t.activeSurface:state==='selected'?t.selectionSurface:state==='hover'?(id==='tab'?t.surfaceHover:t.controlHover):'transparent';
    for(const state of ['idle','hover','active','selected']){
      const textState=state==='hover'?mode:state,styleState=state==='idle'?mode:state;
      const cap=x=>x[0].toUpperCase()+x.slice(1);
      const textSlot=textState==='idle'?'text':'text'+cap(textState),surfaceSlot=state==='idle'?'surface':'surface'+cap(state);
      let authored,fill;
      if(group){
        const groupText=state==='active'||state==='selected'?'text'+cap(state):'text';
        authored=group[groupText]||baseText(state==='active'||state==='selected'?state:'idle');
        fill=state==='idle'?'transparent':group[surfaceSlot]||baseSurface(state)||fallback(state);
      }else if(primary){
        // The real primary selector defaults to white, not the unrelated base text.
        authored=(state==='active'||state==='selected'?v[textSlot]:null)||v.text;
        fill=(state!=='idle'?v[surfaceSlot]:null)||v.surface||(state==='hover'?t.accentHover:t.accent);
      }else{
        authored=(state==='active'||state==='selected'?v[textSlot]:null)||v.text||baseText(textState);
        fill=(state!=='idle'?v[surfaceSlot]:null)||v.surface||baseSurface(styleState)||fallback(styleState);
      }
      const chosen=chooseDarkForeground(authored,fill,parents);
      if(chosen)desired.set(`--dkui-component-${kebab(id)}-contrast-${state}`,chosen);
    }
  }
  const chromeDepthKeys=['dkdsComponentDepth','dkdsComponentRadius','dkdsComponentStatePaint','dkdsComponentDepthStates'];
  function clearChromeMarkers(target){for(const key of chromeDepthKeys)clearData(target,key);}
  function chromeAppearanceMarkers(target,row={}){
    const has=key=>Object.prototype.hasOwnProperty.call(row,key);
    const paint=[],depth=[];
    for(const [state,keys,shadow] of [['hover',['surfaceHover','borderHover'],'shadowHover'],['active',['surfaceActive','textActive','borderActive'],'shadowActive'],['selected',['surfaceSelected','textSelected','borderActive'],'shadowSelected']]){
      if(keys.some(has))paint.push(state);
      if(has(shadow))depth.push(state);
    }
    if(has('shadow'))setData(target,'dkdsComponentDepth','true');else clearData(target,'dkdsComponentDepth');
    if(has('radius'))setData(target,'dkdsComponentRadius','true');else clearData(target,'dkdsComponentRadius');
    if(paint.length)setData(target,'dkdsComponentStatePaint',paint.join(' '));else clearData(target,'dkdsComponentStatePaint');
    if(depth.length)setData(target,'dkdsComponentDepthStates',depth.join(' '));else clearData(target,'dkdsComponentDepthStates');
  }
  function applyElement(target){
    const match=Semantic.resolveComponent(target);if(!match||match.target!==target){if(appliedTokens.has(target))reconcileElementVars(target,new Map());clearData(target,'dkdsTreeRowAppearance');clearChromeMarkers(target);return false;}
    const id=match.id,variant=Semantic.variantOf(target,id),resolved=themeResolved(target,id,variant),desired=new Map();
    // Gallery resolves each preview mode locally, not the currently active profile.
    if(['treeRow','statusBar','floatingChrome'].includes(id)&&target.closest?.('[data-gallery-mode]')){reconcileElementVars(target,new Map());return true;}
    for(const slot of SLOT_KEYS){const value=resolved.baseRow?.[slot];if(value!==undefined&&value!=='')desired.set(cssVar(id,slot),String(value));}
    if(id==='treeRow'){
      // Only explicit TreeRow declarations opt in. Do not turn Core defaults or
      // unrelated MenuItem declarations into a new paint owner for old themes.
      for(const state of ThemeContract.componentVariantMap?.().treeRow||[]){
        const delta=themeResolved(target,id,state).variantRow;
        for(const slot of SLOT_KEYS){const value=delta?.[slot];if(value!==undefined&&value!=='')desired.set(variantCssVar(id,state,slot),String(value));}
      }
      if(desired.size)setData(target,'dkdsTreeRowAppearance','true');else clearData(target,'dkdsTreeRowAppearance');
    }else{
      clearData(target,'dkdsTreeRowAppearance');
      if(variant)for(const slot of SLOT_KEYS){const value=resolved.variantRow?.[slot];if(value!==undefined&&value!=='')desired.set(variantCssVar(id,variant,slot),String(value));}
    }
    if(id==='statusBar'||id==='floatingChrome')chromeAppearanceMarkers(target,resolved.row);else clearChromeMarkers(target);
    appendDarkContrast(target,id,variant,resolved,desired);
    reconcileElementVars(target,desired);
    setData(target,'dkdsComponentContext',resolved.context||'standalone');setData(target,'dkdsComponentContextOwner','core-runtime');
    if(resolved.role)setData(target,'dkdsComponentMaterialRole',resolved.role);else clearData(target,'dkdsComponentMaterialRole');
    if(resolved.materialContext)setData(target,'dkdsComponentMaterialContext',resolved.materialContext);else clearData(target,'dkdsComponentMaterialContext');
    return true;
  }
  function consumption(){
    const components={};
    for(const [id,row] of Object.entries(COMPONENTS)){
      const slots={};for(const key of SLOT_KEYS)slots[key]=Object.freeze({path:`appearance.components.${id}.${key}`,fallback:FALLBACKS[id]?.[key]||''});
      const variants={};for(const variant of ThemeContract.componentVariantMap?.()?.[id]||[])variants[variant]=Object.freeze(Object.fromEntries(SLOT_KEYS.map(key=>[key,Object.freeze({path:`appearance.components.${id}.variants.${variant}.${key}`,fallback:`appearance.components.${id}.${key}`})])));
      components[id]=Object.freeze({label:row.label,selector:row.selector,expectedRole:row.expectedRole||'',slots:Object.freeze(slots),variants:Object.freeze(variants),contexts:COMPONENT_CONTEXTS,materialRoles:MATERIAL_ROLES});
    }
    return Object.freeze({version:VERSION,contractVersion:globalThis.DKDSTheme?.contractVersion||ThemeContract.version,components:Object.freeze(components),componentContexts:COMPONENT_CONTEXTS,materialRoles:MATERIAL_ROLES,semantic:Object.freeze({primary:'accent',secondary:'accentAlt',info:'info',success:'success',warning:'warning',danger:'danger'}),scientific:Object.freeze({mode:'fallback-only',precedence:Object.freeze(['user-explicit','plugin-domain-explicit','project-saved','theme-fallback','core-default'])})});
  }
  function inspect(el){
    const match=Semantic.resolveComponent(el);if(!match)return Object.freeze({component:'',componentIdentity:'',state:'',variant:'',managed:false,status:'UNMANAGED_COMPONENT_APPEARANCE'});
    const {id,target,definition}=match,state=Semantic.stateOf(target),variant=Semantic.variantOf(target,id),slots=stateSlots(state),style=getComputedStyle(target),composed=themeResolved(target,id,variant);
    const assigned=String(target.dataset.dkdsComponentIdentity||''),selectorMatch=Semantic.components().find(row=>{try{return target.matches(row.selector);}catch{return false;}})?.id||id;
    const identityStatus=assigned&&assigned!==selectorMatch?'WRONG_COMPONENT_IDENTITY':'MANAGED',resolved={};
    for(const [kind,slot] of Object.entries(slots)){
      const variantVar=variant?variantCssVar(id,variant,slot):'',baseVar=cssVar(id,slot),variantValue=variantVar?style.getPropertyValue(variantVar).trim():'',baseValue=style.getPropertyValue(baseVar).trim(),value=variantValue||baseValue||fallbackValue(id,slot);
      resolved[kind]=Object.freeze({slot,path:`appearance.components.${id} · role:${composed.role||'-'} · context:${composed.context||'standalone'}${variant?` · variant:${variant}`:''}`,cssVar:variantValue?variantVar:baseVar,value,source:Object.prototype.hasOwnProperty.call(composed.row||{},slot)?'theme-composed':'core-fallback',fallback:FALLBACKS[id]?.[slot]||''});
    }
    const indicatorVar=variant&&style.getPropertyValue(variantCssVar(id,variant,'indicator')).trim()?variantCssVar(id,variant,'indicator'):cssVar(id,'indicator');
    return Object.freeze({component:id,componentIdentity:id,label:definition.label,element:target,state,variant,componentContext:composed.context,materialRole:composed.role,materialContext:composed.materialContext,expectedRole:definition.expectedRole||'',managed:identityStatus==='MANAGED',status:identityStatus,resolved:Object.freeze(resolved),indicator:Object.freeze({slot:'indicator',path:`appearance.components.${id}.indicator`,cssVar:indicatorVar,value:style.getPropertyValue(indicatorVar).trim()||fallbackValue(id,'indicator'),source:Object.prototype.hasOwnProperty.call(composed.row||{},'indicator')?'theme-composed':'core-fallback',fallback:FALLBACKS[id]?.indicator||''})});
  }
  const PERF={assignCalls:0,flushes:0,scheduleCalls:0,mutationRecords:0,ignoredNonHtml:0};
  function applyAssigned(root=document){
    PERF.assignCalls++;
    const scope=root?.querySelectorAll?root:document,nodes=[];if(root?.matches?.('[data-dkds-component-identity]'))nodes.push(root);for(const el of scope.querySelectorAll?.('[data-dkds-component-identity]')||[])nodes.push(el);let applied=0;for(const el of new Set(nodes))if(applyElement(el))applied++;return Object.freeze({assigned:applied});
  }
  function assign(root=document,{syncSemantic=true}={}){if(syncSemantic)Semantic.assign(root);return applyAssigned(root);}
  function authoredUsage(){
    const authored=globalThis.DKDSTheme?.preview?.()?.appearance?.components||{},rows=[];
    const walk=(component,node,path,meta={})=>{for(const [slot,value] of Object.entries(node||{})){if(slot==='variants'||slot==='contexts'||slot==='roles')continue;rows.push(Object.freeze({component,...meta,slot,path:`${path}.${slot}`,status:SLOT_KEYS.includes(slot)?'CONSUMED':'AUTHORED_BUT_UNUSED'}));}for(const [variant,row] of Object.entries(node?.variants||{}))walk(component,row,`${path}.variants.${variant}`,{...meta,variant});for(const [context,row] of Object.entries(node?.contexts||{}))walk(component,row,`${path}.contexts.${context}`,{...meta,context});for(const [role,row] of Object.entries(node?.roles||{}))walk(component,row,`${path}.roles.${role}`,{...meta,role});};
    for(const [component,row] of Object.entries(authored))walk(component,row,`appearance.components.${component}`);return Object.freeze(rows);
  }
  function scan(){
    assign(document);const rows=[];
    for(const [id,row] of Object.entries(COMPONENTS)){const nodes=[...(document.querySelectorAll?.(`[data-dkds-component-identity="${id}"]`)||[])],wrong=[];for(const el of nodes){const inspection=inspect(el);if(inspection.status!=='MANAGED')wrong.push(inspection.status);}rows.push(Object.freeze({component:id,label:row.label,count:nodes.length,expectedRole:row.expectedRole||'',status:!nodes.length?'NOT_PRESENT':wrong.length?'WRONG_COMPONENT_IDENTITY':'MANAGED',issues:Object.freeze(wrong)}));}
    const authored=authoredUsage(),authoredUnused=authored.filter(row=>row.status==='AUTHORED_BUT_UNUSED').length,present=rows.filter(row=>row.status!=='NOT_PRESENT'),managed=present.filter(row=>row.status==='MANAGED').length,identityErrors=present.filter(row=>row.status==='WRONG_COMPONENT_IDENTITY').length;
    return Object.freeze({version:VERSION,rows:Object.freeze(rows),authored,summary:Object.freeze({components:rows.length,present:present.length,managed,identityErrors,authoredUnused,ok:identityErrors===0&&authoredUnused===0})});
  }
  let observerCleanup=null,appearanceFrame=false;const pendingAppearanceRoots=new Set();
  const FrameScheduler=globalThis.DKDSFrameScheduler;
  if(!FrameScheduler?.schedule)throw new Error('Component Appearance requires DKDSFrameScheduler.');
  const htmlElement=el=>typeof HTMLElement==='undefined'||el instanceof HTMLElement;
  function scheduleAppearance(root){
    PERF.scheduleCalls++;
    if(!root?.querySelectorAll||!htmlElement(root)){if(root?.nodeType===1)PERF.ignoredNonHtml++;return;}
    let candidate=root,covered=false;
    for(const existing of [...pendingAppearanceRoots]){
      if(existing===candidate||existing?.contains?.(candidate)){covered=true;break;}
      if(candidate?.contains?.(existing)){pendingAppearanceRoots.delete(existing);continue;}
      if(existing?.parentElement&&existing.parentElement===candidate?.parentElement){pendingAppearanceRoots.delete(existing);candidate=candidate.parentElement;}
    }
    if(!covered)pendingAppearanceRoots.add(candidate);
    if(appearanceFrame)return;appearanceFrame=true;FrameScheduler.schedule('theme.appearance.assign',()=>{appearanceFrame=false;PERF.flushes++;const roots=[...pendingAppearanceRoots];pendingAppearanceRoots.clear();for(const item of roots)applyAssigned(item);},{priority:FrameScheduler.PRIORITY.APPEARANCE});
  }
  function start(){
    const semanticState=Semantic.performance?.();if(!semanticState||semanticState.documentAssignments===0)Semantic.assign(document);applyAssigned(document);
    if(observerCleanup)return;
    const hub=window.DKDSDOMMutationHub;
    if(!hub?.subscribe)return;
    const subtreeAttributes=new Set(['data-dkds-material-role','data-dkds-material-context']);
    const inheritedContextClasses=new Set(['dkds-integrated-action-group','panel-header-actions','trend-header-actions','dkds-plot-view-actions','dkds-chart-actions','statusbar-command-cluster','toolbar-group','primary-activity-cluster','system-core-tools-group','dkds-mode-group','dkds-scientific-nav-tools','import-workbench','dkds-dialog','dkds-dialog-shell','dkds-settings-dialog','dkds-theme-settings-dialog','project-save-choice-card','command-menu','dkds-context-menu','dkds-tooltip','dkds-core-tooltip','dkds-d3-chart-tooltip','hover-tip','activity-more-menu','context-overflow-menu','range-action-menu','dkds-theme-panel','floating-panel','dkds-portable-view','dkds-memory-panel','lan-web-panel','update-panel','plugin-manager-card','plugin-manager-toolbar-card']);
    const contextClassSignature=value=>String(value||'').split(/\s+/).filter(Boolean).filter(cls=>inheritedContextClasses.has(cls)||cls.startsWith('dkds-material-role-')).sort().join(' ');
    observerCleanup=hub.subscribe('core.component-appearance',records=>{PERF.mutationRecords+=records.length;for(const record of records){if(record.type==='attributes'){if(!htmlElement(record.target)){PERF.ignoredNonHtml++;continue;}if(record.target?.closest?.('[data-dkds-theme-probe]'))continue;if(record.attributeName==='class'){const next=record.target?.getAttribute?.('class')||'';if(contextClassSignature(record.oldValue)!==contextClassSignature(next))scheduleAppearance(record.target);else applyElement(record.target);continue;}if(subtreeAttributes.has(record.attributeName))scheduleAppearance(record.target);else applyElement(record.target);continue;}for(const node of record.addedNodes||[])if(node?.nodeType===1&&!node?.closest?.('[data-dkds-theme-probe]'))scheduleAppearance(node);}},{subtree:true,childList:true,attributes:true,attributeFilter:['class','aria-selected','aria-pressed','aria-checked','data-state','data-selected','data-dkds-component-variant','data-dkds-material-role','data-dkds-material-context'],attributeOldValue:true});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
  const performanceSnapshot=()=>Object.freeze({...PERF,pendingRoots:pendingAppearanceRoots.size,framePending:!!appearanceFrame});
  window.DKDSThemeComponentAppearance=Object.freeze({version:VERSION,contrastPolicy:Object.freeze({chooseDarkForeground,contrastRgba}),performance:performanceSnapshot,components:()=>Object.fromEntries(Object.entries(COMPONENTS).map(([k,v])=>[k,{...v}])),componentOf:Semantic.resolveComponent,stateOf:Semantic.stateOf,variantOf:Semantic.variantOf,contextOf:Semantic.componentContextOf,materialRoleOf:Semantic.nearestMaterialRole,materialContextOf:Semantic.nearestMaterialContext,inspect,assign,scan,consumption,authoredUsage,cssVar,variantCssVar});
})();
