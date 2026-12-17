'use strict';
const {BASE_METRICS}=require('../composition/unit-template-spec');

// Only the application's own scale is represented here. Browser zoom, OS DPI,
// WebView text size, chart axes and export scale are deliberately not inputs.
const freeze=Object.freeze;
const defaults=freeze({schema:1,uiScale:1,density:'default'});
const presets=freeze([0.8,0.9,1,1.1,1.25,1.5]);
const densities=freeze(['default','compact','spacious']);
const limits=freeze({min:0.8,max:1.5,step:0.01,presets,densities});
const controls=freeze({uiScale:false,density:false,apply:false});
const gaps=BASE_METRICS.plotGroup,table=BASE_METRICS.table;
const densityExamples=freeze({
  // Default is inheritance, not a rewrite of an existing plugin's density.
  default:null,
  compact:freeze({
    plotGroup:freeze({density:'compact',gapPx:gaps.compactGapPx}),
    table:freeze({density:'compact',cellPadBlockPx:table.compactCellPadBlockPx,cellPadInlinePx:table.compactCellPadInlinePx})
  }),
  spacious:freeze({
    plotGroup:freeze({density:'comfortable',gapPx:gaps.comfortableGapPx}),
    // TableSurface accepts "spacious", but has no distinct spacious geometry.
    table:null
  })
});
const blockers=freeze({
  desktop:freeze(['electron-window-coordination','pointer-and-capture-calibration']),
  mobile:freeze(['native-webview-coordination','touch-and-overlay-calibration']),
  web:freeze(['no-app-owned-page-scale']),
  unknown:freeze(['unknown-host'])
});
function requested(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||
    ![null,Object.prototype].includes(Object.getPrototypeOf(input))||
    Reflect.ownKeys(input).length!==3||
    !['schema','uiScale','density'].every(key=>Object.hasOwn(Object.getOwnPropertyDescriptor(input,key)||{},'value')))
    throw new TypeError('INTERFACE_PROFILE_SHAPE');
  const {schema,uiScale,density}=input;
  if(schema!==1)throw new TypeError('INTERFACE_PROFILE_VERSION');
  if(!Number.isFinite(uiScale)||uiScale<limits.min||uiScale>limits.max||
     Math.round(uiScale*100)/100!==uiScale)throw new RangeError('INTERFACE_SCALE_RANGE');
  if(!densities.includes(density))throw new RangeError('INTERFACE_DENSITY');
  return freeze({schema:1,uiScale,density});
}

const dimension=value=>Number.isSafeInteger(value)&&value>0;
function viewport(){
  const win=globalThis.window,width=win?.innerWidth,height=win?.innerHeight,visual=win?.visualViewport;
  const host=Object.hasOwn(blockers,win?.__DKDS_HOST_KIND__)?win.__DKDS_HOST_KIND__:'unknown';
  const known=dimension(width)&&dimension(height);
  const dpr=win?.devicePixelRatio;
  const reason=!known?'unknown-layout-viewport':!visual?'unmeasured-visual-viewport':
    visual.scale!==1||visual.offsetLeft!==0||visual.offsetTop!==0?'shifted-visual-viewport':
    !Number.isFinite(visual.width)||!Number.isFinite(visual.height)||
    Math.abs(width-visual.width)>1||Math.abs(height-visual.height)>1?'clipped-visual-viewport':null;
  return freeze({host,width:known?width:null,height:known?height:null,
    devicePixelRatio:Number.isFinite(dpr)&&dpr>0?dpr:null,reason});
}
function preflight(input=defaults){
  const draft=requested(input),current=viewport();
  const classify=globalThis.window?.DKDSPlatform?.classifyViewport;
  let estimate=null;
  if(!current.reason&&current.host!=='unknown'&&typeof classify==='function'){
    // A counterfactual viewport budget, not a resize. The dimensions are CSS
    // pixels already. Never divide by DPR or fold a pinch gesture into them.
    const percent=Math.round(draft.uiScale*100);
    const applied=Number(globalThis.document?.documentElement?.dataset?.dkdsInterfaceScale)||1;
    const width=Math.floor(current.width*applied*100/percent),height=Math.floor(current.height*applied*100/percent);
    if(width>0&&height>0)estimate=freeze({width,height,...classify(width,height)});
  }
  const live=globalThis.window?.DKDSUI?.host?.interfaceAppearance;
  const enabled=live?.canEdit?freeze({uiScale:live.supportsScale,density:true,apply:true}):controls;
  return freeze({mode:'preflight-only',current,draft,applicationDefaults:defaults,controls:enabled,limits,
    estimate,unitExamples:densityExamples[draft.density],
    scaleBlockers:enabled.uiScale?freeze([]):blockers[current.host],
    densityBlockers:enabled.density?freeze([]):freeze(['no-live-reflow-contract'])});
}

// A measurement of the current full viewport, not permission to capture a
// screen or a conversion of scientific coordinates. No image data is taken.
function captureHealth(frame){
  const current=viewport();
  const unavailable=reason=>freeze({comparable:false,reason});
  if(current.host==='unknown')return unavailable('unknown-host');
  if(current.reason)return unavailable(current.reason);
  if(!frame||frame.kind!=='full-viewport')return unavailable('unverified-frame');
  if(frame.cssWidth!==current.width||frame.cssHeight!==current.height)return unavailable('viewport-mismatch');
  const {pixelWidth,pixelHeight}=frame;
  if(!dimension(pixelWidth)||!dimension(pixelHeight))return unavailable('invalid-bitmap-size');
  const x=pixelWidth/current.width,y=pixelHeight/current.height;
  // Tolerate at most one raster pixel per axis from rounding.
  if(Math.abs(x-y)>1/current.width+1/current.height)return unavailable('nonuniform-frame');
  return freeze({comparable:true,pixelsPerCssX:x,pixelsPerCssY:y});
}

// Diagnostic drafts always stay local. The live controls are owned by
// interfaceAppearance and only exist on a coordinated host.
function begin(){
  let draft=defaults,closed=false;
  const preview=(input=draft)=>{
    if(closed)throw new Error('INTERFACE_PREVIEW_CLOSED');
    const next=preflight(input);draft=next.draft;return next;
  };
  return freeze({preview,reset:()=>preview(defaults),cancel(){
    const next=preview(defaults);closed=true;return next;
  }});
}
module.exports=freeze({preflight,begin,captureHealth});
