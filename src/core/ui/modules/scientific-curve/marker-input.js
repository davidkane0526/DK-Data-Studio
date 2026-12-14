'use strict';

// A transparent target can cover another marker's centre. Compare only
// actually hit siblings, in client pixels (including CSS zoom / SVG transforms).
// A nearer locked point still wins: never fall through to an editable neighbour.
function resolveMarkerHit(event,marker,selected,datum){
  const node=event?.currentTarget, direct={node,marker};
  const x=event?.clientX,y=event?.clientY,root=node?.getRootNode?.()||node?.ownerDocument;
  if(!node?.parentNode||!Number.isFinite(x)||!Number.isFinite(y)||!root?.elementsFromPoint||
     (event.type==='click'&&event.detail===0)||(event.type==='contextmenu'&&event.button!==2))return direct;
  const hits=root.elementsFromPoint(x,y).filter(hit=>hit.parentNode===node.parentNode&&hit.classList?.contains('dkds-scientific-marker-hit'));
  if(hits.length<2||!hits.includes(node))return direct;
  let best=Infinity,nearest=[];
  for(const hit of hits){
    const r=hit.getBoundingClientRect(),d=Math.hypot(x-r.left-r.width/2,y-r.top-r.height/2);
    if(d<best-1e-7){best=d;nearest=[];}
    if(Math.abs(d-best)<1e-7)nearest.push(hit===node?direct:{node:hit,marker:datum(hit)});
  }
  if(nearest.length>1)nearest=nearest.filter(item=>selected.has(String(item.marker?.id)));
  return nearest.length===1?nearest[0]:null;
}

// D3 defaults to the bound datum as its drag subject. A marker datum
// carries scientific values, while drag events and scale.invert use SVG
// coordinates. Keep the rendered centre and the original grab offset.
function projectedMarkerSubject(event,marker){
  return {x:Number(this.getAttribute('cx')),y:Number(this.getAttribute('cy')),marker};
}

function bindMarkerInput(hits,{markers,selectedMarkerIds,d3,manipulatorByTarget}){
  const targetAt=(event,marker)=>markers.length===1?{node:event.currentTarget,marker}:
    resolveMarkerHit(event,marker,selectedMarkerIds,node=>d3.select(node).datum());
  // Resolve once at gesture start. Crossing a neighbour during a drag
  // must never switch the owner of the preview or commit.
  const markerDragSubject=(event,marker)=>{
    const hit=targetAt(event.sourceEvent,marker);
    if(!hit?.marker||hit.marker.locked)return null;
    const manipulator=manipulatorByTarget.get(String(hit.marker.id));
    if(!manipulator||manipulator.locked||!this.canManipulate(manipulator,event.sourceEvent))return null;
    return projectedMarkerSubject.call(hit.node,event,hit.marker);
  };
  let hovered=null;
  const hover=(event,marker)=>{
    if(!this.spec.onMarkerHover||(event.buttons&&event.type!=='mouseleave'))return;
    const next=event.type==='mouseleave'?null:targetAt(event,marker)?.marker;
    if(hovered!==next){
      if(hovered)this.spec.onMarkerHover({marker:hovered,event,surface:this,phase:'leave'});
      hovered=next;
      if(next)this.spec.onMarkerHover({marker:next,event,surface:this,phase:'enter'});
    }
    if(next&&event.type==='mousemove')this.spec.onMarkerHover({marker:next,event,surface:this,phase:'move'});
  };
  hits
    .on('click',(event,marker)=>{event.stopPropagation();marker=targetAt(event,marker)?.marker;if(!marker)return;const id=String(marker?.id||'');if((this.markerClickSuppressUntil.get(id)||0)>Date.now()){event.preventDefault();return;}const payload={marker,event,surface:this,additive:false};const decision=this.routeInteraction('click','marker',event,payload,{targetId:id});if(decision.handled)return;if(decision.intent==='select'){payload.additive=decision.binding?.selectionMode==='additive';this.spec.onMarkerSelect?.(payload);}})
    .on('dblclick',(event,marker)=>{event.preventDefault();event.stopPropagation();marker=targetAt(event,marker)?.marker;if(!marker)return;const payload={marker,event,surface:this};const decision=this.routeInteraction('double-click','marker',event,payload,{targetId:marker?.id});if(decision.handled)return;if(decision.intent==='activate')this.spec.onMarkerDoubleClick?.(payload);})
    .on('contextmenu',(event,marker)=>{marker=targetAt(event,marker)?.marker;if(!marker){event.preventDefault();event.stopPropagation();return;}const payload={marker,event,surface:this};const decision=this.routeInteraction('context','marker',event,payload,{targetId:marker?.id,button:'secondary'});if(decision.handled){event.preventDefault();event.stopPropagation();return;}if(decision.intent==='context-menu'&&(event.ctrlKey||event.shiftKey)){event.preventDefault();event.stopPropagation();if(!marker.locked)this.spec.onMarkerDelete?.(payload);else this.spec.onLockedMarkerAction?.({marker,action:'delete',event,surface:this});}})
    .on('mouseenter',hover).on('mousemove',hover).on('mouseleave',hover);
  return markerDragSubject;
}

module.exports=Object.freeze({resolveMarkerHit,projectedMarkerSubject,bindMarkerInput});
