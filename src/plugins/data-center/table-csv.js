(() => {
  const id='table-csv',version='1.0.0';
  const limits=Object.freeze({maxCodeUnits:1048576,maxColumns:256,maxDataCells:65536});
  const invalid=detail=>{throw new Error('TABLE_CSV: '+detail);};
  const strictObject=(row,fields)=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>fields.includes(k));
  const label=value=>typeof value==='string'&&value.length>0&&value.length<=256&&value===value.trim()&&
    !/[\u0000-\u001f]/.test(value)&&!['__proto__','constructor','prototype'].includes(value);

  // CSV has no intrinsic dtype or unit. Do not interpret identifiers, status
  // strings, locale-specific separators or header suffixes as measurements.
  const digits=s=>s.split(/[Ee]/,1)[0].replace(/^[+-]/,'').replace('.','').replace(/^0+/,'').replace(/0+$/,'');
  function numeric(cell,record,column){
    if(cell==='')return NaN;
    const value=cell.length<=128?Number(cell):NaN;
    if(!Number.isFinite(value)||!/^[+-]?(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(cell)||
       Object.is(value,-0)||(Number.isInteger(value)&&!Number.isSafeInteger(value))||
       digits(cell)!==digits(String(value)))
      invalid('record '+record+', column '+column+' is not an unambiguous decimal; keep the column as string.');
    return value;
  }

  function read(ctx,payload){
    if(!strictObject(payload,['name','text','encoding','columns'])||typeof payload.text!=='string'||!payload.text||
       payload.text.length>limits.maxCodeUnits||payload.text.includes('\0'))
      invalid('provide complete CSV text (up to 1048576 code units), not a file path or preview.');
    const {name='table.csv',text,encoding='',columns:specs=[]}=payload;
    if(!label(name)||/[\\/:]/.test(name)||name==='.'||name==='..'||typeof encoding!=='string'||!/^[A-Za-z0-9._-]{0,64}$/.test(encoding))
      invalid('provide a display file name without a path and optional encoding.');
    if(!Array.isArray(specs)||specs.length>limits.maxColumns)invalid('columns must be an array of header declarations.');
    const declared=new Map();
    for(const spec of specs){
      if(!strictObject(spec,['header','dtype','key','unit'])||!label(spec.header)||declared.has(spec.header)||
         (spec.key!==undefined&&!label(spec.key))||(spec.unit!==undefined&&spec.unit!==''&&!label(spec.unit))||
         (spec.dtype!==undefined&&!['number','string'].includes(spec.dtype)))
        invalid('use distinct header declarations with optional key, unit and dtype (number or string).');
      declared.set(spec.header,spec);
    }
    let headers;
    const rows=ctx.io.csv.parseRows(text,(row,record)=>{
      if(!record){
        if(row.length>limits.maxColumns)invalid('expected up to 256 columns; split larger files.');
        headers=row;
        return null;
      }
      if(row.length!==headers.length)
        invalid('record '+(record+1)+' has a different column count; check the comma delimiter and quoting.');
      if(record*headers.length>limits.maxDataCells)invalid('expected up to 65536 data cells; split larger files.');
      return row;
    });
    if(!headers||!rows.length)invalid('expected a header and at least one record.');
    const D=ctx.data.model,artifactId=D.makeId('source-table');
    const columns=headers.map((header,i)=>{
      const {key=header,dtype='string',unit=''}=declared.get(header)||{};
      declared.delete(header);
      if(!label(header))invalid('column '+(i+1)+' has an invalid header.');
      const suffix=header.match(/\[([^[\]]+)\]$/);
      if(unit&&suffix&&suffix[1]!==unit)invalid('column '+(i+1)+' has conflicting bracketed and declared units.');
      return {key,name:header,dtype,unit,metadata:{sourceColumn:i+1},
        values:rows.map((row,r)=>dtype==='number'?numeric(row[i],r+2,i+1):row[i])};
    });
    if(declared.size)invalid('a declared column does not match any header; check the exact source names.');
    const source={name,encoding},parameters={columns:specs,delimiter:',',header:true};
    const artifact=D.createTable({id:artifactId,name,columns,source,rowIds:rows.map((_,r)=>'record:'+(r+2)),
      metadata:{importedSource:true,importerId:id,dataAssignments:[],sourceRowCount:rows.length},
      lineage:{role:'raw',producer:id,operation:'import'},
      provenance:[{type:'import',label:'CSV table import',providerId:id,pluginId:ctx.manifest.id,version,
        parameters,source,outputs:[artifactId]}]});
    // Kernel lookups accept name, key or model-generated id. Never bind a
    // header to a different column because one of those aliases is shared.
    const aliases=new Set();
    for(const column of artifact.columns){
      for(const alias of new Set([column.id,column.key,column.name])){
        if(aliases.has(alias))invalid('ambiguous header or key; use distinct column names.');
        aliases.add(alias);
      }
    }
    return {artifacts:[artifact]};
  }

  function register(ctx,hot=null){
    // DataFlow only. Do not register an automatic importer in the Import Workbench.
    ctx.data.flow.importers.register(id,{title:'CSV table (explicit schema)',version,extensions:['csv'],outputKinds:['data.table'],
      metadata:{defaultDtype:'string',defaultUnit:'',publishes:false,limits,
        payload:'{text, name?, encoding?, columns?: [{header, key?, dtype?: "number" | "string", unit?}]}',
        result:'One detached table in artifacts[0]. Review, then use data.artifacts.upsert to publish.'},
      run:payload=>hot?hot.run(read,ctx,payload):read(ctx,payload)});
  }
    function csvCell(D,value,column,single){const text=Number.isNaN(value)&&D.COLUMN_BUFFER_DTYPES.includes(column?.dtype)?'':String(value??'');if(single&&text==='')return '""';return /[",\n\r]/.test(text)?`"${text.replace(/"/g,'""')}"`:text;}
    function activeTableCsv(D,table){if(!table||table.kind!=='data.table')throw new Error('当前没有可导出的 DataTable。');const columns=Array.isArray(table.columns)?table.columns:[];if(!columns.length)throw new Error('当前 DataTable 没有列。');const rows=[columns.map(c=>csvCell(D,c.name||c.key||'column')).join(',')];for(let r=0;r<Number(table.rowCount||0);r++)rows.push(columns.map(c=>csvCell(D,c.values?.[r],c,columns.length===1)).join(','));return {table,text:rows.join('\n')};}
    async function exportTable(ctx,artifact){const {table,text}=activeTableCsv(ctx.data.model,artifact),stem=String(table.name||'').trim().replace(/[\\/:*?"<>|]+/g,'_').replace(/(?:\.csv)+$/i,'')||'data_table';const saved=await ctx.io.saveCsv(text,`${stem}.csv`);return reportCsvSave(ctx.status,saved);}
  function reportCsvSave(status,saved){
    // The desktop/web bridge can acknowledge the export without returning a
    // name. An Android document URI is opaque, not a display name.
    const path=typeof saved==='string'?saved:'';
    if(saved!==true&&!path.trim()){status.set('未导出 CSV。');return false;}
    const name=/^[a-z][\w+.-]*:\/\//i.test(path)?'':path.split(/[\\/]/).pop();
    status.set(`已导出 ${name||'CSV'}。`);
    return true;
  }
  window.DKDSPluginModules.define('builtin.data-center','table-csv',Object.freeze({register,exportTable}));
})();
