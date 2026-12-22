'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {FolderGrants}=require('../desktop/main-modules/data-folder-grants');
test('native folder snapshot lazy bounded regular files, no project or sibling, paging and revoke',async()=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'dkds-folder-'));
 try{
  for(let i=0;i<70;i++)await fs.writeFile(path.join(root,'row-'+String(i).padStart(2,'0')+'.csv'),'x,y\n1,2\n');
  await fs.writeFile(path.join(root,'ignored.pdf'),'not data');
  await fs.writeFile(path.join(root,'example.dkds.json'),'{}');
  await fs.mkdir(path.join(root,'nested'));
  try{await fs.symlink(path.join(root,'row-00.csv'),path.join(root,'link.csv'));}catch(e){if(process.platform!=='win32')throw e;}
  const data=new FolderGrants(),selection=await data.accept(10,root);
  assert.equal(selection.total,70);assert.ok(selection.skipped>=3);assert.equal(data.reads.size,0);
  await assert.rejects(data.page(11,{grant:selection.grant,offset:0,limit:32}));
  await assert.rejects(data.page(10,{grant:selection.grant,offset:0,limit:33}));
  const first=await data.page(10,{grant:selection.grant,offset:0,limit:32});
  assert.equal(first.nextOffset,32);assert.equal(first.rows[0].name,'row-00.csv');
  const tail=await data.page(10,{grant:selection.grant,offset:64,limit:32});
  assert.equal(tail.rows.length,6);assert.equal(tail.nextOffset,null);
  await assert.rejects(data.open(11,{grant:selection.grant,index:0}));
  const opened=await data.open(10,{grant:selection.grant,index:0});
  const bytes=await data.read(10,{token:opened.token,offset:0,length:512*1024});
  assert.equal(Buffer.from(bytes.base64,'base64').toString(),'x,y\n1,2\n');
  assert.equal(await data.close(10,opened.token),true);assert.equal(data.reads.size,0);
  await fs.writeFile(path.join(root,'row-01.csv'),'changed size');
  await assert.rejects(data.open(10,{grant:selection.grant,index:1}));
  const live=await data.open(10,{grant:selection.grant,index:2});
  assert.equal(await data.release(11,selection.grant),false);
  assert.equal(await data.release(10,selection.grant),true);
  await assert.rejects(data.read(10,{token:live.token,offset:0,length:1}));
  assert.equal(await fs.readFile(path.join(root,'row-02.csv'),'utf8'),'x,y\n1,2\n');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
