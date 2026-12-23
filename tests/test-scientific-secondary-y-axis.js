'use strict';
// Generic secondary (right) Y axis for ScientificCurveSurface: a curve opts in with yAxis:'right'.
const assert=require('assert'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..'),read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const render=read('src/core/ui/modules/scientific-curve/render.js'),model=read('src/core/ui/modules/scientific-curve/model.js');
const navigation=read('src/core/ui/modules/scientific-curve/navigation.js'),pinch=read('src/core/ui/plot-pinch.js'),sdk=read('sdk/plugin-api.d.ts');

// The helpers run without a DOM: evaluate them on a bare object with d3.
const d3=require('d3');
const helpers=model.slice(model.indexOf('    onRightAxis('),model.indexOf('\n    yDisplayValue('));
const surface=new Function('return {'+helpers.replace(/}\r?\n\s+paddedYDomain\(/,'},paddedYDomain(')+'};')();surface.spec={};
assert.strictEqual(surface.onRightAxis({yAxis:'right'}),true);
assert.strictEqual(surface.onRightAxis({yAxis:'Y2'}),true);
assert.strictEqual(surface.onRightAxis({}),false);
assert.strictEqual(surface.onRightAxis({yAxis:'left'}),false);
const linear=surface.paddedYDomain(d3,[1e-9,3e-9],false);assert(linear[0]<1e-9&&linear[1]>3e-9,'linear domain is padded: '+linear);
const log=surface.paddedYDomain(d3,[-1e-12,1e-9,0],true);assert(log[0]>0&&log[0]<1e-12&&log[1]>1e-9,'log domain uses |y| > 0: '+log);
assert.strictEqual(surface.paddedYDomain(d3,[],false),null);

// Rendering: own scale, right-hand axis and title, per-curve scale for lines, marks, picking and range highlight.
assert(render.includes('hasY2=rightCurves.length>0&&rightCurves.length<curves.length'),'the right axis appears only when some curves stay on the left');
assert(render.includes("d3.axisRight(y2)"),'right-hand axis is drawn');
assert(render.includes('dkds-scientific-y2-axis-title')&&render.includes('this.spec.y2Title'),'right axis title');
assert(render.includes('const yFor=curve=>y2&&this.onRightAxis(curve)?y2:y;'));
assert(render.includes('line=lines.get(curveY)')&&render.includes('this.pointMarksPath(points,x,curveY,'),'lines and point marks use the curve axis');
assert(render.includes('this.nearestCurveAtPixel(drag.sx,drag.sy,x,y,curves,Number(this.spec.nearestDistance)||18,yFor)'),'picking uses the curve axis');
assert(navigation.includes('nearestCurveAtPixel(px,py,x,y,curves,maxDistancePx=18,yFor=null)'));
// Zoom: box, wheel, toolbar and pinch move both axes; fit, reset and log toggle clear both.
assert(render.includes('y2Domain:[selection.y2Min,selection.y2Max]'),'box zoom');
assert(render.includes('next.y2Domain=this.scaleDomainAround(d2,y2.invert(py)'),'wheel zoom');
assert(navigation.includes('if(last.y2){const d2=last.y2.domain();next.y2Domain='),'toolbar zoom');
assert(pinch.includes('next.y2Domain=surface.scaleDomainAround(start.y2'),'pinch zoom');
for(const reason of ['fit-data','reset'])assert(navigation.includes("yDomain:null,y2Domain:null},{reason:'"+reason+"'"),reason);
assert(model.includes("yDomain:null,y2Domain:null},{reason:'axis-scale-toggle'"));
assert(render.includes('this.lastRender={reason,width,height,x,y,y2,'));
// Public SDK surface.
assert(/yAxis\?:'left'\|'right'/.test(sdk)&&sdk.includes('y2Title?:string|false')&&sdk.includes('y2TickFormat?:')&&sdk.includes('y2Domain?:number[]|null'));
console.log('Scientific secondary Y axis PASS');
