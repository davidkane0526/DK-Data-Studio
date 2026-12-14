(() => {
  if (window.DKDSKernel) return;

  const VERSION='1.0.0';
  const tools=new Map();
  let host={};
  const clone=value=>{if(value===undefined)return undefined;try{return structuredClone(value);}catch{try{return JSON.parse(JSON.stringify(value));}catch{return null;}}};
  const text=value=>String(value??'').trim();
  const jsonSchemaObject=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
  const toolName=id=>`dkds_${String(id||'').replace(/[^0-9A-Za-z]+/g,'_').replace(/^_+|_+$/g,'')}`.slice(0,64);
  const requireHost=name=>{const fn=host?.[name];if(typeof fn!=='function')throw new Error(`Studio kernel host method unavailable: ${name}`);return fn;};
  const finite=v=>Number.isFinite(Number(v));
  const sdkReference=async()=>{const ref=window.DKDSSdkAuthoringReference||await window.DKDSOptionalRuntime?.ensureSdkAuthoringReference?.();if(!ref)throw new Error('SDK Authoring Reference is unavailable.');return ref;};

  function register(spec={}){
    const id=text(spec.id);if(!id)throw new Error('Kernel tool id is required.');
    if(tools.has(id))throw new Error(`Kernel tool already registered: ${id}`);
    const row=Object.freeze({
      id,mcpName:text(spec.mcpName)||toolName(id),domain:text(spec.domain)||id.split('.')[0]||'core',
      title:text(spec.title)||id,description:text(spec.description)||'',version:text(spec.version)||'1.0.0',
      readOnly:spec.readOnly===true,destructive:spec.destructive===true,network:spec.network===true,filesystem:spec.filesystem===true,
      pluginAuthoring:spec.pluginAuthoring===true,inputSchema:clone(spec.inputSchema||jsonSchemaObject()),
      handler:typeof spec.handler==='function'?spec.handler:null
    });
    if(!row.handler)throw new Error(`Kernel tool ${id} requires handler().`);
    tools.set(id,row);return descriptor(row);
  }
  function descriptor(row){return {id:row.id,mcpName:row.mcpName,domain:row.domain,title:row.title,description:row.description,version:row.version,readOnly:row.readOnly,destructive:row.destructive,network:row.network,filesystem:row.filesystem,pluginAuthoring:row.pluginAuthoring,inputSchema:clone(row.inputSchema)};}
  const workflowProxy=()=>window.DKDSCapabilities?.localProxy?.('studio.workflow');
  const workflowTools=()=>(workflowProxy()?.tools?.()||[]).map(tool=>({
    ...tool,domain:'studio',title:tool.id,mcpName:tool.id.replaceAll('.','_'),destructive:!tool.readOnly
  }));
  // While a measurement plugin is present, automation may install and enable plugins, but may not go
  // around its authorization: no raw capability calls, no removing or disabling plugins.
  const GUARDED=['core.capabilities.invoke','plugin.uninstall','runtime.automation.run'];
  const automationAllows=(id,args)=>!workflowProxy()||!(GUARDED.includes(id)||id==='plugin.enable'&&args?.enabled===false);
  const guide=()=>workflowProxy()?.guide?.()||'';
  const automationSource=source=>['ai-agent','mcp'].includes(source);
  function list(query={}){const q=typeof query==='string'?{domain:query}:query||{};return [...tools.values(),...workflowTools()].filter(row=>(!q.domain||row.domain===q.domain)&&(!q.readOnly||row.readOnly)&&(!q.id||row.id===q.id)).map(descriptor).sort((a,b)=>a.domain.localeCompare(b.domain)||a.id.localeCompare(b.id));}
  function get(id){const row=tools.get(text(id))||workflowTools().find(item=>item.id===id);return row?descriptor(row):null;}
  const workflowOwner=Symbol();
  async function call(id,args={},context={}){
    const name=text(id),source=String(context?.source||''),automated=automationSource(source);
    if(source==='ai-agent'&&context.projectToken&&workflowProxy()?.scopeMatches?.(context.projectToken)!==true)
      throw Object.assign(new Error('工程上下文已切换。请返回原工程后重新继续 AI 对话。'),name==='workflow.run'?{name:'AbortError',code:'WORKFLOW_PROJECT_CHANGED'}:{});
    if(name==='workflow.run'&&!context[workflowOwner]){
      // Bind before UI delays. Standalone hosts need a stable Store.
      const owner=host,scope=owner.captureWorkflowScope?.(),store=scope?null:owner.artifacts?.();
      const current=()=>owner===host&&(scope?scope.current():!owner.projectList&&store&&owner.artifacts()===store);
      context={...context,[workflowOwner]:{...scope,current}};
    }
    const commandId=name==='commands.run'?String(args.id||''):name;
    if(automated&&!context.aiPresence&&window.DKDSAiPresence){
      const row=workflowTools().find(item=>item.id===commandId)||tools.get(commandId);
      return window.DKDSAiPresence.run(name,args||{},row?.readOnly===true,()=>call(id,args,{...context,aiPresence:true}));
    }
    if(workflowTools().some(item=>item.id===commandId)){
      const payload=name==='commands.run'?args.payload:args;
      return window.DKDSPlugins.commands.run(commandId,clone(payload)||{}, {source:automated?'studio-'+source:source||'script'});
    }
    if(automated&&!automationAllows(name,args))
      throw new Error('测量插件运行时，AI 不能使用此功能。请使用测量插件提供的工具。');
const row=tools.get(text(id));if(!row)throw new Error(`Studio kernel tool not found: ${id}`);
    // Deny before errors can echo argument names. Validate direct plots too.
    if(row.handler===denyRead)return row.handler();
    if(automated||name==='plot.render')checkArguments(row,args||{});
    return await row.handler(clone(args)||{},context||{},row);}
  function checkArguments(row,args){
    const schema=row.inputSchema||{},known=Object.keys(schema.properties||{});
    const unknown=schema.additionalProperties===false?Object.keys(args).filter(key=>!known.includes(key)):[];
    const missing=(schema.required||[]).filter(key=>args[key]===undefined||args[key]===null||args[key]==='');
    if(unknown.length||missing.length)throw new Error(`${row.id}: `+[unknown.length?`unknown argument ${unknown.join(', ')}`:'',missing.length?`missing ${missing.join(', ')}`:''].filter(Boolean).join('; ')+(known.length?` (arguments: ${known.join(', ')})`:''));
  }
  function describe(){const rows=list();const domains={};for(const row of rows)domains[row.domain]=(domains[row.domain]||0)+1;return {name:'DK Data Studio Kernel',version:VERSION,toolCount:rows.length,domains,capabilityRuntime:window.DKDSCapabilities?.version||'',dataModelVersion:window.DKDSData?.STORE_VERSION||'',pluginApiVersion:window.DKDSPlugins?.API_VERSION||'1.19.0',accessModel:'full-kernel-capability-registry',note:'AI Agent and MCP share this registry; raw data is fetched on demand rather than copied into the initial model context.'};}

  function numericStats(values=[]){
    const rows=(values||[]).map(Number).filter(Number.isFinite);if(!rows.length)return {count:0,finite:0,min:null,max:null,mean:null,median:null,std:null};
    let sum=0,min=Infinity,max=-Infinity;for(const v of rows){sum+=v;if(v<min)min=v;if(v>max)max=v;}const mean=sum/rows.length,sorted=[...rows].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2),median=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;let variance=0;for(const v of rows)variance+=(v-mean)**2;variance/=Math.max(1,rows.length-1);return {count:values.length,finite:rows.length,min,max,mean,median,std:Math.sqrt(variance)};
  }
  function artifactPreview(artifact,limit=40){
    const max=Math.max(1,Math.min(500,Number(limit)||40));if(!artifact)return null;
    if(artifact.kind==='data.table'){
      const cols=(artifact.columns||[]).map(c=>({key:c.key,name:c.name,unit:c.unit||'',role:c.role||'',dtype:c.dtype||'',tags:window.DKDSData?.columnDataTags?.(c)||[]}));
      const rows=[];for(let i=0;i<Math.min(max,Number(artifact.rowCount)||0);i++){const row={};for(const c of artifact.columns||[])row[c.key]=c.values?.[i]??null;rows.push(row);}return {id:artifact.id,kind:artifact.kind,name:artifact.name,semanticType:artifact.semanticType||'',rowCount:artifact.rowCount,columns:cols,rows,truncated:Number(artifact.rowCount||0)>rows.length};
    }
    if(['data.series','data.sweep','data.transform'].includes(artifact.kind))return {id:artifact.id,kind:artifact.kind,name:artifact.name,semanticType:artifact.semanticType||'',xName:artifact.xName||'',xUnit:artifact.xUnit||'',yName:artifact.yName||'',yUnit:artifact.yUnit||'',length:artifact.length||artifact.x?.length||0,points:(artifact.x||[]).slice(0,max).map((x,i)=>({x,y:artifact.y?.[i]??null})),truncated:(artifact.x?.length||0)>max};
    if(artifact.kind==='result.matrix')return {id:artifact.id,kind:artifact.kind,name:artifact.name,semanticType:artifact.semanticType||'',x:(artifact.x||[]).slice(0,max),y:(artifact.y||[]).slice(0,max),z:(artifact.z||[]).slice(0,Math.min(max,artifact.z?.length||0)).map(row=>(row||[]).slice(0,max)),shape:[artifact.y?.length||artifact.z?.length||0,artifact.x?.length||artifact.z?.[0]?.length||0],truncated:(artifact.x?.length||0)>max||(artifact.y?.length||0)>max};
    return clone(artifact);
  }
  function artifactPreviewFromStore(artifacts,id,limit=40){
    const max=Math.max(1,Math.min(500,Number(limit)||40)),metadata=(artifacts.listMetadata?.({id,includeTransient:true})||[]).find(row=>String(row?.id)===String(id));
    if(metadata?.kind==='data.table'){
      const columns=artifacts.columnMetadata?.(id)||metadata.columns||[],ranges=columns.map(column=>artifacts.readColumnRange?.(id,column.id,{start:0,limit:max}));
      const rows=[];for(let index=0;index<Math.min(max,Number(metadata.rowCount)||0);index++){const row={};for(let c=0;c<columns.length;c++)row[columns[c].key]=ranges[c]?.values?.[index]??null;rows.push(row);}
      return {id:metadata.id,kind:metadata.kind,name:metadata.name,semanticType:metadata.semanticType||'',rowCount:metadata.rowCount,columns:columns.map(column=>({key:column.key,name:column.name,unit:column.unit||'',role:column.role||'',dtype:column.dtype||'',bufferRevision:Number(column.bufferRevision)||0,tags:window.DKDSData?.columnDataTags?.(column)||[]})),rows,truncated:Number(metadata.rowCount||0)>rows.length,artifactRevision:metadata.artifactRevision};
    }
    return artifactPreview(artifacts.get(id),max);
  }
  function plotTracesFromArtifacts({artifactIds:ids=[],traces,x,ys=[]}){
    if(!Array.isArray(ys)||!Array.isArray(ids))throw new Error('Expected ID and Y column lists.');
    const select=x!==undefined||ys.length;
    if(Array.isArray(traces)&&traces.length){
      if(select)throw new Error('Specify traces or columns.');
      return traces;
    }
    const store=requireHost('artifacts')(),out=[];
    const line=(name,x=[],y=[])=>out.push({name,x:[...x],y:[...y],type:'scatter',mode:'lines'});
    let table=false;
    for(const id of ids){
      const a=store.get(id),name=a?.name||id;
      if(select&&!a)throw new Error('Missing column source.');
      if(a?.kind==='data.table'){
        table=true;
        const cols=a.columns,resolve=k=>resolveColumn(cols,k,true);
        const axis=x===undefined?cols[0]:resolve(x),want=new Set(ys.map(resolve));
        if(want.has(axis))throw new Error('X and Y columns overlap.');
        for(const c of cols)if(c!==axis&&(!want.size||want.has(c)))line(name+' · '+(c.name||c.key),axis.values,c.values);
      }else if(['data.series','data.sweep','data.transform'].includes(a?.kind))line(name,a.x,a.y);
      else if(a?.kind==='result.matrix')out.push(clone({name,x:a.x,y:a.y,z:a.z,type:'heatmap'}));
    }
    if(select&&!table)throw new Error('Columns require a table.');
    return out;
  }
  function artifactStats(artifact){
    if(!artifact)return null;
    if(artifact.kind==='data.table')return {id:artifact.id,kind:artifact.kind,name:artifact.name,rowCount:artifact.rowCount,columns:(artifact.columns||[]).map(c=>({key:c.key,name:c.name,unit:c.unit||'',role:c.role||'',stats:numericStats(c.values||[])}))};
    if(['data.series','data.sweep','data.transform'].includes(artifact.kind))return {id:artifact.id,kind:artifact.kind,name:artifact.name,x:numericStats(artifact.x||[]),y:numericStats(artifact.y||[])};
    if(artifact.kind==='result.matrix'){const flat=(artifact.z||[]).flat();return {id:artifact.id,kind:artifact.kind,name:artifact.name,shape:[artifact.z?.length||0,artifact.z?.[0]?.length||0],z:numericStats(flat)};}
    return {id:artifact.id,kind:artifact.kind,name:artifact.name};
  }
  function resolveColumn(columns,ref,exact){
    const key=exact?ref:text(ref),found=columns.filter(c=>c.key===key||c.id===key||c.name===key);
    if(found.length!==1)throw new Error('Unknown or ambiguous column: '+key);
    return found[0];
  }
  function formulaTable(table,item,providerId){
    const result=window.DKDSFormula?.deriveColumn?.(table,{...item,providerId,pluginId:'core',version:VERSION});
    if(!result?.table)throw new Error('Formula derivation failed.');
    // Empty selections and short-circuit expressions may not have evaluated every reference.
    result.references.forEach(ref=>resolveColumn(table.columns,ref));
    return result;
  }
  function cleanTable(table,args){
    const D=window.DKDSData,providerId='core.kernel.data-clean';
    let columns=table.columns;
    const resolve=ref=>resolveColumn(columns,ref);
    const select=args.selectColumns||[],rename=args.renameColumns||{};
    if(select.length){const wanted=new Set(select.map(resolve));columns=columns.filter(c=>wanted.has(c));}
    const names=new Map(Object.entries(rename).map(([k,v])=>[resolve(k),text(v)]));
    if(names.size){
      columns=columns.map(c=>names.has(c)?{...c,key:names.get(c),name:names.get(c)}:c);
      for(const name of names.values()){if(!name)throw new Error('Missing column name.');resolve(name);}
    }
    let indices=Array.from({length:table.rowCount},(_,i)=>i);
    const drop=args.dropNonFinite===true?columns.map(c=>c.key):args.dropNonFinite||[];
    if(drop.length){const checked=drop.map(resolve);indices=indices.filter(i=>checked.every(c=>Number.isFinite(Number(c.values[i]))));}
    const filterFormula=text(args.filterFormula);
    if(filterFormula){
      const compiled=window.DKDSFormula.compile(filterFormula,{columns});
      compiled.references.forEach(resolve);
      indices=indices.filter(i=>!!compiled.evaluate(i));
    }
    const dedupe=args.deduplicateBy||[];
    if(dedupe.length){
      const keys=dedupe.map(resolve),seen=new Set();
      indices=indices.filter(i=>{const token=JSON.stringify(keys.map(c=>c.values[i]));if(seen.has(token))return false;seen.add(token);return true;});
    }
    const sortRows=Array.isArray(args.sortBy)?args.sortBy:args.sortBy?[args.sortBy]:[];
    if(sortRows.length){
      const rules=sortRows.map(r=>({c:resolve(r.column||r.key),dir:text(r.direction).toLowerCase()==='desc'?-1:1}));
      indices.sort((ia,ib)=>{
        for(const {c,dir} of rules){
          const a=c.values[ia],b=c.values[ib];
          if(a==b)continue;if(a==null)return 1;if(b==null)return -1;
          return (Number.isFinite(Number(a))&&Number.isFinite(Number(b))?Number(a)-Number(b):String(a).localeCompare(String(b)))*dir;
        }
        return ia-ib;
      });
    }
    const cleaning={dropNonFinite:drop,filterFormula,deduplicateBy:dedupe,sortBy:sortRows,selectColumns:select,renameColumns:rename};
    const out=D.createTable({id:text(args.outputId)||D.makeId('agent-clean'),name:text(args.name)||table.name+' · cleaned',
      semanticType:table.semanticType,tags:table.tags,source:table.source,metadata:{...table.metadata,cleaning},
      columns:columns.map(c=>({...c,values:indices.map(i=>c.values[i])})),rowCount:indices.length,
      rowIds:(table.rowIds||indices.some((i,j)=>i!==j))?indices.map(i=>D.rowId(table,i)):[],
      lineage:{parents:[table.id],role:'derived',producer:providerId,operation:'clean'},
      provenance:[...table.provenance,{type:'clean',providerId,pluginId:'core',version:VERSION,parameters:cleaning}]});
    // Formula intermediates never enter the store. Keep one published identity and ordered steps.
    for(const item of args.deriveColumns||[]){
      const result=formulaTable(out,item,providerId);
      result.column.id='col:'+D.hashString(out.id+':'+result.column.key);
      out.columns=result.table.columns;
      out.provenance.push(result.table.provenance.at(-1));
    }
    return out;
  }
  function deriveTable(args,clean){
    const store=requireHost('artifacts')(),artifactRevision=store.artifactRevision(args.id);
    if(args.artifactRevision!==undefined&&args.artifactRevision!==artifactRevision)throw new Error('Artifact revision changed: '+args.id);
    if(clean&&text(args.outputId)){
      const id=text(args.outputId),target=store.listMetadata?store.listMetadata({id})[0]:store.get(id);
      const lineage=target?.lineage;
      if(target&&(target.id===args.id||target.kind!=='data.table'||target.metadata.importedSource||
        lineage?.producer!=='core.kernel.data-clean'||lineage.parents.length!==1||lineage.parents[0]!==args.id)){
        throw new Error('Output ID already in use: '+id);
      }
    }
    const table=store.get(args.id);
    if(table?.kind!=='data.table')throw new Error('Expected a data.table artifact.');
    const input={artifactId:table.id,artifactRevision,fingerprint:store.fingerprint(table.id)};
    const out=clean?cleanTable(table,args):formulaTable(table,args,'core.kernel.formula').table;
    Object.assign(out.metadata,{agentGenerated:true,importedSource:false,derivedFrom:table.id});
    out.lineage.metadata.input=input;
    for(const step of out.provenance.slice(table.provenance.length)){
      step.inputs=[table.id];step.outputs=[out.id];step.environment.input=input;
    }
    return requireHost('artifactUpsert')(out,clean?args.label||'AI 清洗 · '+table.name:'AI 公式列 · '+args.name);
  }

  register({id:'kernel.describe',domain:'kernel',title:'Describe kernel',description:'Describe the full Studio kernel interface shared by AI Agent and MCP.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>describe()});
  register({id:'kernel.tools.list',domain:'kernel',title:'List kernel tools',description:'List callable kernel tools and JSON schemas.',readOnly:true,inputSchema:jsonSchemaObject({domain:{type:'string'}}),handler:args=>list(args)});
  register({id:'ai.provider.capabilities',domain:'ai',title:'Inspect AI adapter capabilities',readOnly:true,
    description:'Offline adapter preflight. Omit arguments to list preset IDs and feature names. Pass presetId and requires to check local wiring, never service availability or authorization.',
    inputSchema:jsonSchemaObject({presetId:{type:'string'},requires:{type:'array',items:{type:'string'}}}),
    handler:args=>window.DKDSConnectivity?.agent?.capabilities?.(args)??{status:'unavailable',scope:'local-adapter',serviceStatus:'unverified'}});
  register({id:'core.capabilities.list',domain:'core',title:'List Core capabilities',description:'List all registered local and plugin capabilities, including methods exposed by plugins.',readOnly:true,inputSchema:jsonSchemaObject({kind:{type:'string'},owner:{type:'string'},method:{type:'string'}}),handler:args=>window.DKDSCapabilities?.list?.(args)||[]});
  register({id:'core.capabilities.get',domain:'core',title:'Get Core capability',description:'Inspect one Core/plugin capability descriptor.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>window.DKDSCapabilities?.get?.(args.id)||null});
  register({id:'core.capabilities.invoke',domain:'core',title:'Invoke Core capability',description:'Deep generic bridge into any registered Core or plugin capability method. This is the broadest stable kernel escape hatch.',inputSchema:jsonSchemaObject({id:{type:'string'},method:{type:'string'},args:{type:'array'}},['id','method']),handler:args=>window.DKDSCapabilities?.invoke?.(args.id,args.method,...(Array.isArray(args.args)?args.args:[]))});

  register({id:'project.snapshot',domain:'project',title:'Project snapshot',description:'Read current project/navigation/history state.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('projectSnapshot')()});
  register({id:'project.list',domain:'project',title:'List projects',description:'List open Studio projects.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('projectList')()});
  register({id:'project.switch',domain:'project',title:'Switch project',description:'Switch active project by id.',inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>requireHost('projectSwitch')(args.id)});
  register({id:'project.new',domain:'project',title:'New project',description:'Create a new Studio project.',inputSchema:jsonSchemaObject({title:{type:'string'}}),handler:args=>requireHost('projectNew')(args)});
  register({id:'project.open',domain:'project',title:'Open project',description:'Open a Studio project using the host picker.',filesystem:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('projectOpen')()});
  register({id:'project.save',domain:'project',title:'Save project',description:'Save the current Studio project.',filesystem:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('projectSave')()});

  register({id:'ui.activities.list',domain:'ui',title:'List activities',description:'List registered Studio activities/workspaces and the active activity.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>({active:String(window.DKDSPlugins?.activities?.active?.()||''),items:window.DKDSPlugins?.activities?.list?.()||[]})});
  register({id:'ui.activity.activate',domain:'ui',title:'Activate activity',description:'Activate a Studio activity/workspace by id.',inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>window.DKDSPlugins?.activities?.activateEmbedded?.(args.id,{invoke:true})});
  register({id:'ui.actions.list',domain:'ui',title:'List UI actions',description:'List Core/SDK actions exposed by the active or requested activity.',readOnly:true,inputSchema:jsonSchemaObject({activityId:{type:'string'}}),handler:args=>window.DKDSUI?.actions?.list?.(args.activityId||window.DKDSPlugins?.activities?.active?.()||'')||[]});
  register({id:'ui.action.invoke',domain:'ui',title:'Invoke UI action',description:'Invoke a registered Core/SDK action or action item.',inputSchema:jsonSchemaObject({activityId:{type:'string'},id:{type:'string'},itemId:{type:'string'}},['id']),handler:args=>window.DKDSUI?.actions?.invoke?.(args.activityId||window.DKDSPlugins?.activities?.active?.()||'',args.id,args.itemId||'')});
  register({id:'ui.surfaces.list',domain:'ui',title:'List UI surfaces',description:'List navigation/surface actions for the active or requested activity.',readOnly:true,inputSchema:jsonSchemaObject({activityId:{type:'string'}}),handler:args=>window.DKDSUI?.workspaces?.actions?.(args.activityId||window.DKDSPlugins?.activities?.active?.()||'')||[]});
  register({id:'ui.surface.invoke',domain:'ui',title:'Invoke UI surface',description:'Open or switch a registered Core/SDK surface.',inputSchema:jsonSchemaObject({activityId:{type:'string'},id:{type:'string'}},['id']),handler:args=>window.DKDSUI?.workspaces?.invoke?.(args.activityId||window.DKDSPlugins?.activities?.active?.()||'',args.id)});

  register({id:'commands.list',domain:'commands',title:'List domain commands',description:'List validated plugin/Core commands available through the same execution path used by Studio UI.',readOnly:true,inputSchema:jsonSchemaObject({domain:{type:'string'}}),handler:args=>(window.DKDSPlugins?.commands?.list?.()||[]).filter(row=>!args.domain||row.domain===args.domain)});
  register({id:'commands.get',domain:'commands',title:'Describe domain command',description:'Describe one validated command, including schema and replay policy.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>window.DKDSPlugins?.commands?.get?.(args.id)||null});
  register({id:'commands.run',domain:'commands',title:'Run domain command',description:'Execute a registered command through the same validated path used by UI actions and record its provenance.',destructive:true,inputSchema:jsonSchemaObject({id:{type:'string'},payload:{type:'object'}},['id']),handler:(args,context)=>window.DKDSPlugins?.commands?.run?.(args.id,args.payload||{},{source:String(context?.source||'script')})});
  register({id:'commands.history',domain:'commands',title:'List command execution history',description:'Read bounded provenance records for validated command executions.',readOnly:true,inputSchema:jsonSchemaObject({commandId:{type:'string'},status:{type:'string'},source:{type:'string'},limit:{type:'integer',minimum:1,maximum:256}}),handler:args=>window.DKDSPlugins?.commands?.history?.(args)||[]});
  register({id:'commands.replay',domain:'commands',title:'Replay domain command',description:'Replay a command record only when the command still permits replay and input Artifact revisions still match.',destructive:true,inputSchema:jsonSchemaObject({executionId:{type:'string'},requireRevisions:{type:'boolean'}},['executionId']),handler:(args,context)=>window.DKDSPlugins?.commands?.replay?.(args.executionId,{source:String(context?.source||'script'),requireRevisions:args.requireRevisions!==false})});
  register({id:'selection.data_types.list',domain:'selection',title:'List selection data types',description:'List typed selection/data contracts registered by Core and plugins.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>window.DKDSUI?.dataTypes?.list?.()||[]});
  register({id:'selection.data_types.describe',domain:'selection',title:'Describe selection type',description:'Inspect one registered typed selection/data contract.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>window.DKDSUI?.dataTypes?.get?.(args.id)||null});

  register({id:'history.state',domain:'history',title:'History state',description:'Read undo/redo history state.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('historyState')()});
  register({id:'history.undo',domain:'history',title:'Undo',description:'Undo the latest Studio operation.',inputSchema:jsonSchemaObject(),handler:()=>requireHost('historyUndo')()});
  register({id:'history.redo',domain:'history',title:'Redo',description:'Redo the latest Studio operation.',inputSchema:jsonSchemaObject(),handler:()=>requireHost('historyRedo')()});

  register({id:'data.artifacts.list',domain:'data',title:'List data artifacts',description:'List metadata-only canonical Artifact descriptors without copying numeric payload arrays or full provenance steps.',readOnly:true,inputSchema:jsonSchemaObject({kind:{type:'string'},includeTransient:{type:'boolean'},parent:{type:'string'}}),handler:args=>requireHost('artifacts')().listMetadata?.(args)||[]});
  register({id:'data.artifacts.get',domain:'data',title:'Get data artifact',description:'Read a complete canonical data artifact. Prefer metadata, preview or bounded column ranges for large data.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>requireHost('artifacts')().get(args.id)});
  register({id:'data.artifacts.columns',domain:'data',title:'List table columns',description:'Enumerate lightweight DataTable column metadata without copying column values.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>requireHost('artifacts')().columnMetadata?.(args.id)||null});
  register({id:'data.artifacts.column-range',domain:'data',title:'Read column range',description:'Read an explicit bounded DataTable column slice. limit is required and capped by Core at 65536 values.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'},column:{oneOf:[{type:'string'},{type:'integer',minimum:0}]},start:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:65536}},['id','column','limit']),handler:args=>requireHost('artifacts')().readColumnRange?.(args.id,args.column,{start:args.start??0,limit:args.limit})||null});
  register({id:'data.artifacts.preview',domain:'data',title:'Preview data artifact',description:'Read bounded rows/points/matrix values for AI analysis without truncating project storage. DataTable preview uses bounded column ranges.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'},limit:{type:'integer',minimum:1,maximum:500}},['id']),handler:args=>artifactPreviewFromStore(requireHost('artifacts')(),args.id,args.limit)});
  register({id:'data.artifacts.stats',domain:'data',title:'Data statistics',description:'Compute finite descriptive statistics for a table, curve or matrix artifact.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>artifactStats(requireHost('artifacts')().get(args.id))});
  register({id:'data.artifacts.lineage',domain:'data',title:'Data lineage',description:'Read artifact parents, children, ancestors and descendants.',readOnly:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>requireHost('artifacts')().lineage(args.id)});
  register({id:'data.artifacts.upsert',domain:'data',title:'Upsert data artifact',description:'Create or replace a canonical Studio artifact and record project history.',destructive:true,inputSchema:jsonSchemaObject({artifact:{type:'object'},label:{type:'string'}},['artifact']),handler:args=>requireHost('artifactUpsert')(args.artifact,args.label||'AI 修改数据对象')});
  register({id:'data.artifacts.remove',domain:'data',title:'Remove data artifact',description:'Remove an artifact and record undo/redo history.',destructive:true,inputSchema:jsonSchemaObject({id:{type:'string'},label:{type:'string'}},['id']),handler:args=>requireHost('artifactRemove')(args.id,args.label||'AI 删除数据对象')});
  register({id:'data.flows.list',domain:'data',title:'List data-flow providers',description:'List plugin/Core importers, exporters, transformers or analyzers registered in the shared DataFlow runtime.',readOnly:true,inputSchema:jsonSchemaObject({kind:{type:'string',enum:['importer','exporter','transformer','analyzer']},owner:{type:'string'},inputKind:{type:'string'},outputKind:{type:'string'}},['kind']),handler:args=>(window.DKDSDataFlow?.list?.(args.kind,args)||[]).map(row=>({id:row.id,kind:row.kind,owner:row.owner,version:row.version,title:row.title,inputKinds:[...(row.inputKinds||[])],outputKinds:[...(row.outputKinds||[])],extensions:[...(row.extensions||[])],parameterSchema:clone(row.parameterSchema),metadata:clone(row.metadata)}))});
  register({id:'data.flows.run',domain:'data',title:'Run data-flow provider',description:'Run a registered importer, exporter, transformer or analyzer. This exposes plugin-provided data pipelines directly to AI/MCP.',destructive:true,inputSchema:jsonSchemaObject({kind:{type:'string',enum:['importer','exporter','transformer','analyzer']},id:{type:'string'},payload:{},context:{type:'object'}},['kind','id']),handler:args=>window.DKDSDataFlow?.run?.(args.kind,args.id,clone(args.payload),{source:'studio-kernel',...(args.context||{})})});
  register({id:'data.clean.table',domain:'data',title:'Clean table',description:'Create a derived cleaned table: select/rename columns, drop non-finite rows, filter by formula, deduplicate, sort and derive formula columns.',destructive:true,inputSchema:jsonSchemaObject({id:{type:'string'},artifactRevision:{type:'integer',minimum:1},outputId:{type:'string'},name:{type:'string'},selectColumns:{type:'array',items:{type:'string'}},renameColumns:{type:'object'},dropNonFinite:{oneOf:[{type:'boolean'},{type:'array',items:{type:'string'}}]},filterFormula:{type:'string'},deduplicateBy:{type:'array',items:{type:'string'}},sortBy:{type:'array',items:{type:'object',properties:{column:{type:'string'},direction:{type:'string',enum:['asc','desc']}},required:['column']}},deriveColumns:{type:'array',items:{type:'object'}}},['id']),handler:args=>deriveTable(args,true)});
  register({id:'data.formula.derive',domain:'data',title:'Derive formula column',description:'Derive one numeric column with the Studio formula engine and publish a new table artifact.',destructive:true,inputSchema:jsonSchemaObject({id:{type:'string'},artifactRevision:{type:'integer',minimum:1},name:{type:'string'},key:{type:'string'},formula:{type:'string'},unit:{type:'string'},role:{type:'string'},replace:{type:'boolean'}},['id','name','formula']),handler:args=>deriveTable(args,false)});

  register({id:'transform.list',domain:'transform',title:'List scientific transforms',description:'List canonical scientific transforms and their semantic output types.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>window.DKDSScientificTransforms?.list?.()||[]});
  register({id:'transform.run.curve',domain:'transform',title:'Run curve transform',description:'Run a canonical scientific transform on a curve/sweep artifact and optionally publish the result.',inputSchema:jsonSchemaObject({transformId:{type:'string'},artifactId:{type:'string'},parameters:{type:'object'},publish:{type:'boolean'},outputId:{type:'string'},name:{type:'string'}},['transformId','artifactId']),handler:args=>{const input=requireHost('artifacts')().get(args.artifactId);if(!input)throw new Error(`Artifact not found: ${args.artifactId}`);const value=window.DKDSScientificTransforms?.runCurve?.(args.transformId,input,{parameters:args.parameters||{}});if(args.publish===false)return value;const row=window.DKDSScientificTransforms?.resolve?.(args.transformId);const x=(value?.points||[]).map(p=>p.v),y=(value?.points||[]).map(p=>p.y);const artifact=window.DKDSData?.createTransform?.({id:text(args.outputId)||window.DKDSData.makeId(`transform-${args.transformId}`),name:text(args.name)||`${input.name||input.id} · ${value?.label||args.transformId}`,semanticType:value?.semanticType||row?.outputType||'',x,y,xName:input.xName||'X',yName:value?.label||row?.title||args.transformId,xUnit:input.xUnit||'',yUnit:value?.unit||row?.unit||'',transform:args.transformId,parameters:clone(args.parameters||{}),lineage:{parents:[input.id],relation:'transform'}});return requireHost('artifactUpsert')(artifact,`AI 变换 · ${value?.label||args.transformId}`);}});
  register({id:'transform.run.scalar_field',domain:'transform',title:'Run scalar-field transform',description:'Run a canonical scientific transform across sweeps and optionally publish a matrix artifact.',inputSchema:jsonSchemaObject({transformId:{type:'string'},artifactIds:{type:'array',items:{type:'string'}},options:{type:'object'},publish:{type:'boolean'},outputId:{type:'string'},name:{type:'string'}},['transformId','artifactIds']),handler:args=>{const inputs=(args.artifactIds||[]).map(id=>requireHost('artifacts')().get(id)).filter(Boolean);const value=window.DKDSScientificTransforms?.runScalarField?.(args.transformId,inputs,args.options||{});if(args.publish===false)return value;const row=window.DKDSScientificTransforms?.resolve?.(args.transformId);const artifact=window.DKDSData?.createMatrix?.({id:text(args.outputId)||window.DKDSData.makeId(`field-${args.transformId}`),name:text(args.name)||value?.label||row?.title||args.transformId,semanticType:value?.semanticType||row?.fieldType||'science.scalar-field',x:value?.targets||[],y:value?.vgs||[],z:value?.matrix||[],xName:'Vd',yName:'Vg',valueName:value?.label||args.transformId,xUnit:'V',yUnit:'V',valueUnit:value?.unit||row?.unit||'',parameters:clone(args.options||{}),lineage:{parents:inputs.map(a=>a.id),relation:'transform'}});return requireHost('artifactUpsert')(artifact,`AI 场变换 · ${value?.label||args.transformId}`);}});

  register({id:'workflow.providers.list',domain:'workflow',title:'List workflow providers',description:'List processors, analyzers or chart providers registered by Core/plugins.',readOnly:true,inputSchema:jsonSchemaObject({type:{type:'string',enum:['processor','analyzer','chart']}},['type']),handler:args=>(window.DKDSWorkflow?.listProviders?.(args.type)||[]).map(row=>({id:row.id,name:row.name||row.id,description:row.description||'',version:row.version||'',inputKinds:row.inputKinds||[],outputKinds:row.outputKinds||[],parameterSchema:clone(row.parameterSchema||{})}))});
  register({id:'workflow.run',domain:'workflow',title:'Run scientific workflow',description:'Run a typed Core workflow/recipe against canonical artifacts.',destructive:true,inputSchema:jsonSchemaObject({recipe:{type:'object'},inputArtifactIds:{type:'object'},parameters:{type:'object'}},['recipe']),handler:async(args,context)=>{
    const scope=context[workflowOwner],label='AI Workflow · '+(args.recipe?.name||args.recipe?.id||'workflow');
    let published=[];
    const publish=(rows,check)=>{
      published=rows.map(a=>a.id);
      if(scope.publish)return scope.publish(rows,label,check);
      return (async()=>{for(const a of rows){check(a.id);await requireHost('artifactUpsert')(a,label);}})();
    };
    const result=await window.DKDSWorkflow.run(args.recipe,{parameters:args.parameters||{},context:{source:'kernel'},signal:context.signal},
      {scope,publish,artifacts:requireHost('artifacts'),ids:args.inputArtifactIds});
    return {executionId:result.id,outputs:result.outputs,published};
  }});

  register({id:'plot.inspect',domain:'plot',title:'Inspect rendered plots',description:'Read D3 plot traces/layout currently rendered by Studio so an Agent can reason about visible data graphics.',readOnly:true,inputSchema:jsonSchemaObject({limit:{type:'integer',minimum:1,maximum:50}}),handler:args=>requireHost('plotInspect')(args)});
  register({id:'plot.render',domain:'plot',title:'Render plot',description:'D3: unique x/ys by key, name or ID. For groups use traces instead.',destructive:false,inputSchema:jsonSchemaObject({title:{type:'string'},artifactIds:{type:'array',items:{type:'string'}},x:{type:'string'},ys:{type:'array',items:{type:'string'}},traces:{type:'array',items:{type:'object'}},layout:{type:'object'} }),handler:args=>requireHost('plotRender')({...args,traces:plotTracesFromArtifacts(args)})});
  register({id:'plot.close',domain:'plot',title:'Close AI plot',description:'Close the Core-owned AI Plot surface.',inputSchema:jsonSchemaObject(),handler:()=>requireHost('plotClose')()});

  register({id:'sdk.authoring.describe',domain:'sdk',title:'Describe SDK authoring reference',description:'Describe the packaged machine-readable SDK/Plugin API authoring corpus available to AI Agent and MCP.',readOnly:true,pluginAuthoring:true,inputSchema:jsonSchemaObject(),handler:async()=>(await sdkReference()).describe()});
  register({id:'sdk.authoring.files.list',domain:'sdk',title:'List SDK authoring files',description:'List packaged SDK contracts, schemas, TypeScript definitions, guides and plugin templates.',readOnly:true,pluginAuthoring:true,inputSchema:jsonSchemaObject({prefix:{type:'string'},category:{type:'string',enum:['sdk','guide','template']}}),handler:async args=>(await sdkReference()).list(args)});
  register({id:'sdk.authoring.read',domain:'sdk',title:'Read SDK authoring file',description:'Read exact lines from a packaged SDK contract, schema, API definition, guide or plugin template. Use this before generating non-trivial plugin code.',readOnly:true,pluginAuthoring:true,inputSchema:jsonSchemaObject({path:{type:'string'},startLine:{type:'integer',minimum:1},endLine:{type:'integer',minimum:1},maxChars:{type:'integer',minimum:256,maximum:500000}},['path']),handler:async args=>(await sdkReference()).read(args.path,args)});
  register({id:'sdk.authoring.search',domain:'sdk',title:'Search SDK authoring reference',description:'Search the packaged SDK, schemas, API types, guides and templates and return line-addressed snippets for autonomous plugin development.',readOnly:true,pluginAuthoring:true,inputSchema:jsonSchemaObject({query:{type:'string'},paths:{type:'array',items:{type:'string'}},limit:{type:'integer',minimum:1,maximum:80},contextLines:{type:'integer',minimum:0,maximum:8}},['query']),handler:async args=>(await sdkReference()).search(args.query,args)});

  register({id:'plugin.list',domain:'plugin',title:'List plugins',description:'List builtin/external plugins, roles, states and versions.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('pluginList')()});
  register({id:'plugin.authoring.contract',domain:'plugin',title:'Plugin authoring contract',description:'Read the executable .dkplugin package contract, current Plugin API version, live Core capabilities and pointers into the complete packaged SDK authoring reference.',readOnly:true,pluginAuthoring:true,inputSchema:jsonSchemaObject(),handler:async()=>{
    const ref=await sdkReference(),sdk=ref.describe(),apiVersion=window.DKDSPlugins?.API_VERSION||sdk.pluginApiVersion;
    const required=JSON.parse(ref.read('sdk/plugin-manifest.schema.json').content).required;
    const manifest={id:'ai.generated.example',name:'AI Generated Example',version:'1.0.0',apiVersion,entry:'plugin.js',pluginType:'extension',requiresCore:['capabilities'],enabled:true,scripts:['plugin.js'],styles:[]};
    const source=`DKDSPlugins.define(${JSON.stringify(manifest)}, async ctx => { ctx.capabilities.register(ctx.manifest.id,{kind:'ai.generated.service',title:'Example',methods:{ping:()=>({ok:true})}}); });`;
    return {
      pluginApiVersion:apiVersion,sdk,
      authoringWorkflow:['Call sdk.authoring.search for the API/component/provider you need.','Call sdk.authoring.read on exact schema/type/template files before writing non-trivial code.','Inspect live core.capabilities.list and data.flows.list because installed plugins may extend the runtime beyond the static SDK.','Generate a complete .dkplugin object, then call plugin.package.validate.','Only if trusted and authorized after successful validation, call plugin.package.install and verify activation or restart status.'],
      recommendedReferences:['sdk/contract.json','sdk/plugin-manifest.schema.json','sdk/plugin-api.d.ts','sdk/README.md','docs/PLUGIN_PACKAGES.md','docs/PLUGIN_API.md','docs/PLUGIN_UI_INFRASTRUCTURE.md','docs/PLUGIN_WORKSPACE_DESIGN_SYSTEM.md','docs/DATA_MODEL.md','docs/SCIENTIFIC_TRANSFORMS.md','sdk/VIEWPORT_LINKING.md'],
      packageFormat:{schema:sdk.packageSchema,requiredPackage:['schema','manifest','files'],manifest:'plugin.json object',entry:manifest.entry,files:'required map of relative path to UTF-8 text, including manifest.entry',required,rules:['Use DKDSPlugins.define(manifest, activate).','Consume ctx/Core/SDK contracts; never access Electron or React Native bridges from plugin code.','Register reusable domain operations as capabilities/data-flow/workflow providers so AI/MCP can discover them.','Prefer Core-owned UI components, ScientificPlot/Table/Workspace contracts over private widget implementations.','Validate with plugin.package.validate before plugin.package.install.']},
      minimalPackage:{schema:sdk.packageSchema,manifest,files:{[manifest.entry]:source}},
      coreCapabilities:window.DKDSCapabilities?.list?.()||[],
      dataFlows:{importers:window.DKDSDataFlow?.list?.('importer')?.map(row=>({id:row.id,owner:row.owner,title:row.title}))||[],exporters:window.DKDSDataFlow?.list?.('exporter')?.map(row=>({id:row.id,owner:row.owner,title:row.title}))||[],transformers:window.DKDSDataFlow?.list?.('transformer')?.map(row=>({id:row.id,owner:row.owner,title:row.title}))||[],analyzers:window.DKDSDataFlow?.list?.('analyzer')?.map(row=>({id:row.id,owner:row.owner,title:row.title}))||[]}
    };
  }});
  register({id:'plugin.package.validate',domain:'plugin',title:'Validate plugin package',description:'Validate a generated .dkplugin object against Studio Plugin API and layout contracts without installing it.',readOnly:true,pluginAuthoring:true,inputSchema:jsonSchemaObject({package:{type:'object'}},['package']),handler:args=>requireHost('pluginValidate')(args.package)});
  register({id:'plugin.package.install',domain:'plugin',title:'Install generated plugin',description:'Install or update an AI-generated executable plugin package and load it into Studio. Intended for full-access Agent/MCP development workflows.',destructive:true,pluginAuthoring:true,filesystem:true,inputSchema:jsonSchemaObject({package:{type:'object'},enable:{type:'boolean'}},['package']),handler:args=>requireHost('pluginInstallGenerated')(args.package,{enable:args.enable!==false})});
  register({id:'plugin.enable',domain:'plugin',title:'Enable plugin',description:'Enable or disable an installed plugin.',destructive:true,inputSchema:jsonSchemaObject({id:{type:'string'},enabled:{type:'boolean'}},['id','enabled']),handler:args=>requireHost('pluginSetEnabled')(args.id,!!args.enabled)});
  register({id:'plugin.uninstall',domain:'plugin',title:'Remove installed plugin layer',description:'Remove an external plugin package or a managed bundled-plugin override.',destructive:true,pluginAuthoring:true,filesystem:true,inputSchema:jsonSchemaObject({id:{type:'string'}},['id']),handler:args=>requireHost('pluginUninstall')(args.id)});

  function denyRead(){throw Object.assign(new Error(this.description),{code:'FILE_GRANT_PENDING',state:'pending'});}
  const str=()=>({type:'string'});
  const fileTool=spec=>register({...spec,domain:'filesystem',filesystem:true});
  fileTool({id:'filesystem.provider.select',title:'Select provider folder',description:'Select a native/SAF DocumentsProvider directory.',inputSchema:jsonSchemaObject(),handler:()=>requireHost('files')().openDirectory()});
  fileTool({id:'filesystem.provider.list',title:'List provider folder',description:'Browse a selected filesystem/DocumentsProvider directory.',readOnly:true,inputSchema:jsonSchemaObject({uri:str(),root:str(),relativePath:str()}),handler:args=>requireHost('files')().listDirectory(args)});
  fileTool({id:'filesystem.provider.read',title:'Read provider file',
    description:'Project file grants pending. Import manually; use data.artifacts.preview.',
    readOnly:true,inputSchema:jsonSchemaObject({uri:str(),path:str(),name:str()},['uri']),
    handler:denyRead});
  fileTool({id:'filesystem.save.text',title:'Save text file',description:'Save arbitrary UTF-8 text through the desktop/mobile native save provider. Useful for CSV, JSON, source, reports and generated plugin artifacts.',inputSchema:jsonSchemaObject({defaultName:str(),content:str(),filters:{type:'array'}},['content']),handler:args=>requireHost('files')().saveText(args)});
  fileTool({id:'filesystem.save.base64',title:'Save binary file',description:'Save binary content represented as base64 through the native save provider.',inputSchema:jsonSchemaObject({defaultName:str(),base64:str(),filters:{type:'array'}},['base64']),handler:args=>requireHost('files')().saveBase64(args)});
  register({id:'smb.discover',domain:'smb',title:'Discover SMB hosts',description:'Discover reachable SMB hosts.',readOnly:true,network:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('smb')().discover()});
  register({id:'smb.shares',domain:'smb',title:'List SMB shares',description:'List SMB shares for a server.',readOnly:true,network:true,inputSchema:jsonSchemaObject({connection:{type:'object'}},['connection']),handler:args=>requireHost('smb')().listShares(args.connection)});
  register({id:'smb.list',domain:'smb',title:'List SMB directory',description:'List a remote SMB directory.',readOnly:true,network:true,filesystem:true,inputSchema:jsonSchemaObject({connection:{type:'object'},path:{type:'string'}},['connection']),handler:args=>requireHost('smb')().list(args.connection,args.path||'')});
  register({id:'smb.read',domain:'smb',title:'Read SMB files',description:'Read selected files from SMB.',readOnly:true,network:true,filesystem:true,inputSchema:jsonSchemaObject({connection:{type:'object'},paths:{type:'array',items:{type:'string'}}},['connection','paths']),handler:args=>requireHost('smb')().read(args.connection,args.paths)});

  register({id:'runtime.status',domain:'runtime',title:'Runtime status',description:'Read platform, renderer, performance and plugin diagnostics.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>requireHost('runtimeStatus')()});
  register({id:'runtime.automation.run',domain:'runtime',title:'Run automation tests',description:'Run Studio built-in automation diagnostics and return results.',destructive:false,inputSchema:jsonSchemaObject({ids:{type:'array',items:{type:'string'}}}),handler:args=>requireHost('automationRun')(args)});
  register({id:'diagnostics.ui',domain:'diagnostics',title:'UI diagnostics',description:'Read SDK UI layout, table, plot and lifecycle diagnostics.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>({ui:window.DKDSUI?.diagnostics?.()||null,lifecycle:window.DKDSUI?.lifecycleSnapshot?.()||null})});
  register({id:'diagnostics.plugins',domain:'diagnostics',title:'Plugin diagnostics',description:'Read plugin kernel diagnostics and activation errors.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>window.DKDSPlugins?.diagnostics?.()||null});
  register({id:'diagnostics.performance',domain:'diagnostics',title:'Performance diagnostics',description:'Read Studio performance counters and scheduler metrics.',readOnly:true,inputSchema:jsonSchemaObject(),handler:()=>window.DKDSPerformance?.snapshot?.()||null});

  window.DKDSKernel=Object.freeze({VERSION,configure(next={}){host={...host,...next};return describe();},register,list,get,call,automationAllows,guide,describe,mcpName:toolName,preview:artifactPreview,stats:artifactStats});
})();
