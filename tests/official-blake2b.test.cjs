'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {digest}=require('../desktop/main-modules/official-blake2b');
test('RFC7693 unkeyed 512-bit empty and abc vectors, input bound',()=>{
 assert.equal(digest(Buffer.alloc(0)).toString('hex'),'786a02f742015903c6c6fd852552d272912f4740e15847618a86e217f71f5419d25e1031afee585313896444934eb04b903a685b1448b755d56f701afe9be2ce');
 assert.equal(digest(Buffer.from('abc')).toString('hex'),'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923');
 assert.throws(()=>digest(Buffer.alloc(16385)),/bounded/);assert.throws(()=>digest('abc'),/bounded/);
});
test('portable BLAKE2b matches independent native OpenSSL block boundaries, multiblock and index max',()=>{
 assert.ok(crypto.getHashes().includes('blake2b512'),'hosted independent Node OpenSSL reference required');
 for(const length of [0,1,3,127,128,129,255,256,257,1024,16384]){const input=Buffer.alloc(length);for(let i=0;i<length;i++)input[i]=(i*31+length)&255;assert.deepEqual(digest(input),crypto.createHash('blake2b512').update(input).digest(),String(length));}
});