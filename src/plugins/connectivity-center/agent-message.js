(() => {
  'use strict';
  // The formatter emits only local, semantic markup. Never load a remote
  // document, raw HTML, image, or stylesheet supplied in an answer.
  function formatReply(input,escape){
    const source=String(input??'').replace(/\r\n?/g,'\n');
    if(source.length>150000)return '<div class="dkai-verbatim">'+escape(source)+'</div>';
    const lines=source.split('\n'),out=[];
    const inline=(line,depth=0)=>{
      if(depth>2||line.length>4096)return escape(line);
      // Skip unmatched delimiters without interpreting model-provided HTML.
      const pieces=[];let start=0,i=0;
      while(i<line.length){
        const char=line[i];
        if(char!=='*'&&char!=='_'&&char!=='\x60'){i++;continue;}
        if(char==='_'&&i&&/[\p{L}\p{N}]/u.test(line[i-1])){i++;continue;}
        const mark=char==='\x60'||line[i+1]!==char?char:char+char;
        const end=line.indexOf(mark,i+mark.length);
        if(end<i+mark.length+1||/^\s|\s$/.test(line.slice(i+mark.length,end))){i+=mark.length;continue;}
        const tag=char==='\x60'?'code':mark.length===2?'strong':'em';
        const body=line.slice(i+mark.length,end);
        pieces.push(escape(line.slice(start,i)),'<'+tag+'>',tag==='code'?escape(body):inline(body,depth+1),'</'+tag+'>');
        i=end+mark.length;start=i;
      }
      return pieces.join('')+escape(line.slice(start));
    };
    const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
    function tableAt(i){
      if(!lines[i]?.includes('|')||!lines[i+1]?.includes('|'))return false;
      const headers=cells(lines[i]),rule=cells(lines[i+1]);
      return headers.length>=2&&headers.length===rule.length&&rule.every(x=>/^:?-{3,}:?$/.test(x));
    }
    const item=line=>/^([ \t]*)([-+*]|\d+[.)])\s+(.+)$/.exec(line);
    const indent=match=>match[1].replace(/\t/g,'    ').length;
    const listTag=match=>/\d/.test(match[2])?'ol':'ul';
    let pos=0;
    function list(first,depth){
      const tag=listTag(first),level=indent(first);
      const start=tag==='ol'?Math.min(999999,parseInt(first[2],10)||1):1;
      out.push('<'+tag+(start!==1?' start="'+start+'"':'')+'>');
      while(pos<lines.length){
        const row=item(lines[pos]);
        if(!row||indent(row)!==level||listTag(row)!==tag)break;
        out.push('<li>',inline(row[3]));pos++;
        while(pos<lines.length&&depth<5){
          const child=item(lines[pos]);
          if(!child||indent(child)<=level)break;
          list(child,depth+1);
        }
        out.push('</li>');
      }
      out.push('</'+tag+'>');
    }
    while(pos<lines.length){
      const line=lines[pos],fence=/^ {0,3}(\x60{3,}|~{3,})/.exec(line);
      const heading=/^ {0,3}(#{1,6})\s+(.+)$/.exec(line),bullet=item(line);
      if(!line.trim()){pos++;continue;}
      if(fence){
        const code=[];pos++;
        while(pos<lines.length&&!lines[pos].trimStart().startsWith(fence[1]))code.push(lines[pos++]);
        if(pos<lines.length)pos++;
        out.push('<pre class="dkds-surface-muted"><code>',escape(code.join('\n')),'</code></pre>');
      }else if(heading){
        const level=heading[1].length;
        out.push('<h'+level+'>',inline(heading[2]),'</h'+level+'>');pos++;
      }else if(tableAt(pos)){
        const row=(line,tag)=>'<tr>'+cells(line).map(text=>'<'+tag+'>'+inline(text)+'</'+tag+'>').join('')+'</tr>';
        out.push('<div class="dkai-table-scroll" tabindex="0"><table class="dkds-managed-table"><thead>',row(line,'th'),'</thead><tbody>');
        pos+=2;
        while(pos<lines.length&&lines[pos].includes('|'))out.push(row(lines[pos++],'td'));
        out.push('</tbody></table></div>');
      }else if(bullet){
        list(bullet,0);
      }else if(/^\s*>/.test(line)){
        const quoted=[];
        while(pos<lines.length&&/^\s*>/.test(lines[pos]))quoted.push(inline(lines[pos++].replace(/^\s*>\s?/,'')));
        out.push('<blockquote class="dkds-surface-muted">',quoted.join('<br>'),'</blockquote>');
      }else{
        out.push('<p>',inline(line),'</p>');pos++;
      }
    }
    return '<div class="dkai-reply">'+out.join('')+'</div>';
  }
  window.DKDSPluginModules.define('builtin.connectivity-center','agentMessage',Object.freeze({formatReply}),{replace:true});
})();
