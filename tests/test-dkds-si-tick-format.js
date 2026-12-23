'use strict';
// Default linear axis labels: d3's labels stay unless they get long; then one shared SI prefix.
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const root=path.resolve(__dirname,'..');
const ctx={console};ctx.window=ctx;ctx.globalThis=ctx;vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root,'src/core/scientific/display-runtime.js'),'utf8'),ctx);
const {siTickFormat}=ctx.DKDSScientificDisplay;assert.equal(typeof siTickFormat,'function');
// Minimal d3-like scale: tickFormat gives fixed decimals from the step, as d3's default does.
const scale=values=>{const step=values.length>1?Math.abs(values[1]-values[0]):1,dec=Math.max(0,-Math.floor(Math.log10(step)));return {ticks:()=>values,tickFormat:()=>v=>(v<0?'−':'')+Math.abs(v).toFixed(dec)};};
const gen=values=>({tickValues:()=>values,tickArguments:()=>[]});
const labels=values=>{const f=siTickFormat(scale(values),gen(values));return f?values.map(f):null;};
assert.deepEqual(labels([-4e-9,-2e-9,0,2e-9,4e-9]),['−4n','−2n','0','2n','4n']);
assert.deepEqual(labels([1e-10,1.5e-10]),['100p','150p']);
assert.deepEqual(labels([3e-12,4e-12,5e-12]),['3p','4p','5p']);
assert.deepEqual(labels([2e-7,2.5e-7,3e-7]),['200n','250n','300n']);
// Ordinary ranges keep d3's own labels (no change at all).
assert.equal(labels([-0.2,0,0.2,0.4]),null);
assert.equal(labels([0.043,0.044,0.045]),null);
assert.equal(labels([0,20000,40000]),null);
assert.equal(labels([0.0005,0.001]),null);
console.log('SI tick format PASS: long tiny/huge labels use one SI prefix; ordinary labels unchanged');
