(() => {
  if(window.DKDSArtifactStoreFactory)return;

  // The store owns mutable backing, revision journals, exact owner snapshots
  // and committed-table read boundaries. The Data Model supplies only the existing
  // pure Artifact contracts and edit-memory owner; no current project is shared.
  function create({
    STORE_VERSION,COLUMN_BUFFER_VERSION,COLUMN_RANGE_VERSION,MAX_COLUMN_RANGE_VALUES,COLUMN_BUFFER_RANGES,
    nowIso,deepClone,safeArray,isTypedSequence,sequenceArray,normalizeMetadata,acquisitionMetadata,
    validateColumnBufferValues,normalizeLineage,fingerprintArtifact,validateArtifact,column,rehydrateArtifact,editMemory
  }) {
    function createStore(initial=[]){
      const map=new Map();
      const listeners=new Set();
      // Private owner feed: only store commit IDs/stamps. Do not use onChange
      // here, which materializes all array values, metadata and opaque journals.
      const tableCommitListeners=new Set(),tableCommits=new Map();
      let commitFlush=false,commitOverflow=false;
      let tableCatalogRevision=0, tableIndexIds=null;
      const sharePrivate = m => !!(m?.private||m?.hidden||m?.classifiedPrivate||m?.public===false||
            [m?.visibility,m?.shareVisibility,m?.scientificOutput?.visibility].some(v=>
              typeof v==='string'&&['private','hidden','internal','confidential','restricted','secret'].includes(v.trim().toLowerCase())));
      const committedTable=a=>a?.kind==='data.table'&&a.transient!==true;
      function tableCatalogChanged(previous,next,stamp){
        const before=committedTable(previous),after=committedTable(next);
        if(!before&&!after)return;
        tableCatalogRevision=stamp;
        // Same-ID in-place edits, and even same-ID replacements, preserve
        // index position. Their revisions/lifetimes change. Only membership
        // changes rebuild this shallow ID index on the next first-page read.
        if(before!==after)tableIndexIds=null;
      }
      function noteTableCommit(previous,next,stamp){
        if(!tableCommitListeners.size)return;
        if(!committedTable(previous)&&!committedTable(next))return;
        const id=String(next?.id||previous?.id);
        if(!commitOverflow){
          if(tableCommits.size>=512&&!tableCommits.has(id)){tableCommits.clear();commitOverflow=true;}
          else tableCommits.set(id,Object.freeze({id,revision:stamp,removed:!committedTable(next)}));
        }
        if(commitFlush)return;
        commitFlush=true;
        queueMicrotask(()=>{
          commitFlush=false;
          const reset=commitOverflow,changes=Object.freeze(reset?[]:[...tableCommits.values()]);
          tableCommits.clear();commitOverflow=false;
          if(!reset&&!changes.length)return;
          for(const receiver of [...tableCommitListeners]){
            try{receiver({reset,changes});}catch(err){console.error(err);}
          }
        });
      }
      const childrenIndex=new Map();
      let batchDepth=0,batchEvents=[],revision=0;
      const kindRevisions=new Map(),artifactRevisions=new Map(),bufferRevisions=new Map(),bufferSnapshots=new WeakMap(),tableLifetimes=new Map(),tableOrigins=new Map(),protectedAcquisitions=new Set();
      const typedCtors=Object.freeze({number:Float64Array,float64:Float64Array,float32:typeof Float32Array==='function'?Float32Array:null,int32:typeof Int32Array==='function'?Int32Array:null,uint32:typeof Uint32Array==='function'?Uint32Array:null,int16:typeof Int16Array==='function'?Int16Array:null,uint16:typeof Uint16Array==='function'?Uint16Array:null,int8:typeof Int8Array==='function'?Int8Array:null,uint8:typeof Uint8Array==='function'?Uint8Array:null});
      function createNumericBacking(values,dtype='number'){
        const source=Array.isArray(values)?values:sequenceArray(values),kind=String(dtype||'number').trim().toLowerCase(),Ctor=typedCtors[kind];
        if(!Ctor)return source.slice();
        for(let index=0;index<source.length;index++)if(typeof source[index]!=='number')return source.slice();
        if(kind!=='number'&&kind!=='float64'){try{validateColumnBufferValues(kind,source);}catch{return source.slice();}}
        // Integer backings otherwise silently turn a missing value or -0 into +0.
        if(COLUMN_BUFFER_RANGES[kind]&&source.some(v=>Number.isNaN(v)||Object.is(v,-0)))return source.slice();
        return new Ctor(source);
      }
      function createColumnBacking(column){return createNumericBacking(column?.values,column?.dtype);}
      function createStoreArtifact(artifact){
        if(artifact?.kind==='data.table')return {...artifact,columns:safeArray(artifact.columns).map(column=>({...column,values:createColumnBacking(column)}))};
        if(['data.series','data.sweep','data.transform'].includes(artifact?.kind))return {...artifact,x:createNumericBacking(artifact.x),y:createNumericBacking(artifact.y)};
        if(artifact?.kind==='result.matrix')return {...artifact,x:createNumericBacking(artifact.x),y:createNumericBacking(artifact.y),z:safeArray(artifact.z).map(row=>createNumericBacking(row))};
        return deepClone(artifact);
      }
      function materializeStoreArtifact(artifact){
        if(!artifact)return artifact;
        if(artifact.kind==='data.table'){
          const {columns,...rest}=artifact,out=deepClone(rest);
          out.columns=safeArray(columns).map(column=>{const {values,...meta}=column;return {...deepClone(meta),values:sequenceArray(values)};});
          return out;
        }
        if(['data.series','data.sweep','data.transform'].includes(artifact.kind)){const {x,y,...rest}=artifact;return {...deepClone(rest),x:sequenceArray(x),y:sequenceArray(y)};}
        if(artifact.kind==='result.matrix'){const {x,y,z,...rest}=artifact;return {...deepClone(rest),x:sequenceArray(x),y:sequenceArray(y),z:safeArray(z).map(sequenceArray)};}
        return deepClone(artifact);
      }
      const bufferRevisionKey=(artifactId,columnId)=>`${String(artifactId||'')}\u0000${String(columnId||'')}`;
      function bumpRevision(id,kind,previousKind=''){revision+=1;const artifactId=String(id||'');if(artifactId)artifactRevisions.set(artifactId,revision);for(const raw of new Set([kind,previousKind])){const key=String(raw||'');if(key)kindRevisions.set(key,(kindRevisions.get(key)||0)+1);}return revision;}
      function unrestrictedBufferIds(previous,next){const ids=new Set();if(previous?.kind==='data.table')for(const item of safeArray(previous.columns))ids.add(String(item.id));if(next?.kind==='data.table')for(const item of safeArray(next.columns))ids.add(String(item.id));return [...ids];}
      function updateBufferRevisions(previous,next,stamp,knownChanged=null){const artifactId=String(next?.id||previous?.id||''),ids=knownChanged?Array.from(knownChanged,String):unrestrictedBufferIds(previous,next);for(const columnId of ids)bufferRevisions.set(bufferRevisionKey(artifactId,columnId),stamp);return ids;}
      function updateLineageEdges(id,previousParents=[],nextParents=[]){const child=String(id||''),before=new Set(safeArray(previousParents).map(String).filter(Boolean)),after=new Set(safeArray(nextParents).map(String).filter(Boolean));if(!child)return;for(const parent of before)if(!after.has(parent)){const children=childrenIndex.get(parent);children?.delete(child);if(children&&!children.size)childrenIndex.delete(parent);}for(const parent of after)if(!before.has(parent)){if(!childrenIndex.has(parent))childrenIndex.set(parent,new Set());childrenIndex.get(parent).add(child);}}
      // Restriction only: canonical historical acquisition IDs survive project round trips.
      function protectedAcquisition(a,origin){
        const m=a.metadata||{},acq=m.acquisition||{};
        if(a.kind!=='data.table'||a.transient===true||m.synthetic===true||typeof a.id!=='string'||!a.id.startsWith('dkts:kxci:'))return false;
        return origin==='dkts-kxci-publish'||(a.semanticType==='science.transport.iv'&&m.instrument==='KI4200A'&&m.rawInstrumentResponse===true&&acq.provenance==='source'&&typeof acq.runId==='string'&&acq.runId!==''&&a.id==='dkts:kxci:'+acq.runId&&m.dktsRun?.provenance==='kxci-native-acquisition');
      }
      function commitArtifact(hydrated,previous,type,extra={},knownChanged=null,origin=null){if(protectedAcquisition(hydrated,origin))protectedAcquisitions.add(hydrated.id);map.set(hydrated.id,createStoreArtifact(hydrated));const stamp=bumpRevision(hydrated.id,hydrated.kind,previous?.kind);updateBufferRevisions(previous,hydrated,stamp,knownChanged);updateLineageEdges(hydrated.id,previous?.lineage?.parents,hydrated.lineage?.parents);if(hydrated.kind==='data.table'&&hydrated.transient!==true){tableLifetimes.set(hydrated.id,stamp);tableOrigins.set(hydrated.id,origin==='dkts-kxci-publish'?'dkts-kxci-publish':null);}else{tableLifetimes.delete(hydrated.id);tableOrigins.delete(hydrated.id);}tableCatalogChanged(previous,hydrated,stamp);noteTableCommit(previous,hydrated,stamp);emit(type,hydrated,extra);return stamp;}
      function emit(type,artifact,extra={}){if(!batchDepth&&!listeners.size)return;const event={type,artifact:artifact?materializeStoreArtifact(artifact):null,...extra};if(batchDepth){batchEvents.push(event);return;}for(const fn of listeners){try{fn(event);}catch(err){console.error(err);}}}
      function begin(){batchDepth++;return()=>endBatch();}
      function endBatch(){if(batchDepth>0)batchDepth--;if(!batchDepth&&batchEvents.length){const events=batchEvents.splice(0);for(const fn of listeners){try{fn({type:'batch',events});}catch(err){console.error(err);}}}}
      function lineage(id){const root=String(id||''),ancestors=[],descendants=[],seenUp=new Set(),seenDown=new Set(),up=[...(map.get(root)?.lineage?.parents||[])],down=[...(childrenIndex.get(root)||[])];while(up.length){const cur=up.shift();if(!cur||seenUp.has(cur))continue;seenUp.add(cur);const row=map.get(cur);if(row){ancestors.push(materializeStoreArtifact(row));up.push(...(row.lineage?.parents||[]));}}while(down.length){const cur=down.shift();if(!cur||seenDown.has(cur))continue;seenDown.add(cur);const row=map.get(cur);if(row){descendants.push(materializeStoreArtifact(row));down.push(...(childrenIndex.get(cur)||[]));}}return {id:root,artifact:map.has(root)?materializeStoreArtifact(map.get(root)):null,parents:(map.get(root)?.lineage?.parents||[]).map(id=>map.get(id)?materializeStoreArtifact(map.get(id)):null).filter(Boolean),children:[...(childrenIndex.get(root)||[])].map(id=>map.get(id)?materializeStoreArtifact(map.get(id)):null).filter(Boolean),ancestors,descendants};}
      function columnMetadataSnapshot(artifact,column){
        const row={artifactId:String(artifact.id),artifactRevision:artifactRevisions.get(String(artifact.id))||0,bufferRevision:bufferRevisions.get(bufferRevisionKey(artifact.id,column.id))||0,id:String(column.id),key:String(column.key),name:String(column.name||column.key||''),unit:String(column.unit||''),dtype:String(column.dtype||'number'),role:String(column.role||''),length:Number(column.length??column.values?.length??0)||0,metadata:normalizeMetadata(column.metadata)};
        if(column.dimension)row.dimension=String(column.dimension);if(column.quantity)row.quantity=String(column.quantity);return Object.freeze(row);
      }
      function artifactMetadataSnapshot(artifact){
        const row={artifactVersion:artifact.artifactVersion,id:String(artifact.id),kind:String(artifact.kind||''),name:String(artifact.name||''),semanticType:String(artifact.semanticType||''),createdAt:String(artifact.createdAt||''),updatedAt:String(artifact.updatedAt||''),transient:artifact.transient===true,tags:safeArray(artifact.tags).map(String),source:normalizeMetadata(artifact.source),metadata:normalizeMetadata(artifact.metadata),lineage:normalizeLineage(artifact.lineage),provenanceCount:safeArray(artifact.provenance).length,provenanceTypes:Object.freeze([...new Set(safeArray(artifact.provenance).map(step=>String(step?.type||'').trim()).filter(Boolean))]),artifactRevision:artifactRevisions.get(String(artifact.id))||0};
        const acquisition=acquisitionMetadata(artifact);if(Object.keys(acquisition).length)row.acquisition=Object.freeze({...acquisition});
        if(artifact.schemaVersion!==undefined)row.schemaVersion=artifact.schemaVersion;
        if(artifact.kind==='data.table'){row.rowCount=Number(artifact.rowCount)||0;row.columns=Object.freeze(safeArray(artifact.columns).map(column=>columnMetadataSnapshot(artifact,column)));}
        else if(['data.series','data.sweep','data.transform'].includes(artifact.kind)){row.length=Number(artifact.length??artifact.x?.length??0)||0;row.xName=String(artifact.xName||'');row.yName=String(artifact.yName||'');row.xUnit=String(artifact.xUnit||'');row.yUnit=String(artifact.yUnit||'');for(const key of ['xDimension','yDimension','xQuantity','yQuantity'])if(artifact[key])row[key]=String(artifact[key]);}
        else if(artifact.kind==='result.matrix'){row.shape=[Number(artifact.y?.length||artifact.z?.length||0),Number(artifact.x?.length||artifact.z?.[0]?.length||0)];row.xName=String(artifact.xName||'');row.yName=String(artifact.yName||'');row.valueName=String(artifact.valueName||'');row.xUnit=String(artifact.xUnit||'');row.yUnit=String(artifact.yUnit||'');row.valueUnit=String(artifact.valueUnit||'');for(const key of ['xDimension','yDimension','valueDimension','xQuantity','yQuantity','valueQuantity'])if(artifact[key])row[key]=String(artifact[key]);}
        return Object.freeze(row);
      }
      function createColumnBufferSnapshot(artifact,column){
        const dtype=validateColumnBufferValues(column.dtype,column.values);
        const owner=Object.freeze({artifactId:String(artifact.id),columnId:String(column.id),columnKey:String(column.key)});
        const values=Object.freeze(sequenceArray(column.values));
        const snapshot=Object.freeze({version:COLUMN_BUFFER_VERSION,owner,dtype,length:values.length,artifactRevision:artifactRevisions.get(String(artifact.id))||0,bufferRevision:bufferRevisions.get(bufferRevisionKey(artifact.id,column.id))||0,values});
        bufferSnapshots.set(snapshot,{artifactId:owner.artifactId,columnId:owner.columnId,bufferRevision:snapshot.bufferRevision});
        return snapshot;
      }
      function createColumnRangeSnapshot(artifact,column,options={}){
        const startRaw=options?.start===undefined?0:Number(options.start),limit=Number(options?.limit);
        if(!Number.isInteger(startRaw)||startRaw<0)throw new RangeError('Column range start must be a non-negative integer.');
        if(!Number.isInteger(limit)||limit<1||limit>MAX_COLUMN_RANGE_VALUES)throw new RangeError(`Column range limit must be an integer from 1 to ${MAX_COLUMN_RANGE_VALUES}.`);
        const totalLength=Number(column.length??column.values?.length??0)||0,start=Math.min(startRaw,totalLength),end=Math.min(totalLength,start+limit),dtype=String(column.dtype||'number'),owner=Object.freeze({artifactId:String(artifact.id),columnId:String(column.id),columnKey:String(column.key)}),slice=isTypedSequence(column.values)?Array.from(column.values.subarray(start,end)):column.values.slice(start,end).map(value=>value&&typeof value==='object'?deepClone(value):value),values=Object.freeze(slice);
        return Object.freeze({version:COLUMN_RANGE_VERSION,owner,dtype,start,end,length:values.length,totalLength,artifactRevision:artifactRevisions.get(String(artifact.id))||0,bufferRevision:bufferRevisions.get(bufferRevisionKey(artifact.id,column.id))||0,values});
      }
      // Only the changed column gets new backing. Unedited opaque Store-owned
      // buffers, metadata and lineage can be shared; public reads are still detached.
      function commitColumn(artifact,selected,values,updatedAt){
        const next={...artifact,updatedAt,columns:artifact.columns.map(col=>col===selected?{...col,values:createNumericBacking(values,col.dtype)}:col)};
        map.set(next.id,next);
        const stamp=bumpRevision(next.id,next.kind);
        updateBufferRevisions(artifact,next,stamp,[selected.id]);
        tableCatalogChanged(artifact,next,stamp);
        noteTableCommit(artifact,next,stamp);
        emit('upsert',next);
        return stamp;
      }
      // Append-only publication is scoped opt-in; normal manual editing
      // remains available. A 32-bit canonical fingerprint cannot prove
      // scientific identity (NaN/-0 and collisions), and prior values never
      // get overwritten if a second caller supplies the same artifact ID.
      function sameAppendArtifact(a,b,root=true){
        if(Object.is(a,b))return true;
        if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
        const seq=v=>Array.isArray(v)||isTypedSequence(v);
        if(seq(a)||seq(b)){
          if(!seq(a)||!seq(b)||a.length!==b.length)return false;
          for(let i=0;i<a.length;i++)if(!sameAppendArtifact(a[i],b[i],false))return false;
          return true;
        }
        const keys=o=>Object.keys(o).filter(k=>!root||!['createdAt','updatedAt'].includes(k)).sort();
        const ak=keys(a),bk=keys(b);
        return ak.length===bk.length&&ak.every((key,i)=>key===bk[i]&&sameAppendArtifact(a[key],b[key],false));
      }
      const api={
        version:STORE_VERSION,
        capturePersistedData(saved=false){return editMemory.capturePersistedData(api,map.values(),revision,saved);},
        matchesPersistedData(token){return editMemory.matchesPersistedData(api,map.values(),revision,token);},
        replayColumnChange(change,forward){return editMemory.replayColumnChange(map.get(change.artifactId),change,forward,commitColumn,nowIso);},
        add(artifact,{replace=false}={}){
          const hydrated=rehydrateArtifact(artifact);const v=validateArtifact(hydrated);if(!v.ok)throw new Error(v.errors.join(' '));
          const previous=map.get(hydrated.id),existed=!!previous;if(existed&&!replace)throw new Error(`Artifact already exists: ${hydrated.id}`);
          commitArtifact(hydrated,previous,existed?'upsert':'add');return hydrated.id;
        },
        upsert(artifact){const hydrated=rehydrateArtifact(artifact);const v=validateArtifact(hydrated);if(!v.ok)throw new Error(v.errors.join(' '));const previous=map.get(hydrated.id);commitArtifact(hydrated,previous,'upsert');return hydrated.id;},
        publish(artifact,{dedupe=true,appendOnly=false}={},origin=null){const hydrated=rehydrateArtifact(artifact);const v=validateArtifact(hydrated);if(!v.ok)throw new Error(v.errors.join(' '));const previous=map.get(hydrated.id);
          if(appendOnly===true&&previous){
            if(!sameAppendArtifact(previous,hydrated))throw new Error('Append-only artifact identity conflict: '+hydrated.id);
            return {id:hydrated.id,changed:false,artifact:materializeStoreArtifact(previous)};
          }
          if(dedupe&&previous&&fingerprintArtifact(previous)===fingerprintArtifact(hydrated)){if(protectedAcquisition(hydrated,origin))protectedAcquisitions.add(hydrated.id);return {id:hydrated.id,changed:false,artifact:materializeStoreArtifact(previous)};}commitArtifact(hydrated,previous,previous?'upsert':'add',{published:true},null,origin);return {id:hydrated.id,changed:true,artifact:materializeStoreArtifact(hydrated)};},
        batch(fn){const done=begin();try{return fn?.(api);}finally{done();}},
        get(id){const a=map.get(String(id));return a?materializeStoreArtifact(a):null;},
        has(id){return map.has(String(id));},
        hasProtectedAcquisition(id){return id===undefined?protectedAcquisitions.size>0:protectedAcquisitions.has(String(id));},
        list({kind=null,includeTransient=true,parent=null}={}){return [...map.values()].filter(a=>(!kind||a.kind===kind)&&(includeTransient||!a.transient)&&(!parent||(a.lineage?.parents||[]).includes(String(parent)))).map(materializeStoreArtifact);},
        // Detached headers only: do not materialize values or clone opaque
        // raw journals, plugin metadata or lineage when indexing numeric tables.
        listReadOnlyTableHeaders({id=null,limit=513}={}){
          if(!Number.isSafeInteger(limit)||limit<1||limit>513)throw new RangeError('Read-only table header limit');
          const result=[],entries=id?[map.get(String(id))]:map.values();
          for(const a of entries){
            if(a?.kind!=='data.table'||a.transient===true)continue;
            result.push({id:a.id,name:a.name,revision:artifactRevisions.get(String(a.id))||0,lifetime:tableLifetimes.get(a.id)||0,rowCount:a.rowCount,private:sharePrivate(a.metadata),
              columns:a.columns.map(({id,key,name,unit,dtype,metadata})=>({id,key,name,unit,dtype,private:sharePrivate(metadata)}))});
            if(result.length>=limit)break;
          }
          return result;
        },
        readOnlyCommittedTableCandidate(id){
          const a=map.get(id);if(!committedTable(a)||a.columns.length>512)return null;
          const m=a.metadata||{},acq=m.acquisition||{},run=m.dktsRun||{};
          // Preserve known legacy archive provenance (no files/raw data copied).
          // Runtime binding distinguishes the sanctioned future publish path.
          const canonical=a.semanticType==='science.transport.iv'&&m.instrument==='KI4200A'&&
            m.rawInstrumentResponse===true&&m.synthetic!==true&&
            acq.provenance==='source'&&typeof acq.runId==='string'&&acq.runId!==''&&
            run.provenance==='kxci-native-acquisition';
          const flexible=a.semanticType==='science.transport.iv'&&m.importedSource===true&&
            m.importerId==='flexible-text'&&m.agentGenerated!==true&&m.excluded!==true&&
            (a.lineage?.producer==='builtin.flexible-import'||
             a.provenance?.some(step=>step?.type==='import'&&step.pluginId==='builtin.flexible-import'&&step.providerId==='flexible-text'));
          const type=sharePrivate(m)?'unsupported':canonical?(tableOrigins.get(id)?'dkts-committed':'dkts-legacy'):
            flexible?'legacy-iv':'unsupported';
          // For the owner projection only: link an eligible result to exact existing
          // workflow/test IDs. Never return the acquisition's captured labels,
          // settings summary, instrument/resource or other opaque scope fields.
          const s=m.dktsScope;
          const workflowScope=type.startsWith('dkts-')&&typeof s?.pageId==='string'&&s.pageId.length<=160&&
            typeof s.routineId==='string'&&s.routineId.length<=160?{pageId:s.pageId,routineId:s.routineId}:null;
          return {id:a.id,name:a.name,rowCount:a.rowCount,lifetime:tableLifetimes.get(id),revision:artifactRevisions.get(id)||0,type,
            ...(workflowScope?{workflowScope}:{}),
            columns:a.columns.map(({id,key,name,role,unit,dtype,metadata})=>({id,key,name,role,unit,dtype,
             private:sharePrivate(metadata),
             publicMeasurement:metadata?.scientificOutput?.visibility==='public'&&['measured','timing','index','derived'].includes(metadata.scientificOutput.kind)}))};
        },
        // Catalog-only cursor. Revision applies solely to committed tables;
        // no row data, plugin settings, raw metadata or opaque objects here.
        readOnlyTableIndexPage({offset=0,limit=8,revision=null}={}){
          if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>8||
             (revision===null?offset!==0:!Number.isSafeInteger(revision)||revision!==tableCatalogRevision))return null;
          const total=tableLifetimes.size;
          if(total>100000)return {unavailable:'index-limit',revision:tableCatalogRevision,total};
          if(offset>total)return null;
          tableIndexIds??=[...tableLifetimes.keys()];
          const end=Math.min(offset+limit,total),entries=[];
          for(let i=offset;i<end;i++){
            const id=tableIndexIds[i],a=map.get(id);
            if(!committedTable(a))return null; // fail closed on index inconsistency
            if(a.columns.length>512){entries.push(null);continue;}
            entries.push(api.readOnlyCommittedTableCandidate(id));
          }
          return {revision:tableCatalogRevision,total,offset,nextOffset:end<total?end:null,entries};
        },
        listMetadata({id=null,kind=null,includeTransient=true,parent=null}={}){const source=id?[map.get(String(id))].filter(Boolean):[...map.values()];return source.filter(a=>(!kind||a.kind===kind)&&(includeTransient||!a.transient)&&(!parent||(a.lineage?.parents||[]).includes(String(parent)))).map(artifactMetadataSnapshot);},
        parents(id){return (map.get(String(id))?.lineage?.parents||[]).map(key=>map.get(key)?materializeStoreArtifact(map.get(key)):null).filter(Boolean);},
        children(id){return [...(childrenIndex.get(String(id))||[])].map(key=>map.get(key)?materializeStoreArtifact(map.get(key)):null).filter(Boolean);},
        lineage,
        remove(id){const key=String(id),a=map.get(key),ok=map.delete(key);if(ok){const stamp=bumpRevision(key,a?.kind);tableLifetimes.delete(key);tableOrigins.delete(key);protectedAcquisitions.delete(key);updateBufferRevisions(a,null,stamp);updateLineageEdges(key,a?.lineage?.parents,[]);tableCatalogChanged(a,null,stamp);noteTableCommit(a,null,stamp);emit('remove',a);}return ok;},
        clear({includeTransient=true}={}){const removed=[];for(const [id,a] of [...map])if(includeTransient||!a.transient){map.delete(id);removed.push(a);}if(removed.length){revision+=1;for(const a of removed){const id=String(a?.id||''),key=String(a?.kind||'');if(id){artifactRevisions.set(id,revision);tableLifetimes.delete(id);tableOrigins.delete(id);protectedAcquisitions.delete(id);}if(key)kindRevisions.set(key,(kindRevisions.get(key)||0)+1);updateBufferRevisions(a,null,revision);updateLineageEdges(id,a?.lineage?.parents,[]);tableCatalogChanged(a,null,revision);noteTableCommit(a,null,revision);}}if(removed.length){if(removed.length===1)emit('remove',removed[0]);else emit('clear',null,{ids:removed.map(a=>a.id)});}},
        onReadOnlyTableCommits(fn){
          if(typeof fn!=='function')throw new TypeError('Committed table listener required.');
          tableCommitListeners.add(fn);
          return ()=>{
            const removed=tableCommitListeners.delete(fn);
            if(!tableCommitListeners.size){tableCommits.clear();commitOverflow=false;}
            return removed;
          };
        },
        onChange(fn){listeners.add(fn);return()=>listeners.delete(fn);},
        size(){return map.size;},
        revision:kind=>{const key=String(kind||'');return key?(kindRevisions.get(key)||0):revision;},
        artifactRevision:id=>artifactRevisions.get(String(id||''))||0,
        columnRevision(id,ref){const artifact=map.get(String(id));if(!artifact||artifact.kind!=='data.table')return 0;const selected=column(artifact,ref);return selected?(bufferRevisions.get(bufferRevisionKey(artifact.id,selected.id))||0):0;},
        fingerprint:id=>{const a=map.get(String(id));return a?fingerprintArtifact(a):'';},
        storageProfile(){let typedColumns=0,arrayColumns=0,typedSequences=0,arraySequences=0,typedBytes=0,values=0;const visit=(sequence,{column=false}={})=>{values+=Number(sequence?.length||0);if(isTypedSequence(sequence)){typedSequences+=1;typedBytes+=Number(sequence.byteLength||0);if(column)typedColumns+=1;}else{arraySequences+=1;if(column)arrayColumns+=1;}};for(const artifact of map.values()){if(artifact?.kind==='data.table')for(const selected of safeArray(artifact.columns))visit(selected?.values,{column:true});else if(['data.series','data.sweep','data.transform'].includes(artifact?.kind)){visit(artifact.x);visit(artifact.y);}else if(artifact?.kind==='result.matrix'){visit(artifact.x);visit(artifact.y);for(const row of safeArray(artifact.z))visit(row);}}return Object.freeze({typedColumns,arrayColumns,typedSequences,arraySequences,typedBytes,values});},
        columnMetadata(id){const artifact=map.get(String(id));if(!artifact||artifact.kind!=='data.table')return null;return Object.freeze(artifact.columns.map(selected=>columnMetadataSnapshot(artifact,selected)));},
        // This boundary must not use column(): its ordinary ID/key/name
        // aliases can select an earlier private column with a matching key.
        readColumnRangeByExactId(id,columnId,{start,limit,revision}={}){
          if(typeof id!=='string'||typeof columnId!=='string'||!columnId||
             !Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(limit)||limit<1||limit>100||
             !Number.isSafeInteger(revision)||revision!==artifactRevisions.get(id))return null;
          const artifact=map.get(id);
          if(artifact?.kind!=='data.table'||artifact.transient===true)return null;
          let exact=null;
          for(const col of artifact.columns){
            if(col.id!==columnId)continue;
            if(exact)return null; // ambiguous IDs never authorize owner reads
            exact=col;
          }
          if(!exact)return null;
          const range=createColumnRangeSnapshot(artifact,exact,{start,limit});
          return range.owner.artifactId===id&&range.owner.columnId===columnId&&range.artifactRevision===revision?range:null;
        },
        readColumnRange(id,ref,options={}){const artifact=map.get(String(id));if(!artifact||artifact.kind!=='data.table')return null;const selected=column(artifact,ref);return selected?createColumnRangeSnapshot(artifact,selected,options):null;},
        columnBuffer(id,ref){const artifact=map.get(String(id));if(!artifact||artifact.kind!=='data.table')return null;const selected=column(artifact,ref);return selected?createColumnBufferSnapshot(artifact,selected):null;},
        transactColumn(buffer,mutate,options={},capture=null){
          const ownership=buffer&&typeof buffer==='object'?bufferSnapshots.get(buffer):null;
          if(!ownership)throw new Error('Column Buffer owner does not belong to this Artifact Store.');
          if(typeof mutate!=='function')throw new TypeError('Column Buffer transaction requires a synchronous mutator.');
          if(mutate.constructor?.name==='AsyncFunction')throw new TypeError('Column Buffer transaction mutator must be synchronous.');
          const artifact=map.get(ownership.artifactId),currentRevision=artifactRevisions.get(ownership.artifactId)||0,currentBufferRevision=bufferRevisions.get(bufferRevisionKey(ownership.artifactId,ownership.columnId))||0;
          if(!artifact||currentBufferRevision!==ownership.bufferRevision)throw new Error(`Column Buffer snapshot is stale for Artifact ${ownership.artifactId} column ${ownership.columnId}.`);
          const selected=artifact.columns?.find(item=>String(item?.id)===ownership.columnId);
          if(!selected)throw new Error(`Column Buffer snapshot is stale for column ${ownership.columnId}.`);
          const dtype=validateColumnBufferValues(selected.dtype,selected.values),draft=sequenceArray(selected.values);
          const outcome=mutate(draft,Object.freeze({owner:buffer.owner,dtype,length:buffer.length,artifactRevision:buffer.artifactRevision}));
          if(outcome&&typeof outcome.then==='function'){Promise.resolve(outcome).catch(()=>{});throw new TypeError('Column Buffer transaction mutator must be synchronous.');}
          if(draft.length!==selected.values.length)throw new RangeError('Column Buffer transaction cannot change column length.');
          validateColumnBufferValues(dtype,draft);
          // The mutator can synchronously invoke other Store operations. Preserve
          // unrelated edits and never commit over a replaced owner/backing.
          const current=map.get(ownership.artifactId);
          if(!current||current.columns?.find(col=>col.id===selected.id)!==selected)throw new Error('Column Buffer snapshot is stale after mutation.');
          let start=-1,end=-1,count=0;
          for(let i=0;i<draft.length;i++)if(!Object.is(draft[i],selected.values[i])){if(!count)start=i;end=i;count++;}
          if(!count)return {changed:false,artifactId:ownership.artifactId,columnId:ownership.columnId,artifactRevision:currentRevision,bufferRevision:currentBufferRevision,buffer};
          const updatedAt=nowIso();
          if(capture)capture.change=editMemory.columnChange(current,selected,draft,start,end,count,updatedAt);
          commitColumn(current,selected,draft,updatedAt);
          const nextBuffer=api.columnBuffer(ownership.artifactId,ownership.columnId);
          return {changed:true,artifactId:ownership.artifactId,columnId:ownership.columnId,artifactRevision:nextBuffer.artifactRevision,bufferRevision:nextBuffer.bufferRevision,buffer:nextBuffer,label:String(options?.label||'')};
        }
      };
      api.batch(()=>{for(const a of safeArray(initial))api.upsert(a);});
      return api;
    }

    return createStore;
  }
  Object.defineProperty(window,'DKDSArtifactStoreFactory',{value:Object.freeze({create})});
})();
