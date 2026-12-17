(() => {
  if (window.DKDSScientificDisplay) return;
  const VERSION='1.0.0';
  const analysisCache=new WeakMap();
  const finite=value=>value!==null&&value!==undefined&&!(typeof value==='string'&&!value.trim())&&Number.isFinite(Number(value));
  const numeric=value=>finite(value)?Number(value):NaN;
  const stableSeriesId=trace=>{const value=trace?.seriesId??trace?.meta?.seriesId??trace?.columnId??trace?.meta?.columnId;return value===null||value===undefined||String(value).trim()===''?'':String(value);};
  const seriesKey=(trace,index=0)=>String(stableSeriesId(trace)||(trace?.uid??trace?.meta?.id??trace?.id??`${trace?.name||'series'}#${index}`));
  const sourceRowId=(trace,index)=>{const i=Math.max(0,Math.trunc(Number(index)||0));for(const rows of [trace?.rowIds,trace?.meta?.rowIds])if(Array.isArray(rows)&&rows[i]!==undefined&&rows[i]!==null&&String(rows[i]).trim()!=='')return String(rows[i]);for(const resolver of [trace?.rowIdAt,trace?.meta?.rowIdAt])if(typeof resolver==='function'){try{const value=resolver(i,trace);if(value!==undefined&&value!==null&&String(value).trim()!=='')return String(value);}catch{}}const custom=Array.isArray(trace?.customdata)?trace.customdata[i]:null;for(const value of [custom?.rowId,custom?.sourceRowId])if(value!==undefined&&value!==null&&String(value).trim()!=='')return String(value);const artifactId=trace?.artifactId??trace?.meta?.artifactId;if(artifactId!==undefined&&artifactId!==null&&String(artifactId).trim()!=='')return `row:${i}`;return '';};
  const displayBudget=(pixelWidth,trace={})=>{
    const explicit=Number(trace?.meta?.displayPointBudget??trace?.displayPointBudget);
    if(Number.isFinite(explicit)&&explicit>=64)return Math.max(64,Math.min(16384,Math.trunc(explicit)));
    const width=Math.max(120,Number(pixelWidth)||640);
    return Math.max(384,Math.min(8192,Math.ceil(width*3)));
  };
  function explicitSegmentSource(trace){
    for(const value of [trace?.scanSegment,trace?.segment,trace?.meta?.scanSegment,trace?.meta?.segmentIds,trace?.meta?.scanSegments])if(Array.isArray(value))return value;
    return null;
  }
  function analyzeTrace(trace={}){
    const segmentSource=explicitSegmentSource(trace),cached=trace&&typeof trace==='object'?analysisCache.get(trace):null;if(cached&&cached.x===trace.x&&cached.y===trace.y&&cached.segmentSource===segmentSource)return cached.result;
    const xs=Array.isArray(trace?.x)?trace.x:[],ys=Array.isArray(trace?.y)?trace.y:[],n=Math.min(xs.length,ys.length),segments=[];let runStart=-1,previous=-1,previousX=NaN,direction=0,segmentToken='',gapBefore=false,xMin=Infinity,xMax=-Infinity,yMin=Infinity,yMax=-Infinity,xPositiveMin=Infinity,xPositiveMax=-Infinity,yPositiveMin=Infinity,yPositiveMax=-Infinity;
    const close=end=>{if(runStart<0||end<runStart)return;const firstX=numeric(xs[runStart]),lastX=numeric(xs[end]);segments.push({start:runStart,end,direction:direction||Math.sign(lastX-firstX)||0,gapBefore});runStart=-1;previous=-1;previousX=NaN;direction=0;segmentToken='';gapBefore=false;};
    for(let i=0;i<n;i++){
      const x=numeric(xs[i]),validX=Number.isFinite(x),validY=finite(ys[i]);
      if(validX){xMin=Math.min(xMin,x);xMax=Math.max(xMax,x);const ax=Math.abs(x);if(ax>0){xPositiveMin=Math.min(xPositiveMin,ax);xPositiveMax=Math.max(xPositiveMax,ax);}}
      if(validY){const y=Number(ys[i]);yMin=Math.min(yMin,y);yMax=Math.max(yMax,y);const ay=Math.abs(y);if(ay>0){yPositiveMin=Math.min(yPositiveMin,ay);yPositiveMax=Math.max(yPositiveMax,ay);}}
      if(!validX||!validY){if(runStart>=0)close(previous);gapBefore=true;continue;}
      const token=segmentSource?String(segmentSource[i]??''):'';
      if(runStart<0){runStart=i;previous=i;previousX=x;segmentToken=token;continue;}
      if(segmentSource&&token!==segmentToken){close(previous);runStart=i;previous=i;previousX=x;segmentToken=token;continue;}
      const step=Math.sign(x-previousX);
      if(step&&direction&&step!==direction){const turn=previous;close(turn);runStart=turn;previous=i;previousX=x;direction=step;segmentToken=token;continue;}
      if(step&&!direction)direction=step;
      previous=i;previousX=x;
    }
    if(runStart>=0)close(previous);
    if(!segmentSource&&segments.length>Math.max(32,Math.ceil(Math.sqrt(Math.max(1,n))/8))){segments.length=0;let start=-1,gap=false;for(let i=0;i<n;i++){const valid=finite(xs[i])&&finite(ys[i]);if(valid&&start<0)start=i;if(!valid&&start>=0){segments.push({start,end:i-1,direction:0,gapBefore:gap,nonMonotonic:true});start=-1;gap=true;}}if(start>=0)segments.push({start,end:n-1,direction:0,gapBefore:gap,nonMonotonic:true});}
    const result=Object.freeze({n,segments:Object.freeze(segments.map(row=>Object.freeze(row))),xExtent:Object.freeze(Number.isFinite(xMin)?[xMin,xMax]:[]),yExtent:Object.freeze(Number.isFinite(yMin)?[yMin,yMax]:[]),xPositiveExtent:Object.freeze(Number.isFinite(xPositiveMin)?[xPositiveMin,xPositiveMax]:[]),yPositiveExtent:Object.freeze(Number.isFinite(yPositiveMin)?[yPositiveMin,yPositiveMax]:[])});
    if(trace&&typeof trace==='object')analysisCache.set(trace,{x:trace.x,y:trace.y,segmentSource,result});return result;
  }
  function lowerBoundAscending(xs,start,end,value){let lo=start,hi=end+1;while(lo<hi){const mid=(lo+hi)>>1;if(Number(xs[mid])<value)lo=mid+1;else hi=mid;}return lo;}
  function upperBoundAscending(xs,start,end,value){let lo=start,hi=end+1;while(lo<hi){const mid=(lo+hi)>>1;if(Number(xs[mid])<=value)lo=mid+1;else hi=mid;}return lo-1;}
  function lowerBoundDescending(xs,start,end,value){let lo=start,hi=end+1;while(lo<hi){const mid=(lo+hi)>>1;if(Number(xs[mid])>value)lo=mid+1;else hi=mid;}return lo;}
  function upperBoundDescending(xs,start,end,value){let lo=start,hi=end+1;while(lo<hi){const mid=(lo+hi)>>1;if(Number(xs[mid])>=value)lo=mid+1;else hi=mid;}return lo-1;}
  function viewportSlice(xs,segment,range){
    if(segment?.nonMonotonic)return [segment.start,segment.end];
    if(!Array.isArray(range)||range.length<2||!range.every(finite))return [segment.start,segment.end];
    const lo=Math.min(Number(range[0]),Number(range[1])),hi=Math.max(Number(range[0]),Number(range[1]));
    if(segment.direction<0){let a=lowerBoundDescending(xs,segment.start,segment.end,hi),b=upperBoundDescending(xs,segment.start,segment.end,lo);if(a>segment.end||b<segment.start||a>b)return null;a=Math.max(segment.start,a-1);b=Math.min(segment.end,b+1);return[a,b];}
    if(segment.direction>0){let a=lowerBoundAscending(xs,segment.start,segment.end,lo),b=upperBoundAscending(xs,segment.start,segment.end,hi);if(a>segment.end||b<segment.start||a>b)return null;a=Math.max(segment.start,a-1);b=Math.min(segment.end,b+1);return[a,b];}
    const x=Number(xs[segment.start]);return x>=lo&&x<=hi?[segment.start,segment.end]:null;
  }
  function sampledIndices(ys,start,end,budget){
    const count=end-start+1;if(count<=Math.max(4,budget))return Array.from({length:count},(_,i)=>start+i);
    const maxPoints=Math.max(4,Math.trunc(budget)),bucketCount=Math.max(1,Math.floor((maxPoints-2)/2)),span=Math.max(1,end-start-1),out=[start];
    for(let bucket=0;bucket<bucketCount;bucket++){
      const a=Math.max(start+1,Math.floor(start+1+(span*bucket)/bucketCount)),b=Math.min(end-1,Math.ceil(start+1+(span*(bucket+1))/bucketCount)-1);if(b<a)continue;
      let minIndex=a,maxIndex=a,minValue=Number(ys[a]),maxValue=minValue;
      for(let i=a+1;i<=b;i++){const value=Number(ys[i]);if(value<minValue){minValue=value;minIndex=i;}if(value>maxValue){maxValue=value;maxIndex=i;}}
      if(minIndex<=maxIndex){out.push(minIndex);if(maxIndex!==minIndex)out.push(maxIndex);}else{out.push(maxIndex,minIndex);}
    }
    out.push(end);return [...new Set(out)].sort((a,b)=>a-b);
  }
  function normalizeViewportRange(layout={}){
    const axis=layout?.xaxis||{},range=Array.isArray(axis.range)?axis.range:null;if(!range||range.length<2||!range.every(finite))return null;
    if(String(axis.type||'linear').toLowerCase()==='log')return range.map(value=>Math.pow(10,Number(value)));
    if(String(axis.type||'linear').toLowerCase()==='category')return null;
    return range.map(Number);
  }
  function sampleTrace(trace={},options={}){
    const xs=Array.isArray(trace?.x)?trace.x:[],ys=Array.isArray(trace?.y)?trace.y:[],analysis=analyzeTrace(trace),range=options.xRange??normalizeViewportRange(options.layout||{}),budget=displayBudget(options.pixelWidth,trace),visible=[];
    for(const segment of analysis.segments){const slice=viewportSlice(xs,segment,range);if(slice)visible.push({segment,start:slice[0],end:slice[1]});}
    const totalVisible=visible.reduce((sum,row)=>sum+row.end-row.start+1,0),points=[];let displayed=0;
    for(let s=0;s<visible.length;s++){
      const row=visible[s],share=Math.max(4,Math.round(budget*((row.end-row.start+1)/Math.max(1,totalVisible)))),indices=sampledIndices(ys,row.start,row.end,share);
      if(points.length&&row.segment.gapBefore){const prior=points.at(-1);points.push({x:prior?.x??xs[row.start],y:NaN,i:Math.max(0,row.start-1),rowId:sourceRowId(trace,Math.max(0,row.start-1)),valid:false,gap:true});}
      for(const i of indices){const next={x:xs[i],y:Number(ys[i]),i,rowId:sourceRowId(trace,i),valid:true,gap:false};if(points.at(-1)?.valid&&points.at(-1)?.i===i)continue;points.push(next);displayed+=1;}
    }
    return {points,rawCount:analysis.n,visibleCount:totalVisible,displayCount:displayed,segmentCount:analysis.segments.length,budget,range:range?range.slice():null};
  }

  function axisSummary(traces=[],coordinate='x'){
    const key=String(coordinate||'x').toLowerCase()==='y'?'y':'x',extentKey=key==='y'?'yExtent':'xExtent',positiveKey=key==='y'?'yPositiveExtent':'xPositiveExtent';let lo=Infinity,hi=-Infinity,plo=Infinity,phi=-Infinity,count=0;
    for(const trace of traces||[]){const analysis=analyzeTrace(trace),extent=analysis?.[extentKey]||[],positive=analysis?.[positiveKey]||[];if(extent.length>=2){lo=Math.min(lo,Number(extent[0]));hi=Math.max(hi,Number(extent[1]));count+=Number(analysis?.n)||0;}if(positive.length>=2){plo=Math.min(plo,Number(positive[0]));phi=Math.max(phi,Number(positive[1]));}}
    return Object.freeze({__dkdsAxisSummary:true,extent:Object.freeze(Number.isFinite(lo)?[lo,hi]:[]),positiveExtent:Object.freeze(Number.isFinite(plo)?[plo,phi]:[]),count});
  }
  // Pure projection, not a renderer. The Kernel owns Store access and exact reference resolution.
  function projectPlot(args,read,resolveColumn,rowId){
    const {artifactIds:ids=[],traces,x,ys=[],groupBy,groupStyles,artifactRevision}=args;
    if(!Array.isArray(ys)||!Array.isArray(ids))throw new Error('Expected ID and Y column lists.');
    const select=x!==undefined||ys.length;
    if(args.remember===true&&artifactRevision===undefined)throw new Error('Saving a plot needs a pinned table revision.');
    if(groupBy!==undefined||groupStyles!==undefined||artifactRevision!==undefined){
      const refs=groupBy===undefined?[x,...ys]:[x,groupBy,...ys];
      if(ids.length!==1||typeof ids[0]!=='string'||!ids[0].trim()||!ys.length||traces!==undefined||
        groupBy===undefined&&groupStyles!==undefined||!refs.every(ref=>typeof ref==='string'&&ref.trim())){
        throw new Error('Use one table, x and ys without traces. Only grouped plots accept groupStyles.');
      }
      const {artifact,input}=read(ids[0],true);
      if(artifact?.kind!=='data.table')throw new Error('Grouped columns require a table.');
      if(artifactRevision!==undefined&&artifactRevision!==input.artifactRevision)throw new Error('Table revision changed; refresh the catalog.');
      return tablePlot(args,artifact,input,ref=>resolveColumn(artifact.columns,ref,true),rowId);
    }
    if(Array.isArray(traces)&&traces.length){
      if(select)throw new Error('Specify traces or columns.');
      return args;
    }
    const out=[];
    const line=(name,x=[],y=[])=>out.push({name,x:[...x],y:[...y],type:'scatter',mode:'lines'});
    let table=false;
    for(const id of ids){
      const {artifact:a}=read(id),name=a?.name||id;
      if(select&&!a)throw new Error('Missing column source.');
      if(a?.kind==='data.table'){
        table=true;
        const cols=a.columns,resolve=k=>resolveColumn(cols,k,true);
        const axis=x===undefined?cols[0]:resolve(x),want=new Set(ys.map(resolve));
        if(want.has(axis))throw new Error('X and Y columns overlap.');
        for(const c of cols)if(c!==axis&&(!want.size||want.has(c)))line(name+' · '+(c.name||c.key),axis.values,c.values);
      }else if(['data.series','data.sweep','data.transform'].includes(a?.kind))line(name,a.x,a.y);
      else if(a?.kind==='result.matrix')out.push({name,x:[...a.x],y:[...a.y],z:a.z.map(row=>[...row]),type:'heatmap'});
    }
    if(select&&!table)throw new Error('Columns require a table.');
    return {...args,traces:out};
  }
  const columnInfo=({id,key,name,unit,dtype})=>({id,key,name,unit,dtype});
  const columnTitle=({name,key,unit})=>{
    const label=name||key;
    return !unit||label.endsWith('['+unit+']')||label.endsWith('('+unit+')')?label:label+' ['+unit+']';
  };
  const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  function plotAxis(axis={},title){
    const range=axis?.range,type=axis?.type??'linear';
    if(!record(axis)||!['linear','log'].includes(type)||
      (range!==undefined&&(!Array.isArray(range)||range.length!==2||!range.every(Number.isFinite)||
        range[0]===range[1]||type==='log'&&range.some(value=>!(10**value>0&&Number.isFinite(10**value)))))){
      throw new Error('Use a numeric axis and two distinct finite range endpoints.');
    }
    return {title,...axis};
  }
  function axisNumber(value,axis){
    if(value==null||Number.isNaN(value)||typeof value==='string'&&!value.trim())return NaN;
    const n=typeof value==='string'&&/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())?Number(value):value;
    if(!Number.isFinite(n)||axis.type==='log'&&n<=0)throw new Error('Invalid numeric column value for the selected axis.');
    return n;
  }
  function lineStyles(styles,groups,resolve,selected){
    const result=new Map();
    if(!Array.isArray(styles)||styles.length>64)throw new Error('Expected up to 64 group styles.');
    for(const style of styles){
      if(!record(style)||Object.keys(style).some(key=>!['group','y','color','width','dash'].includes(key))||
        !groups.has(style.group)||typeof style.y!=='string')throw new Error('Unknown group style or Y column.');
      const {group,y,...line}=style,column=resolve(y),targets=result.get(group)||new Map();
      if(!selected.has(column)||targets.has(column)||!Object.keys(line).length||
        line.color!==undefined&&(typeof line.color!=='string'||!/^#[0-9a-f]{6}$/i.test(line.color))||
        line.width!==undefined&&(!Number.isFinite(line.width)||line.width<0.5||line.width>8)||
        line.dash!==undefined&&!['solid','dot','dash','dashdot','longdash','longdashdot'].includes(line.dash)){
        throw new Error('Duplicate or invalid group style.');
      }
      targets.set(column,line);result.set(group,targets);
    }
    return result;
  }
  function tablePlot(args,table,input,resolve,rowId){
    const x=resolve(args.x),by=args.groupBy===undefined?null:resolve(args.groupBy),selected=new Set(args.ys.map(resolve));
    const ys=table.columns.filter(c=>selected.has(c)),{layout={}}=args;
    if(x===by||selected.has(x)||selected.has(by)||new Set(table.columns.map(c=>c.id)).size!==table.columns.length){
      throw new Error('Grouped column identities must be distinct.');
    }
    if(!record(layout)||!table.rowCount||table.rowCount*ys.length>65536)throw new Error('Expected a layout object and 1–65536 grouped points.');
    const xaxis=plotAxis(layout.xaxis,columnTitle(x));
    const sameUnit=ys.every(c=>c.unit===ys[0].unit);
    const yaxis=plotAxis(layout.yaxis,ys.length===1?columnTitle(ys[0]):sameUnit&&ys[0].unit?'['+ys[0].unit+']':'');
    // A Map preserves first appearance and distinguishes text codes, numbers, booleans and missing cells.
    const groups=new Map();
    for(let i=0;i<table.rowCount;i++){
      const raw=by?.values[i],key=raw==null||Number.isNaN(raw)?null:raw;
      if(key!==null&&typeof key!=='string'&&typeof key!=='boolean'&&!Number.isFinite(key))throw new Error('Invalid grouping column value.');
      if(!groups.has(key)){
        if((groups.size+1)*ys.length>64)throw new Error('More than 64 grouped series; filter the table first.');
        groups.set(key,[]);
      }
      groups.get(key).push(i);
    }
    const styles=lineStyles(args.groupStyles===undefined?[]:args.groupStyles,groups,resolve,selected),traces=[];
    for(const [groupValue,indices] of groups){
      const xs=indices.map(i=>axisNumber(x.values[i],xaxis)),rowIds=indices.map(i=>rowId(table,i));
      const groupName=groupValue===null?'(missing)':JSON.stringify(groupValue);
      for(const y of ys){
        const values=indices.map(i=>axisNumber(y.values[i],yaxis));
        const validCount=values.reduce((n,value,i)=>n+Number(Number.isFinite(value)&&Number.isFinite(xs[i])),0);
        const seriesId='table:'+JSON.stringify([table.id,x.id,by?.id||null,y.id,groupValue]);
        const title=columnTitle(y),duplicate=ys.some(c=>c!==y&&columnTitle(c)===title);
        const name=title+(duplicate?' ('+y.id+')':'')+(by?' · '+columnTitle(by)+'='+groupName:'');
        const line=styles.get(groupValue)?.get(y);
        traces.push({name,legendlabel:name.replace(/[\\/]/g,'∕'),seriesId,artifactId:table.id,rowIds,
          x:xs,y:values,type:'scatter',mode:indices.length<=128||validCount<indices.length?'lines+markers':'lines',
          ...(line?{line}:{}),meta:{input,seriesId,x:columnInfo(x),y:columnInfo(y),...(by?{groupBy:columnInfo(by),groupValue}:{}),rowCount:indices.length,validCount}});
      }
    }
    if(!traces.some(t=>t.meta.validCount))throw new Error('No finite X/Y pairs in selected columns.');
    return {...args,traces,layout:{...layout,xaxis,yaxis}};
  }
  function clearAnalysis(trace){if(trace&&typeof trace==='object')analysisCache.delete(trace);}
  // Default linear ticks keep d3's labels. Only when those labels get long (tiny or huge values such as
  // 0.000000004) the axis switches to SI prefixes with one shared prefix and step-based decimals (4n, 150p),
  // as a Plotly-style layout would show them, so the labels fit the plot margin.
  const SI_PREFIX={'-15':'f','-12':'p','-9':'n','-6':'μ','-3':'m','3':'k','6':'M','9':'G','12':'T'};
  function siTickFormat(scale,generator){const explicit=generator.tickValues?.(),args=generator.tickArguments?.()||[],values=(explicit||scale?.ticks?.(...args)||[]).map(Number).filter(Number.isFinite);if(!values.length||typeof scale?.tickFormat!=='function')return null;
    const base=scale.tickFormat(...args),longest=Math.max(...values.map(value=>String(base(value)).length));if(longest<=8)return null;
    const maxAbs=Math.max(...values.map(Math.abs));if(!(maxAbs>0))return null;const exp=Math.max(-15,Math.min(12,Math.floor(Math.log10(maxAbs)/3)*3));if(!exp)return null;const factor=10**exp,prefix=SI_PREFIX[String(exp)]||`e${exp}`;
    const sorted=[...new Set(values)].sort((a,b)=>a-b);let step=Infinity;for(let i=1;i<sorted.length;i+=1)step=Math.min(step,sorted[i]-sorted[i-1]);if(!Number.isFinite(step)||step<=0)step=maxAbs;
    const decimals=Math.max(0,Math.min(4,Math.ceil(-Math.log10(step/factor)-1e-9)));
    return value=>{const n=Number(value)/factor;if(!Number.isFinite(n))return String(value??'');const text=n.toFixed(decimals);if(Number(text)===0)return '0';return (text.startsWith('-')?'\u2212'+text.slice(1):text)+prefix;};}
  window.DKDSScientificDisplay=Object.freeze({VERSION,stableSeriesId,seriesKey,sourceRowId,displayBudget,analyzeTrace,axisSummary,sampleTrace,normalizeViewportRange,clearAnalysis,projectPlot,siTickFormat});
})();
