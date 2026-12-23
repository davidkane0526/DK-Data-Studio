'use strict';
// Test the public Curve Unit against the shipped D3 renderer and SVG hit-test API.
// Keep the same curve/legend ID across a missing range; never invent separator rows.
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');

module.exports=async page=>{
  const result=await page.evaluate(()=>{
    const host=document.createElement('div');
    host.style.cssText='position:fixed;left:10px;top:10px;width:840px;height:450px';
    document.body.append(host);
    const scope=window.DKDSUI.createScope('fixture.explicit-curve-break',{root:host});
    const side={id:'secondary',label:'secondary',yAxis:'right',points:[{x:0,y:1},{x:10,y:1.5}]};
    const samples=[[0,10,true],[1,11],[3,13,true],[4,14],[5,0],[6,16],[7,17,true],[8,18,true],[9,19,'true'],[10,20,false]]
      .map(([x,y,flag])=>Object.freeze({v:x,a:y,rowIndex:100+x,...(flag===undefined?{}:{breakBefore:flag})}));
    const saved=JSON.stringify(samples);
    const points=(breaks=true)=>breaks?samples:samples.map(({breakBefore,...rest})=>rest);
    let current=points();
    const series=()=>[{id:'main',label:'signal',points:current,pointMarks:true},side];
    const plot=scope.unitTemplates.scientificPlot.create(host,{getCurves:series,xValue:p=>p.v??p.x,yValue:p=>p.a??p.y,
      formatPointTooltip:({curve,point})=>['series='+curve.id,'row='+point.raw.rowIndex]});
    const manifest={id:'fixture.explicit-curve-break',name:'Break fixture',version:'1.0.0',apiVersion:'1.19.0',pluginType:'extension',entry:'plugin.js',platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'shared'}},requiresCore:['ui.scientific-plot.break-before']};
    const paths=()=>[...plot.target.querySelectorAll('path.dkds-scientific-curve')];
    const matchedHit=()=>plot.target.querySelector('path.dkds-scientific-curve-hit');
    function geometry(parts) {
      const {x,y}=plot.lastRender;
      const line=window.d3.line().x(p=>x(p.v)).y(p=>y(plot.yDisplayValue(p.a)));
      return parts.map(ix=>line(ix.map(i=>samples[i]))).join('');
    }
    function snapshot(parts){
      const d=paths()[0].getAttribute('d'),hit=matchedHit(),{x,y}=plot.lastRender;
      const mid=new DOMPoint((x(1)+x(3))/2,(y(11)+y(13))/2);
      return {geometry:d===geometry(parts),subpaths:(d.match(/M/g)||[]).length,hitSame:hit.getAttribute('d')===d,
        bridged:hit.isPointInStroke(mid),curves:paths().length,
        legends:host.querySelectorAll('button[data-legend-key]').length,
        marks:(plot.target.querySelector('.dkds-scientific-point-marks')?.getAttribute('d')?.match(/M/g)||[]).length};
    }
    try{
      plot.render('explicit-breaks');
      const linear=snapshot([[0,1],[2,3,4,5],[6],[7,8,9]]);
      const {x,y}=plot.lastRender,coord=new DOMPoint(x(3),y(13)).matrixTransform(plot.target.getScreenCTM());
      plot.target.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:coord.x,clientY:coord.y,pointerType:'mouse'}));
      const tooltip=plot.target.querySelector('.dkds-scientific-point-tip-text').textContent;
      host.querySelector('button[data-legend-key="main"]').click();plot.render('isolate');
      const isolated=snapshot([[0,1],[2,3,4,5],[6],[7,8,9]]);
      host.querySelector('button[data-legend-key="main"]').click();
      current=points(false);plot.render('legacy');
      const legacy=snapshot([[0,1,2,3,4,5,6,7,8,9]]);
      current=points();plot.toggleYAxisDisplay();plot.render('log-breaks');
      const log=snapshot([[0,1],[2,3],[5],[6],[7,8,9]]);
      return {linear,isolated,legacy,log,tooltip,unchanged:JSON.stringify(samples)===saved,
        requirement:window.DKDSPluginContract.validateManifest(manifest).ok,
        activeContract:window.DKDSPluginContract.validateManifest(manifest).ok&&window.DKDSPluginContract.assertApi({ui:{scientificPlot:scope.scientificPlot}},manifest),
        api:scope.scientificPlot.supportsPointBreaks===true};
    }finally{scope.dispose();host.remove();}
  });
  const expected=(subpaths,marks,curves,bridged)=>({geometry:true,subpaths,hitSame:true,bridged,curves,legends:2,marks});
  assert.deepEqual(result.linear,expected(4,10,2,false),'linear multi-gap curve and hit strokes');
  assert.deepEqual(result.isolated,expected(4,10,1,false),'legend isolates one logical curve, all subpaths survive');
  assert.deepEqual(result.legacy,expected(1,10,2,true),'no flags: exact ordinary D3 path and continuous hit stroke');
  assert.deepEqual(result.log,expected(5,9,2,false),'non-displayable log zero also splits the stroke');
  assert.equal(result.tooltip,'series=mainrow=103','the first point after the gap keeps its original hover record');
  assert.equal(result.unchanged,true);assert.equal(result.requirement,true);assert.equal(result.activeContract,true);assert.equal(result.api,true);
  console.log('Scientific curve breaks PASS: native SVG geometry, hit testing, markers, raw hover, isolation, log, legacy path.');
};
if(require.main===module)run(__filename);
