'use strict';
const gate=globalThis.DKDSStyleGate;
if(!gate)throw new Error('DKDSStyleGate must be initialized before UI Infrastructure.');

// Opt-in snapshot for mounted SDK checks. Track only CSSOM longhands actually
// changed through set/remove. No observer or claim changes; leases are isolated
// so releasing a tool cannot disable a concurrent Theme Inspector or audit.
const inlineTraces=new Set();
function beginInlineTrace(){
  const trace=new WeakMap();
  inlineTraces.add(trace);
  return Object.freeze({
    get active(){return inlineTraces.has(trace);},
    rowsForElement(element){
      if(!inlineTraces.has(trace))return [];
      return [...(trace.get(element)?.values()||[])].filter(row=>
        element.style.getPropertyValue(row.slot)===row.value&&
        element.style.getPropertyPriority(row.slot)===row.priority);
    },
    release(){return inlineTraces.delete(trace);}
  });
}
function inlineSnapshot(style){
  const rows=new Map();
  for(let i=0;i<style.length;i++){
    const slot=style.item(i);
    rows.set(slot,{value:style.getPropertyValue(slot),priority:style.getPropertyPriority(slot)});
  }
  return rows;
}
function recordInlineChange(element,before,spec){
  const after=inlineSnapshot(element.style);
  for(const trace of inlineTraces){
    let rows=trace.get(element);
    if(!rows){rows=new Map();trace.set(element,rows);}
    for(const slot of before.keys())if(!after.has(slot))rows.delete(slot);
    for(const [slot,current] of after){
      const previous=before.get(slot);
      if(previous?.value===current.value&&previous.priority===current.priority)continue;
      rows.set(slot,Object.freeze({slot,...current,owner:String(spec?.owner||''),source:String(spec?.source||'')}));
    }
  }
}

function set(element,property,value,spec){
  if(!inlineTraces.size)return gate.set(element,property,value,spec);
  const before=inlineSnapshot(element.style);
  const result=gate.set(element,property,value,spec);
  recordInlineChange(element,before,spec);
  return result;
}
function remove(element,property,spec){
  if(!inlineTraces.size||!element?.style)return gate.remove(element,property,spec);
  const before=inlineSnapshot(element.style);
  const result=gate.remove(element,property,spec);
  recordInlineChange(element,before,spec);
  return result;
}
function setToken(element,property,value,spec){
  if(!inlineTraces.size)return gate.setToken(element,property,value,spec);
  const before=inlineSnapshot(element.style);
  const result=gate.setToken(element,property,value,spec);
  recordInlineChange(element,before,spec);
  return result;
}
module.exports=Object.freeze({...gate,set,remove,setToken,beginInlineTrace});
