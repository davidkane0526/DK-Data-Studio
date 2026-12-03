'use strict';
// Replies that end with one NUL byte: wait for the whole reply instead of a quiet gap.
// Used only when a request asks for responseTerminator:'nul'.
function isFramed(payload,write){
 const framed=payload.responseTerminator==='nul';
 if(framed&&(write.length===0||write[write.length-1]!==0||write.indexOf(0)!==write.length-1))
  throw Error('Framed exchange requires one NUL-terminated request and a response.');
 return framed;
}
// Takes one received chunk: finishes the reply, reports extra bytes, or waits for more.
function readFrame(data,finishOk,finishError){
 const end=data.indexOf(0);
 if(end<0)return;
 if(end!==data.length-1)finishError(new Error('TCP received extra bytes after the response terminator; session closed.'));
 else finishOk();
}
module.exports={isFramed,readFrame};
