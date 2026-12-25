"""Opt-in prototype for an ordinary generated, single pure-table TOP tool.

Not wired to the default authoring UI or native TOP grant.  Existing generated
workbench manifests stay unchanged.  The separate identity is deliberate:
a previously installed package without the cooperative contract cannot be
made hot-unloadable by substituting the candidate's declaration.
"""
from __future__ import annotations

import copy
from pathlib import Path
from typing import Any

from dkds_plugin_gen import PluginBuilder, SpecError, _js, _var
from dkds_source_import import analyze, _write_plugin_zip
from dkds_table_transform_task import compile_table_transform_task


class CooperativePureTableBuilder(PluginBuilder):
    """One task, one archived DataTable, source selectors only; no host effects."""

    def _cooperative_contract(self):
        if self.spec["host"]["kind"] != "tool" or self.spec["host"]["defaultSuper"] or self.spec["host"]["window"]["persistence"] != "project" or self.spec["host"]["window"]["artifactHydration"] != "live":
            raise SpecError("Cooperative pure-table prototype requires a live project Tool")
        if self._stage_execution_plan is not None or len(self._portable_tasks) != 1 or self.spec.get("domainAdapter") or self.spec.get("surfaces") or self.spec.get("interaction"):
            raise SpecError("Cooperative pure-table prototype cannot own stages, domains, or additional surfaces")
        row = self._portable_tasks[0]
        denied = ("host_effects","domain_command","result_plots","result_tables","result_metrics","dynamic_table_plots","publish_tables","dynamic_publish_artifacts")
        if any(row.get(key) for key in denied) or len(row.get("dynamic_publish_tables", [])) != 1:
            raise SpecError("Only one fully archived table result, without host effects or live result projections, is supported")
        if len(self.spec["actions"]) != 1 or any(item["kind"] != "note" for item in self.spec["content"]):
            raise SpecError("Only the generated single-action note workspace is supported")
        fields = self.spec.get("parameters") or {}
        if fields.get("groups") or not fields.get("fields"):
            raise SpecError("Source picker fields required")
        ids = [field["id"] for field in fields["fields"]]
        bindings = list(row["input_bindings"].values())
        if any(field["type"] != "select" or field.get("binding") for field in fields["fields"]) or any(binding["kind"] != "artifact-table" or not binding.get("sourceField") for binding in bindings) or set(ids) != {binding["sourceField"] for binding in bindings}:
            raise SpecError("Only exact source-picker input bindings are supported")
        return row, ids, row["dynamic_publish_tables"][0]

    def manifest(self):
        self._cooperative_contract()
        manifest = super().manifest()
        for requirement in ("project","runtime"):
            if requirement not in manifest["requiresCore"]:
                manifest["requiresCore"].append(requirement)
        manifest["workspace"]["routeOnly"] = True
        manifest["capabilities"] += ["top.cooperative-hot-update", "top.cooperative-pure-table.v1"]
        return manifest

    def _parameter_field_source(self, field, host):
        # Existing Units own the source selector. Capture UI state, not data,
        # on explicit edits, so the native checkpoint can see the same slice.
        if field["type"] != "select" or field.get("binding"):
            raise SpecError("Cooperative pure-table source fields must be selects")
        name = _var(field["id"])
        value = field.get("value", field["options"][0]["value"])
        return [f"    const {name}=units.field.create({host},{{variant:'select',kind:'select',label:{_js(field['label'])},value:{_js(value)},options:{_js(field['options'])},onChange:()=>{{if(!__dkdsHotHeld&&!ctx.runtime?.hotUpdateStaged)ctx.project.capture();}}}});"]

    def _task_handlers_source(self):
        row, _, result = self._cooperative_contract()
        handler = self._task_handler_name(row["compiled"].task_id)
        lines = super()._task_handlers_source()
        old = f"    async function {handler}(__dkdsCommandArgs=null,__dkdsWantsHostEffects=null){{"
        if lines.count(old) != 1:
            raise SpecError("Generated task handler contract changed")
        lines[lines.index(old)] = old.replace(handler+"(", handler+"_body(__dkdsRunId,", 1)
        archive_id = "id:" + _js(result["id"])
        matches = [i for i, line in enumerate(lines) if "ctx.data.model.createTable(" in line and archive_id in line]
        if len(matches) != 1:
            raise SpecError("Generated single archive identity seam changed")
        lines[matches[0]] = lines[matches[0]].replace(archive_id, "id:__dkdsRunId", 1)
        publication = [i for i, line in enumerate(lines) if "ctx.data.artifacts.publish(__dkdsDynamicArtifact_0);" in line]
        if len(publication) != 1:
            raise SpecError("Generated single archive publication seam changed")
        lines.insert(publication[0], "        if((ctx.data.artifacts.listMetadata({id:__dkdsRunId,includeTransient:true})||[]).length)throw new Error('Generated archive ID occupied before publication');")
        lines += [
            f"    async function {handler}(...args){{",
            "      if(__dkdsHotHeld||ctx.runtime?.hotUpdateStaged===true||__dkdsHotRetired)throw new Error('Generated task is paused for update');",
            "      if(__dkdsHotPending)throw new Error('Generated task is already running');",
            "      if(__dkdsHotPrune())ctx.project.capture();",
            "      if(__dkdsHotBacklog()>=64)throw new Error('64 completed results are still awaiting owning-project synchronization; no new task started.');",
            "      const runId=__dkdsHotNextId();__dkdsHotPending++;try{",
            f"        const result=await {handler}_body(runId,...args);",
            "        const archived=__dkdsHotResultRow(runId);if(!archived){__dkdsHotResultMissing=true;throw new Error('Generated result has no canonical archived table');}",
            "        __dkdsHotCompleted.push({id:runId,parents:[...archived.lineage.parents]});__dkdsHotResultMissing=false;__dkdsHotResultId=runId;__dkdsHotPrune();ctx.project.capture();return result;",
            "      }catch(error){if(__dkdsHotResultId&&!__dkdsHotResultRow(__dkdsHotResultId))__dkdsHotResultMissing=true;throw error;}",
            "      finally{__dkdsHotPending--;}",
            "    }",
        ]
        return lines

    def render_plugin_js(self):
        _, ids, expected = self._cooperative_contract()
        original = super().render_plugin_js()
        early = "    const disposables=[];"
        end = "    return {deactivate(){for(const item of disposables.reverse())try{item?.dispose?.();}catch{};workbench?.dispose?.();}};"
        if original.count(early) != 1 or original.count(end) != 1:
            raise SpecError("Generated lifecycle seam changed")
        original = original.replace(early, early+"\n    let __dkdsHotHeld=null,__dkdsHotPending=0,__dkdsHotRetired=false,__dkdsHotResultId=null,__dkdsHotCompleted=[],__dkdsHotSequence=0,__dkdsHotResultMissing=false,__dkdsHotCandidate=null,__dkdsHotRestored=false;", 1)
        # Native dedicated TOP does not receive Electron's remote data-source
        # capability snapshot. Only this opt-in subtype may derive its source
        # selector from the already-owned, canonical artifact metadata. Do not
        # treat arbitrary analysis, transient, or other-consumer rows as input.
        source_read = "ctx.data.sources.list()"
        if original.count(source_read) != 2:
            raise SpecError("Generated source-picker contract changed")
        original = original.replace(source_read, "__dkdsHotSourceRows()")
        read_source = r'''
    function __dkdsHotSourceRows(){
      const assigned=ids=>ids===undefined||(Array.isArray(ids)&&(ids.includes('*')||ids.includes(manifest.id)));
      const available=ctx.data.sources.list();
      if(Array.isArray(available)&&available.length)return available.filter(row=>row?.kind==='data.table'&&!row.excluded&&assigned(row.assignments));
      if(ctx.runtime?.isAuxiliaryWindow!==true)return [];
      const metadata=ctx.data.artifacts.listMetadata({includeTransient:false})||[];
      return metadata.filter(row=>row?.kind==='data.table'&&row.transient!==true&&row.metadata?.importedSource===true&&row.metadata?.excluded!==true&&assigned(row.metadata?.dataAssignments)).map(row=>({
        artifactId:String(row.id||''),name:String(row.name||row.id||''),sourceName:String(row.source?.name||row.name||''),sourcePath:String(row.source?.path||''),kind:'data.table',semanticType:String(row.semanticType||'')
      })).filter(row=>row.artifactId);
    }
'''
        original = original.replace(early, early+read_source, 1)
        field_map = ",".join(f"{_js(field)}:{_var(field)}.control" for field in ids)
        expected_json = _js({"id":expected["id"],"semanticType":expected["semanticType"]})
        lifecycle = r'''
    const __dkdsHotControls=Object.freeze({FIELD_MAP});
    const __dkdsHotExpected=Object.freeze(EXPECTED);
    function __dkdsHotOwnedId(id){
      if(id===__dkdsHotExpected.id)return true;
      const prefix=__dkdsHotExpected.id+'.run-';
      return typeof id==='string'&&id.startsWith(prefix)&&/^[1-9][0-9]*$/.test(id.slice(prefix.length))&&Number.isSafeInteger(Number(id.slice(prefix.length)));
    }
    function __dkdsHotNextId(){
      if(!Number.isSafeInteger(__dkdsHotSequence)||__dkdsHotSequence>=Number.MAX_SAFE_INTEGER)throw Error('Generated result identity exhausted');
      // Never replace an existing canonical or transient artifact. Recovered
      // sequence gaps/collisions are skipped, including older project data.
      for(;;){
        if(__dkdsHotSequence>=Number.MAX_SAFE_INTEGER)throw Error('Generated result identity exhausted');
        const id=__dkdsHotExpected.id+'.run-'+(++__dkdsHotSequence);
        if(!(ctx.data.artifacts.listMetadata({id,includeTransient:true})||[]).length)return id;
      }
    }
    function __dkdsHotResultRow(id){
      if(!__dkdsHotOwnedId(id))return null;
      const row=(ctx.data.artifacts.listMetadata({id,includeTransient:false})||[])[0];
      return row?.id===id&&row.kind==='data.table'&&row.semanticType===__dkdsHotExpected.semanticType&&row.transient!==true&&row.metadata?.importedSource!==true&&row.lineage?.producer===manifest.id&&row.lineage?.role==='analysis'&&row.lineage?.operation==='run-workflow'&&Array.isArray(row.lineage.parents)&&row.lineage.parents.length&&row.lineage.parents.every(p=>typeof p==='string'&&!!p&&p!==id)?row:null;
    }
    const __dkdsHotAck=id=>ctx.data.artifacts.ownerAcknowledged?.(id)===true;
    const __dkdsHotBacklog=()=>__dkdsHotCompleted.filter(row=>!__dkdsHotAck(row.id)).length;
    function __dkdsHotPrune(){
      if(__dkdsHotHeld||ctx.runtime?.hotUpdateStaged===true||__dkdsHotRetired||typeof ctx.data.artifacts.ownerAcknowledged!=='function')return false;
      const kept=__dkdsHotCompleted.filter(row=>row.id===__dkdsHotResultId||!__dkdsHotAck(row.id));
      if(kept.length===__dkdsHotCompleted.length)return false;
      __dkdsHotCompleted=kept;return true;
    }
    function __dkdsHotCompletedValid(receipts,latest,seq){
      if(!Array.isArray(receipts)||receipts.length>65||!Number.isSafeInteger(seq)||seq<0||latest!==(receipts.at(-1)?.id||null))return false;
      const seen=new Set();
      for(const receipt of receipts){
        if(!receipt||seen.has(receipt.id)||!Array.isArray(receipt.parents))return false;
        const row=__dkdsHotResultRow(receipt.id);if(!row||JSON.stringify(row.lineage.parents)!==JSON.stringify(receipt.parents))return false;
        if(receipt.id!==__dkdsHotExpected.id&&Number(receipt.id.slice((__dkdsHotExpected.id+'.run-').length))>seq)return false;
        seen.add(receipt.id);
      }
      return true;
    }
    const __dkdsHotSources=()=>Object.fromEntries(Object.entries(__dkdsHotControls).map(([id,control])=>[id,String(control.value||'')]));
    const __dkdsHotSlice=()=>({schema:'dkds.generated-pure-table.v2',sources:__dkdsHotSources(),resultId:__dkdsHotResultId,runSequence:__dkdsHotSequence,completed:__dkdsHotCompleted.map(row=>({id:row.id,parents:[...row.parents]}))});
    const __dkdsHotSourcesValid=sources=>sources&&Object.keys(sources).sort().join('|')===Object.keys(__dkdsHotControls).sort().join('|')&&Object.entries(sources).every(([id,value])=>typeof value==='string'&&Array.from(__dkdsHotControls[id].options||[]).some(option=>String(option.value)===value));
    function __dkdsHotRestore(data){
      // Only a normal open may normalize the earlier experimental fixed-ID
      // schema; a staged candidate must preserve its exact v2 checkpoint.
      if(data?.schema==='dkds.generated-pure-table.v1'&&ctx.runtime?.hotUpdateStaged!==true){
        const old=data.resultId===__dkdsHotExpected.id?__dkdsHotResultRow(data.resultId):null;
        if(data.resultId===null||old)data={schema:'dkds.generated-pure-table.v2',sources:data.sources,resultId:data.resultId,runSequence:0,completed:old?[{id:old.id,parents:[...old.lineage.parents]}]:[]};
      }
      if(!data||data.schema!=='dkds.generated-pure-table.v2'||!__dkdsHotSourcesValid(data.sources)||!__dkdsHotCompletedValid(data.completed,data.resultId,data.runSequence)){
        if(ctx.runtime?.hotUpdateStaged===true)throw new Error('Generated cooperative checkpoint unavailable');
        return;
      }
      for(const [id,value] of Object.entries(data.sources))__dkdsHotControls[id].value=value;
      __dkdsHotResultId=data.resultId;__dkdsHotSequence=data.runSequence;__dkdsHotCompleted=data.completed.map(row=>({id:row.id,parents:[...row.parents]}));__dkdsHotResultMissing=false;__dkdsHotRestored=true;
    }
    function __dkdsHotSerialize(){
      const value=__dkdsHotSlice();
      if(__dkdsHotHeld&&(!__dkdsHotHeld.taskLease.verify()||JSON.stringify(value)!==__dkdsHotHeld.checkpoint))throw new Error('Generated owner changed while frozen');
      return value;
    }
    ctx.project.registerSlice('generated-pure-table',{serialize:__dkdsHotSerialize,restore:__dkdsHotRestore,reset(){for(const field of Object.values(__dkdsHotControls))field.value='';__dkdsHotResultId=null;__dkdsHotCompleted=[];__dkdsHotSequence=0;__dkdsHotResultMissing=false;__dkdsHotRestored=false;}});
    const __dkdsHotKeys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
    const __dkdsHotExact=owner=>ctx.runtime?.isAuxiliaryWindow===true&&__dkdsHotKeys.every(key=>typeof owner?.[key]==='string'&&!!owner[key])&&owner.pluginId===manifest.id&&owner.activityId===manifest.workspace.activity&&owner.version===manifest.version;
    const __dkdsHotSame=(a,b)=>__dkdsHotKeys.every(key=>a?.[key]===b?.[key]);
    const __dkdsHotMatches=request=>__dkdsHotCandidate&&__dkdsHotExact(request?.owner)&&__dkdsHotSame(request.owner,__dkdsHotCandidate.owner)&&request.checkpointReceipt===__dkdsHotCandidate.receipt;
    const __dkdsHotValid=()=>!__dkdsHotPending&&!__dkdsHotResultMissing&&__dkdsHotSourcesValid(__dkdsHotSources())&&__dkdsHotCompletedValid(__dkdsHotCompleted,__dkdsHotResultId,__dkdsHotSequence);
    return {
      prepareHotUpdate(owner){
        if(!__dkdsHotExact(owner)||__dkdsHotHeld||__dkdsHotRetired||ctx.runtime?.hotUpdateStaged===true||!__dkdsHotValid())return {ready:false};
        const taskLease=ctx.tasks?.holdIdleForUpdate?.();if(!taskLease?.verify?.()){taskLease?.release?.();return {ready:false};}
        const lease={owner:Object.freeze({...owner}),taskLease,checkpoint:JSON.stringify(__dkdsHotSlice())};__dkdsHotHeld=lease;let released=false;
        return {ready:true,owner:lease.owner,release(){if(released)return true;if(__dkdsHotHeld!==lease||!lease.taskLease.release())return false;__dkdsHotHeld=null;released=true;return true;}};
      },
      hotUpdateReady(request){
        if(__dkdsHotCandidate)return __dkdsHotMatches(request)&&__dkdsHotCandidate.phase==='ready';
        if(ctx.runtime?.hotUpdateStaged!==true||!__dkdsHotRestored||!__dkdsHotExact(request?.owner)||typeof request.checkpointReceipt!=='string'||!request.checkpointReceipt||!__dkdsHotValid())return false;
        const taskLease=ctx.tasks?.holdIdleForUpdate?.();if(!taskLease?.verify?.()){taskLease?.release?.();return false;}
        __dkdsHotCandidate={owner:Object.freeze({...request.owner}),receipt:request.checkpointReceipt,phase:'ready',taskLease};return true;
      },
      commitHotUpdate(request){if(!__dkdsHotMatches(request)||!['ready','committed'].includes(__dkdsHotCandidate.phase)||!__dkdsHotCandidate.taskLease?.verify()||!__dkdsHotValid())return false;__dkdsHotCandidate.phase='committed';return true;},
      publishHotUpdate(request){if(!__dkdsHotMatches(request)||!['committed','published'].includes(__dkdsHotCandidate.phase)||!__dkdsHotValid())return false;if(__dkdsHotCandidate.phase==='published')return true;if(!__dkdsHotCandidate.taskLease?.verify()||!__dkdsHotCandidate.taskLease.release())return false;__dkdsHotCandidate.taskLease=null;__dkdsHotCandidate.phase='published';return true;},
      rollbackHotUpdate(request){if(!__dkdsHotMatches(request))return false;if(__dkdsHotCandidate.taskLease&&!__dkdsHotCandidate.taskLease.release())return false;__dkdsHotCandidate.taskLease=null;__dkdsHotCandidate.phase='rolled-back';return true;},
      deactivate(){__dkdsHotRetired=true;__dkdsHotHeld?.taskLease.release();__dkdsHotHeld=null;__dkdsHotCandidate?.taskLease?.release();for(const item of disposables.reverse())try{item?.dispose?.();}catch{};workbench?.dispose?.();}
    };'''
        return original.replace(end, lifecycle.replace("FIELD_MAP",field_map).replace("EXPECTED",expected_json), 1)


def build_cooperative_source_package(path: str | Path, version: str = "1.0.0") -> dict[str, Any]:
    """Separate opt-in artifact, built from the real static source importer."""
    source = Path(path).expanduser().resolve()
    workflow = analyze(source)["sourceModel"]["workflow"]
    blueprint = workflow["blueprint"]
    if not blueprint["buildable"] or blueprint["task"].get("hostEffects"):
        raise SpecError("Source is not a closed pure-table workflow")
    spec = copy.deepcopy(blueprint["spec"])
    spec["plugin"]["id"] += ".cooperative"
    spec["plugin"]["version"] = version
    spec["plugin"]["name"] += " · Cooperative"
    spec["workspace"]["activity"] += "-cooperative"
    spec["page"]["id"] += "-cooperative"
    spec["host"]["kind"] = "tool"
    builder = CooperativePureTableBuilder(spec)
    task = copy.deepcopy(blueprint["task"])
    for output in task["dynamicPublishTables"]:
        output["id"] = spec["plugin"]["id"] + "." + output["id"]
    compiled = compile_table_transform_task(workflow["tableTransformPlan"],task["id"])
    builder.add_compiled_task(compiled,action_id=task["actionId"],input_bindings=task["inputBindings"],result_tables=task["resultTables"],result_metrics=task["resultMetrics"],dynamic_publish_tables=task["dynamicPublishTables"],dynamic_publish_artifacts=task["dynamicPublishArtifacts"],dynamic_table_plots=task["dynamicTablePlots"],host_effects=task["hostEffects"],success_status=task["successStatus"])
    return builder.package()


def main():
    import argparse
    parser=argparse.ArgumentParser(description="Opt-in generated pure-table cooperative lifecycle prototype (no native route activation)")
    parser.add_argument("source",type=Path)
    parser.add_argument("package",type=Path)
    parser.add_argument("--version",default="1.0.0")
    args=parser.parse_args()
    _write_plugin_zip(args.package,build_cooperative_source_package(args.source,args.version))


if __name__ == "__main__":
    main()
