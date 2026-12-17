'use strict';

// SDK 1.22 visual ownership audit. Plugins own domain layout/content; Core owns
// application chrome paint and the geometry of standard controls/header actions.
const PAINT_PROPS=/^(?:background(?:-.+)?|border(?:-.+)?|border-radius|box-shadow|color|fill|stroke|text-shadow|filter|backdrop-filter|-webkit-backdrop-filter|outline(?:-.+)?|accent-color)$/i;
const CONTROL_GEOMETRY_PROPS=/^(?:height|min-height|max-height|padding(?:-.+)?|border-radius|font(?:-.+)?|line-height|box-shadow|transform)$/i;
const SHARED_COMPONENT_SELECTOR=/(?:\.dkds-(?:surface-header|surface-actions|surface-tabs|toolbar|action-row|action-button|icon-button|field-control|plot-view-head|plot-view-actions|integrated-action-group|portable-controls)|\[data-dkds-component-identity=)/i;
const RAW_CONTROL_SELECTOR=/(?:^|[\s>+~,:])(?:button|input|select|textarea)(?=[\s>+~,:.#[:]|$)/i;
const HEADER_CONTROL_SELECTOR=/(?:header|head|heading|toolbar|actions?|tabs?)[^,{]*\b(?:button|input|select|textarea)\b|\b(?:button|input|select|textarea)\b[^,{]*(?:header|head|heading|toolbar|actions?|tabs?)/i;
const HEADER_GEOMETRY_PROPS=/^(?:height|min-height|max-height|padding(?:-.+)?|border-radius|font(?:-.+)?|line-height|box-shadow|transform)$/i;
const BUTTON_GEOMETRY_PROPS=/^(?:width|min-width|max-width|height|min-height|max-height|padding(?:-.+)?|border-radius|font(?:-.+)?|line-height|box-shadow|transform)$/i;
const FIELD_GEOMETRY_PROPS=CONTROL_GEOMETRY_PROPS;
// Spec §3.5 WARNING: a plugin sizing a raw control's width can use the public Field widthPolicy.
const CONTROL_WIDTH_PROPS=/^(?:width|min-width|max-width|inline-size|min-inline-size|max-inline-size)$/i;
const INTEGRATED_CHROME_SELECTOR=/(?:\.dkds-scientific-nav-tools|\.dkds-integrated-action-group)/i;
const INTEGRATED_CHROME_GEOMETRY_PROPS=/^(?:gap|row-gap|column-gap|padding(?:-.+)?|margin(?:-.+)?|overflow|border-radius|box-shadow|height|min-height|max-height)$/i;
const CORE_ALIAS_CLASSES=Object.freeze({
  header:new Set(['dkds-surface-header','dkds-portable-header','dkds-plot-view-head','dkds-group-plot-head']),
  action:new Set(['dkds-action-button','dkds-icon-button','dkds-choice-button']),
  field:new Set(['dkds-field-control']),
});

function splitSelectorList(text){
  const out=[];let start=0,paren=0,bracket=0,quote='';
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote){if(c==='\\'){i++;continue;}if(c===quote)quote='';continue;}
    if(c==='"'||c==="'"){quote=c;continue;}
    if(c==='(')paren++;else if(c===')')paren=Math.max(0,paren-1);else if(c==='[')bracket++;else if(c===']')bracket=Math.max(0,bracket-1);
    else if(c===','&&paren===0&&bracket===0){out.push(text.slice(start,i));start=i+1;}
  }
  out.push(text.slice(start));return out.map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
}
function matchingBrace(text,open){
  let depth=0,quote='',comment=false;
  for(let i=open;i<text.length;i++){
    const c=text[i],n=text[i+1];
    if(comment){if(c==='*'&&n==='/'){comment=false;i++;}continue;}
    if(!quote&&c==='/'&&n==='*'){comment=true;i++;continue;}
    if(quote){if(c==='\\'){i++;continue;}if(c===quote)quote='';continue;}
    if(c==='"'||c==="'"){quote=c;continue;}
    if(c==='{')depth++;else if(c==='}'&&--depth===0)return i;
  }
  return -1;
}
function declarations(body){
  const out=[];const clean=String(body||'').replace(/\/\*[\s\S]*?\*\//g,'');
  for(const m of clean.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;}]*)/g))out.push({prop:m[1].toLowerCase(),value:m[2].trim()});
  return out;
}
function ruleBlocks(css){
  const clean=String(css||'').replace(/\/\*[\s\S]*?\*\//g,'');const out=[];let cursor=0;
  while(cursor<clean.length){
    const open=clean.indexOf('{',cursor);if(open<0)break;const pre=clean.slice(cursor,open).trim(),close=matchingBrace(clean,open);if(close<0)break;const body=clean.slice(open+1,close);
    if(pre.startsWith('@')){if(!/^@(?:keyframes|-webkit-keyframes)\b/i.test(pre))out.push(...ruleBlocks(body));}
    else if(pre)for(const selector of splitSelectorList(pre))out.push({selector,declarations:declarations(body)});
    cursor=close+1;
  }
  return out;
}

function collectCoreAliases(source){
  const aliases={header:new Set(),action:new Set(),field:new Set()};
  const text=String(source||'');
  const rows=[...text.matchAll(/<(button|input|select|textarea|div|header|section|span|label)\b[^>]*\bclass=["']([^"']+)["'][^>]*>/gi)];
  for(const row of rows){
    const tag=String(row[1]||'').toLowerCase();
    const classes=String(row[2]||'').split(/\s+/).map(v=>v.trim()).filter(Boolean);
    const custom=classes.filter(name=>!name.startsWith('dkds-')&&!['primary','secondary','selected','active','quiet','danger','danger-soft','hidden'].includes(name));
    const kinds=new Set();
    if(classes.some(name=>CORE_ALIAS_CLASSES.header.has(name)))kinds.add('header');
    if(classes.some(name=>CORE_ALIAS_CLASSES.action.has(name)))kinds.add('action');
    if(classes.some(name=>CORE_ALIAS_CLASSES.field.has(name)))kinds.add('field');
    for(const kind of kinds)for(const name of custom)aliases[kind].add(name);
  }
  return aliases;
}
function selectorUsesAlias(selector,set){
  if(!set?.size)return false;
  for(const name of set){
    const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    if(new RegExp(`\\.${escaped}(?![\\w-])`).test(selector))return true;
  }
  return false;
}

function inspectPluginCss(css,{path='plugin.css',aliases=null}={}){
  const issues=[],warnings=[];
  for(const block of ruleBlocks(css)){
    const selector=block.selector;
    for(const row of block.declarations){
      if(PAINT_PROPS.test(row.prop))issues.push({code:'PLUGIN_OWNS_CHROME_PAINT',path,selector,property:row.prop,value:row.value,message:`${path}: ${selector} may not define ${row.prop}; Core/Theme owns application paint.`});
      if(SHARED_COMPONENT_SELECTOR.test(selector)&&CONTROL_GEOMETRY_PROPS.test(row.prop))issues.push({code:'PLUGIN_STYLES_CORE_COMPONENT',path,selector,property:row.prop,value:row.value,message:`${path}: ${selector} may not redefine Core component geometry (${row.prop}).`});
      if(RAW_CONTROL_SELECTOR.test(selector)&&CONTROL_GEOMETRY_PROPS.test(row.prop))issues.push({code:'PLUGIN_OWNS_CONTROL_GEOMETRY',path,selector,property:row.prop,value:row.value,message:`${path}: standard control geometry (${row.prop}) is Core-owned; size the surrounding domain layout instead.`});
      if(HEADER_CONTROL_SELECTOR.test(selector)&&CONTROL_GEOMETRY_PROPS.test(row.prop))issues.push({code:'PLUGIN_OWNS_HEADER_ACTION_GEOMETRY',path,selector,property:row.prop,value:row.value,message:`${path}: header/toolbar action geometry (${row.prop}) is Core-owned.`});
      if(selectorUsesAlias(selector,aliases?.header)&&HEADER_GEOMETRY_PROPS.test(row.prop))issues.push({code:'PLUGIN_ALIASES_CORE_HEADER_GEOMETRY',path,selector,property:row.prop,value:row.value,message:`${path}: ${selector} aliases a Core header and may not redefine ${row.prop}.`});
      if(selectorUsesAlias(selector,aliases?.action)&&BUTTON_GEOMETRY_PROPS.test(row.prop))issues.push({code:'PLUGIN_ALIASES_CORE_ACTION_GEOMETRY',path,selector,property:row.prop,value:row.value,message:`${path}: ${selector} aliases a Core action and may not redefine ${row.prop}.`});
      if(selectorUsesAlias(selector,aliases?.field)&&FIELD_GEOMETRY_PROPS.test(row.prop))issues.push({code:'PLUGIN_ALIASES_CORE_FIELD_GEOMETRY',path,selector,property:row.prop,value:row.value,message:`${path}: ${selector} aliases a Core field and may not redefine ${row.prop}.`});
      if(RAW_CONTROL_SELECTOR.test(selector)&&CONTROL_WIDTH_PROPS.test(row.prop))warnings.push({severity:'WARNING',code:'PLUGIN_SIZES_CONTROL_WIDTH',path,selector,property:row.prop,value:row.value,message:`${path}: ${selector} sizes a control (${row.prop}); the public Field widthPolicy {min,max} can own it. Kept if there is a reason; never auto-rewritten.`});
      if(INTEGRATED_CHROME_SELECTOR.test(selector)&&INTEGRATED_CHROME_GEOMETRY_PROPS.test(row.prop))issues.push({code:'PLUGIN_RESTYLES_INTEGRATED_CHROME',path,selector,property:row.prop,value:row.value,message:`${path}: integrated/scientific floating chrome is one Core-owned silhouette; plugins may not redefine ${row.prop}.`});
    }
  }
  // issues are ERROR (blocking); warnings never change ok.
  for(const row of issues)row.severity='ERROR';
  return {ok:issues.length===0,issues,warnings};
}

// Keep the accepted renderer catalog authoritative. This is an authoring
// description, not a second list of allowed values or an override API.
function unitOwnershipContract(){
  const {version,geometryOwnershipPolicy:policy}=require('./unit-template-catalog.json');
  return {
    catalogVersion:version,policyVersion:policy.version,roles:{...policy.roles},
    MUST:[...policy.immutable],
    SHOULD:['Keep the published variant and density unless reviewed.','Measure allocated content, not viewport; compact before stacking.'],
    MAY:[...policy.boundedTunables]
  };
}

// Run in the realm of a real mounted document, with its *plugin-only* sheets.
// This function is deliberately self-contained for a browser test harness.
// It never writes DOM/CSS, starts observers or disables the static validator.
function inspectMountedUnitStyles({root,sheets,trace}={}){
  const findings=[],coverage={sheets:0,rules:0,matchedRules:0,units:0,writes:0,custom:0,unverified:0};
  const report=(severity,code,detail={})=>findings.push({severity,code,...detail});
  const unverified=(reason,detail={})=>{
    coverage.unverified++;
    report('WARNING','UNIT_AUDIT_INCOMPLETE',{reason,...detail});
  };
  const finish=()=>{
    const complete=coverage.unverified===0;
    report('INFO','MOUNTED_UNIT_COVERAGE',{...coverage});
    return {ok:complete&&!findings.some(f=>f.severity==='ERROR'),complete,coverage,findings};
  };
  const view=root?.ownerDocument?.defaultView;
  if(!root?.isConnected||typeof root.getRootNode!=='function'||!view||!trace?.active||typeof trace.rowsForElement!=='function'||!Array.isArray(sheets)||!sheets.length){
    unverified('A mounted root, active inline trace and plugin style sheets are required.');
    return finish();
  }
  const tree=root.getRootNode(),activeSheets=new Set([...(tree.styleSheets||[]),...(tree.adoptedStyleSheets||[])]);
  const writers=new Map(),axes=new WeakMap();
  // CSSOM expands shorthands (gap, grid-template, padding, etc.) into
  // longhands. Unify logical sizes and edges with their physical axes too.
  function physical(el,slot){
    if(slot.startsWith('--')||!/(inline|block)/.test(slot))return slot;
    if(!axes.has(el)){
      const {writingMode:mode,direction}=view.getComputedStyle(el),vertical=/^(vertical|sideways)/.test(mode);
      const inline=vertical?['top','bottom']:['left','right'];
      if((direction==='rtl')!==(mode==='sideways-lr'))inline.reverse();
      axes.set(el,{inline,block:!vertical?['top','bottom']:mode.endsWith('-rl')?['right','left']:['left','right'],vertical});
    }
    const axis=axes.get(el);
    return slot.replace(/(inline|block)-size$/,(_,a)=>(a==='inline')!==axis.vertical?'width':'height')
      .replace(/(inline|block)-(start|end)$/,(_,a,e)=>axis[a][e==='start'?0:1]).replace(/^inset-(top|bottom|left|right)$/,'$1');
  }
  const identify=el=>({element:el.id||el.getAttribute('class')||el.tagName,unit:el.dataset?.dkdsUnitTemplate,variant:el.dataset?.dkdsUnitVariant});
  for(const el of [root,...root.querySelectorAll('*')]){
    if(el.dataset?.dkdsUnitTemplate)coverage.units++;
    if(el.dataset?.dkdsUnitTemplate==='field-v2'&&(el.dataset.dkdsFieldSize==='content'||el.dataset.dkdsFieldDensity))report('INFO','UNIT_DECLARED_FIELD_TUNING',{...identify(el),size:el.dataset.dkdsFieldSize||'',density:el.dataset.dkdsFieldDensity||'',max:el.dataset.dkdsFieldWidthMax!==undefined});
    if(el.dataset?.dkdsUnitLayoutGeometry==='accepted'||el.dataset?.dkdsUnitLayoutResponsiveGeometry==='accepted'){
      coverage.custom++;
      report('WARNING','UNIT_REVIEW_CUSTOM_GEOMETRY',identify(el));
    }
    const slots=new Map();
    for(const row of trace.rowsForElement(el)){
      if(!/^core\.unit-templates?(?:\.|$)/.test(row.owner))continue;
      slots.set(physical(el,row.slot),row);
      coverage.writes++;
    }
    if(slots.size)writers.set(el,slots);
  }
  if(!coverage.writes)unverified('No Unit writes observed. Start the trace before mounting or exercising the view.');
  const active=media=>!media?.mediaText||view.matchMedia(media.mediaText).matches;
  function visit(rules,sheet,conditional=false){
    for(const rule of rules){
      const kind=rule.constructor.name;
      if(kind==='CSSMediaRule'){if(active(rule.media))visit(rule.cssRules,sheet,conditional);continue;}
      if(kind==='CSSSupportsRule'){if(view.CSS.supports(rule.conditionText))visit(rule.cssRules,sheet,conditional);continue;}
      if(kind==='CSSLayerBlockRule'){visit(rule.cssRules,sheet,conditional);continue;}
      // CSSOM cannot resolve container eligibility directly. A conditional
      // declaration can matter only if its selector and physical slot match.
      if(kind==='CSSContainerRule'){visit(rule.cssRules,sheet,true);continue;}
      if(kind!=='CSSStyleRule'){
        if(!['CSSFontFaceRule','CSSLayerStatementRule'].includes(kind))unverified('Unsupported CSS rule',{sheet,kind});
        continue;
      }
      const selector=rule.selectorText,style=rule.style;
      coverage.rules++;
      if(rule.cssRules?.length||selector.includes(':scope')){unverified('Nested or scoped selector',{sheet,selector});continue;}
      let matched=false;
      for(const [el,slots] of writers){
        if(!el.matches(selector))continue;
        matched=true;
        for(let i=0;i<style.length;i++){
          const property=style.item(i),slot=physical(el,property);
          if(property==='all'){unverified('Universal reset',{sheet,selector});continue;}
          const writer=slots.get(slot);
          if(!writer)continue;
          if(conditional){unverified('Review matching container condition',{sheet,selector,slot});continue;}
          const value=style.getPropertyValue(property),priority=style.getPropertyPriority(property);
          // Equal declarations are review items. Different declarations
          // prove competing ownership, not that the plugin won the cascade.
          const redundant=value===writer.value;
          report(redundant?'WARNING':'ERROR',redundant?'UNIT_REDUNDANT_DECLARATION':'UNIT_CSS_DUAL_WRITER',{
            ...identify(el),sheet,selector,property,slot,value,priority,writer,
            computed:view.getComputedStyle(el).getPropertyValue(slot)
          });
        }
      }
      if(matched)coverage.matchedRules++;
    }
  }
  for(const [index,sheet] of sheets.entries()){
    if(!activeSheets.has(sheet)){unverified('Sheet outside mounted document',{sheet:index});continue;}
    try{
      if(sheet.disabled||!active(sheet.media))continue;
      coverage.sheets++;
      visit(sheet.cssRules,index);
    }catch(error){unverified('Cannot inspect active CSS',{sheet:index,error:String(error.message||error)});}
  }
  if(!coverage.sheets)unverified('No active plugin style sheets in this state.');
  return finish();
}

module.exports=Object.freeze({inspectPluginCss,ruleBlocks,collectCoreAliases,unitOwnershipContract,inspectMountedUnitStyles});
