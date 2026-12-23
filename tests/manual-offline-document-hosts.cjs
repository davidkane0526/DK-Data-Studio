'use strict';
// Run against a prepared desktop src/index.html, the staged mobile WebView,
// a product preview or its exported site. No instrument or API request.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),{pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const digest=data=>createHash('sha256').update(data).digest('hex');
function fixture(){
  // This fixture deliberately has no ToUnicode stream. Extracting its Simplified
  // Chinese text requires the bundled UniGB-UCS2-H and Adobe-GB1 CMaps.
  const text=['第一页：非选定区域','二维铁电半导体：合成样品 0.25 V'];
  const page=id=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 5 0 R >> >> /Contents '+id+' 0 R >>';
  const stream=t=>{
    const data='BT /F 13 Tf 50 690 Td <'+Buffer.from(t,'utf16le').swap16().toString('hex')+'> Tj ET';
    return '<< /Length '+data.length+' >>\nstream\n'+data+'\nendstream';
  };
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',page(7),page(8),
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>',
    ...text.map(stream)];
  let pdf='%PDF-1.7\n',offsets=[];
  objects.forEach((data,index)=>{offsets.push(pdf.length);pdf+=(index+1)+' 0 obj\n'+data+'\nendobj\n';});
  const at=pdf.length;
  pdf+='xref\n0 9\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
  pdf+='trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n'+at+'\n%%EOF\n';
  return Buffer.from(pdf,'ascii');
}
(async()=>{
  const file=fixture(),entries=process.argv.slice(2);
  const browser=await chromium.launch({...(process.env.CHROME?{executablePath:process.env.CHROME}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    let expected;
    for(const entry of entries.length?entries:['src/index.html']){
      const index=path.resolve(entry),folder=path.join(path.dirname(index),'generated/document-reader');
      const bundle=fs.readFileSync(path.join(folder,'reader.js'));
      const fingerprint=digest(bundle);
      assert.equal(fingerprint,expected??=fingerprint,'hosts should package the same PDF engine');
      for(const license of ['LICENSE','CMap.LICENSE'])assert(fs.statSync(path.join(folder,license)).size>0);
      const assets=JSON.parse(bundle.toString().split('document.currentScript.dkdsPdfAssets=').slice(1).join('document.currentScript.dkdsPdfAssets=').trim().slice(0,-1));
      assert.equal(assets.version,require('../package.json').devDependencies['pdfjs-dist']);
      assert(assets.worker.length>0&&assets.api.length>0);
      assert(assets.cmaps['UniGB-UCS2-H.bcmap']&&assets.cmaps['Adobe-GB1-UCS2.bcmap']);
      const page=await browser.newPage({viewport:{width:1280,height:820}});
      try{
        const network=[],errors=[],workers=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('worker',w=>workers.push(w.url().split(':')[0]));
        await page.route(/^https?:\/\//,route=>{network.push(route.request().url());return route.abort();});
        await page.goto(pathToFileURL(index).href);
        await page.waitForSelector('#dkaiUploadPdf',{state:'attached',timeout:10000});
        const result=await page.evaluate(async data=>{
          const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'synthetic-cjk.pdf',{type:'application/pdf'});
          const session=await window.DKDSCapabilities.invoke('core.ai-context','documentSession',file);
          try{
            const row=await session.reader.read(2),found=await session.reader.find('铁电半导体');
            return {text:row.text,sha256:row.sha256,page:found.number,match:found.match,total:row.total};
          }finally{session.close();}
        },file.toString('base64'));
        assert.match(result.text,/二维铁电半导体/);assert.doesNotMatch(result.text,/非选定/);
        assert.equal(result.sha256,digest(file));assert.equal(result.page,2);assert.equal(result.total,2);assert.equal(result.match,2);
        assert.deepEqual(network,[]);assert.deepEqual(errors,[]);assert(workers.includes('blob'),'expected the bundled PDF worker to start');
        console.log('Offline PDF PASS',entry,JSON.stringify({version:assets.version,bundle:fingerprint,workers,cmaps:Object.keys(assets.cmaps).length,...result,network:network.length}));
      }finally{await page.close();}
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
