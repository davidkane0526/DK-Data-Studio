'use strict';
const assert=require('assert');
const path=require('path');
const {allocateContentRow,singleRowMinimum,tracksFor}=require(path.join(__dirname,'..','src/core/ui/modules/composition/unit-content-width.js'));
const sum=a=>a.reduce((x,y)=>x+y,0);
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<0.05,`${msg}: ${a} vs ${b}`);

// Unknown or zero width keeps the base layout instead of the narrowest fallback.
assert.deepStrictEqual(allocateContentRow(0,[{min:40,preferred:60}]),{mode:'base',reason:'unknown-width'});
assert.strictEqual(allocateContentRow(undefined,[{min:40}]).mode,'base');
assert.strictEqual(tracksFor(allocateContentRow(0,[{min:40}])),null);

// Fits at preferred widths: spare space goes by growWeight, capped at maxUseful.
{
  const items=[{key:'type',min:60,preferred:90,max:120,grow:1},{key:'ref',min:40,preferred:50,max:60,grow:0},{key:'outputs',min:120,preferred:160,max:400,grow:2}];
  const r=allocateContentRow(500,items,{gap:10});
  assert.strictEqual(r.mode,'single-row');
  assert.strictEqual(r.widths[1],50,'no grow keeps preferred');
  near(r.widths[0],120,'grow capped at max');
  near(sum(r.widths)+20,500,'fills the row');
  assert.ok(r.widths[2]<=400);
}
// All items at max: spare space stays spare rather than overgrowing.
{
  const r=allocateContentRow(1000,[{min:10,preferred:20,max:30,grow:1},{min:10,preferred:20,max:30,grow:1}],{gap:0});
  assert.deepStrictEqual(r.widths,[30,30]);
}
// Too wide at preferred: the higher shrink priority gives way first.
{
  const items=[{key:'a',min:50,preferred:100,shrink:0},{key:'b',min:50,preferred:100,shrink:5}];
  const r=allocateContentRow(170,items,{gap:0});
  assert.strictEqual(r.mode,'single-row');
  assert.strictEqual(r.widths[0],100,'low priority untouched');
  near(r.widths[1],70,'high priority shrank');
  const r2=allocateContentRow(120,items,{gap:0});
  near(r2.widths[1],50,'high priority at min');
  near(r2.widths[0],70,'then the next level');
}
// Fixed items never change.
{
  const r=allocateContentRow(300,[{preferred:28,fixed:true},{min:40,preferred:80,grow:1}],{gap:4});
  assert.strictEqual(r.widths[0],28);near(r.widths[1],268,'rest grows');
}
// Reserved width for row actions comes off the top.
{
  const r=allocateContentRow(200,[{min:20,preferred:50,grow:1}],{gap:0,reserved:60});
  near(r.widths[0],140,'reserved');
}
// Minimum does not fit: reflow to fewer columns, aligned across rows, by the declared stages.
{
  const six=Array.from({length:6},(_,i)=>({key:'f'+i,min:100,preferred:120,grow:1}));
  assert.strictEqual(allocateContentRow(800,six,{gap:8}).mode,'single-row');
  const r=allocateContentRow(500,six,{gap:8,overflow:'reflow',stages:[6,4,3,2]});
  assert.strictEqual(r.mode,'reflow');assert.strictEqual(r.columns,4);
  assert.strictEqual(r.widths.length,4);
  const r3=allocateContentRow(330,six,{gap:8,overflow:'reflow',stages:[6,4,3,2]});
  assert.strictEqual(r3.columns,3);
  const r1=allocateContentRow(150,six,{gap:8,overflow:'reflow',stages:[6,4,3,2]});
  assert.strictEqual(r1.columns,1,'single column is the last resort');
  const rs=allocateContentRow(60,six,{gap:8,overflow:'reflow'});
  assert.strictEqual(rs.mode,'scroll','below one readable column the container scrolls');
}
// Column tracks use the widest member of that column.
{
  const items=[{min:100,preferred:100},{min:40,preferred:40},{min:60,preferred:160},{min:40,preferred:40}];
  const r=allocateContentRow(200,items,{gap:0,overflow:"reflow",stages:[2]});
  assert.strictEqual(r.columns,2);
  assert.ok(r.widths[0]>=100,'column 1 holds the 100 px minimum');
}
// Scroll policy keeps one row at minimum readable widths (4200 top bar last resort).
{
  const r=allocateContentRow(100,[{min:80},{min:80}],{gap:4,overflow:'scroll'});
  assert.deepStrictEqual(r,{mode:'scroll',columns:2,widths:[80,80]});
  assert.strictEqual(tracksFor(r),'80px 80px');
}
// Published single-row minimum.
assert.strictEqual(singleRowMinimum([{min:80},{min:80,preferred:90},{preferred:28,fixed:true}],{gap:4,reserved:10}),80+80+28+8+10);
// Bad input is clamped, not trusted.
{
  const r=allocateContentRow(300,[{min:-5,preferred:'x',max:1e9,grow:-1}],{gap:999});
  assert.strictEqual(r.mode,'single-row');assert.ok(r.widths[0]>=0&&r.widths[0]<=4000);
}
console.log('unit content width ok');
