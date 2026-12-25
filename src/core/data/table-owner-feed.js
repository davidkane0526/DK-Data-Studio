(() => {
  'use strict';
  // Store-private owner projection index/notifications. The factory receives
  // the single canonical Store's backing map and revisions; it never owns
  // measurement data or exposes those backing structures to readers.
  function createTableOwnerFeed({map,artifactRevisions,createColumnRangeSnapshot}){
    const tableLifetimes=new Map(),tableOrigins=new Map(),protectedAcquisitions=new Set();
    // Private owner feed: only store commit IDs/stamps. Do not use onChange
    // here, which materializes all array values, metadata and opaque journals.
    const tableCommitListeners=new Set(),tableCommits=new Map();
    let commitFlush=false,commitOverflow=false;
    let tableCatalogRevision=0, tableIndexIds=null;
    const sharePrivate = m => !!(m?.private||m?.hidden||m?.classifiedPrivate||m?.public===false||
          [m?.visibility,m?.shareVisibility,m?.scientificOutput?.visibility].some(v=>
            typeof v==='string'&&['private','hidden','internal','confidential','restricted','secret'].includes(v.trim().toLowerCase())));
    const committedTable=a=>a?.kind==='data.table'&&a.transient!==true;
    const nativeAcquisition=Object.freeze({origin:'dkts-kxci-publish',idPrefix:'dkts:kxci:'});
    function canonicalAcquisition(a){
      const m=a.metadata||{},acq=m.acquisition||{},run=m.dktsRun||{};
      return a.semanticType==='science.transport.iv'&&m.instrument==='KI4200A'&&
        m.rawInstrumentResponse===true&&m.synthetic!==true&&
        acq.provenance==='source'&&typeof acq.runId==='string'&&acq.runId!==''&&
        run.provenance==='kxci-native-acquisition';
    }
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
    function edited(previous,next,stamp){
      tableCatalogChanged(previous,next,stamp);noteTableCommit(previous,next,stamp);
    }
    // Restriction only: canonical historical acquisition IDs survive project round trips.
    function protect(a,origin){
      if(!committedTable(a))return;
      const m=a.metadata||{},acq=m.acquisition||{};
      if(m.synthetic===true||typeof a.id!=='string'||!a.id.startsWith(nativeAcquisition.idPrefix))return;
      if(origin===nativeAcquisition.origin||(canonicalAcquisition(a)&&a.id===nativeAcquisition.idPrefix+acq.runId))protectedAcquisitions.add(a.id);
    }
    function committed(previous,next,stamp,origin){
      protect(next,origin);
      if(committedTable(next)){
        tableLifetimes.set(next.id,stamp);
        tableOrigins.set(next.id,origin===nativeAcquisition.origin?nativeAcquisition.origin:null);
      }else{
        tableLifetimes.delete(next.id);tableOrigins.delete(next.id);
      }
      edited(previous,next,stamp);
    }
    function removed(previous,stamp){
      const id=String(previous?.id||'');
      tableLifetimes.delete(id);tableOrigins.delete(id);protectedAcquisitions.delete(id);
      edited(previous,null,stamp);
    }
    const api=Object.freeze({
      hasProtectedAcquisition(id){return id===undefined?protectedAcquisitions.size>0:protectedAcquisitions.has(String(id));},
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
        const m=a.metadata||{};
        // Preserve known legacy archive provenance (no files/raw data copied).
        // Runtime binding distinguishes the sanctioned future publish path.
        const canonical=canonicalAcquisition(a);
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
      onReadOnlyTableCommits(fn){
        if(typeof fn!=='function')throw new TypeError('Committed table listener required.');
        tableCommitListeners.add(fn);
        return ()=>{
          const removed=tableCommitListeners.delete(fn);
          if(!tableCommitListeners.size){tableCommits.clear();commitOverflow=false;}
          return removed;
        };
      },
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
    });
    return Object.freeze({api,committed,edited,removed,protect});
  }
  if(typeof module==='object'&&module.exports)module.exports=Object.freeze({createTableOwnerFeed});
  if(typeof window==='object')Object.defineProperty(window,'DKDSDataTableOwnerFactory',{value:createTableOwnerFeed,writable:false,configurable:false});
})();
