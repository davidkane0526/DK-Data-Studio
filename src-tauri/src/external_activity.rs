// A ZIP's dedicated window gets one read-only script grant derived from the
// immutable approved package. Never accept a renderer-supplied window spec.
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const ORIGIN: &str = "http://dkds-plugin.localhost/";

pub struct ExternalActivity {
    pub spec: Value,
    scripts: BTreeMap<String,String>,
    token: String,
    signed_bundled_digest:Option<String>,
}

fn add_script(files: &BTreeMap<String,String>, selected: &mut BTreeMap<String,String>, name: &str, capture:bool) -> Option<()> {
    if !name.ends_with(".js") { return None; }
    let value=files.get(name)?;
    if capture {selected.insert(name.to_owned(),value.clone());}
    Some(())
}

fn names(value: &Value) -> Option<Vec<String>> {
    if value.is_null() { return Some(vec![]); }
    value.as_array()?.iter().map(|item|item.as_str().map(str::to_owned)).collect()
}

fn dimensions(window: &Value) -> Option<(u64,u64,u64,u64)> {
    let get = |key:&str, default:u64| if window[key].is_null() {Some(default)} else {window[key].as_u64()};
    let (w,h,x,y)=(get("width",1280)?,get("height",820)?,get("minWidth",820)?,get("minHeight",560)?);
    ((320..=4096).contains(&w) && (240..=4096).contains(&h) && (320..=w).contains(&x) && (240..=h).contains(&y)).then_some((w,h,x,y))
}

fn dependencies(manifest: &Value) -> Option<Vec<String>> {
    let (allowed,implied):(Vec<String>,BTreeMap<String,Vec<String>>)=serde_json::from_str(
        include_str!(concat!(env!("OUT_DIR"),"/tauri-top-dependencies.json"))).ok()?;
    let mut deps=names(&manifest["window"]["dependencies"])?;
    if !deps.iter().all(|dep|allowed.contains(dep)) {return None;}
    for req in names(&manifest["requiresCore"])? {
        if let Some(required)=implied.get(&req) {
            for dep in required {
                if !deps.contains(dep) {deps.push(dep.clone());}
            }
        }
    }
    Some(deps)
}

// This fixed authority shape is separate from a generated-source provenance
// claim. Each package is still read from the exact locally approved ZIP.
pub(crate) fn pure_table_task(manifest:&Value)->bool {
    let w=&manifest["workspace"];let d=&manifest["window"];
    let empty=|v:&Value|v.is_null()||v.as_array().is_some_and(|v|v.is_empty());
    manifest["pluginType"]=="tool"&&manifest["apiVersion"]=="1.19.0"&&
        manifest["id"].as_str().is_some_and(|s|s.starts_with("generated.workflow.")&&s.ends_with(".cooperative"))&&
        w["activity"].as_str().is_some_and(|s|s.ends_with("-cooperative"))&&
        w["role"]=="top"&&w["routeOnly"]==true&&w["activity"]==d["activity"]&&d["persistence"]=="project"&&d["artifactHydration"]=="live"&&
        manifest["systemCritical"]!=true&&manifest["defaultSuper"]!=true&&w["defaultSuper"]!=true&&manifest["algorithmProvider"]!=true&&empty(&manifest["algorithmProvides"])&&
        manifest["entry"]=="plugin.js"&&manifest["scripts"]==json!(["plugin.js"])&&
        manifest["requiresCore"]==json!(["status","ui.workspace","ui.unit-templates","ui.pages","workspace","ui.activities","ui.top-workspace","execution.tasks","data.artifacts","data.sources","data.model","project","runtime"])&&
        manifest["capabilities"]==json!(["ui.page","ui.plugin-workspace","ui.top-workspace","data.scoped-sources","top.cooperative-hot-update","top.cooperative-pure-table.v1"])&&
        manifest["tasks"]==json!([{"id":"run-workflow","entry":"generated-table-transform-run-workflow.js"}])&&
        manifest["data"]["accepts"]==json!(["data.table"])&&manifest["data"]["produces"]==json!(["generated.table-transform"])&&
        empty(&manifest["styles"])&&empty(&d["scripts"])&&d["runtime"].is_null()&&empty(&d["dependencies"])&&
        manifest["platformPresentation"]==json!({"desktop":{"mode":"shared"},"mobile":{"mode":"adaptive"}})
}

pub fn manifest_activity(manifest:&Value)->Option<&str> {
    let w=&manifest["window"];
    let id=w["activity"].as_str()?;
    if !crate::plugin_stage::wire_id(id) || !matches!(w["persistence"].as_str().unwrap_or("project"),"project") ||
        manifest["algorithmProvider"].as_bool()==Some(true) ||
        (manifest["tasks"].as_array().is_some_and(|rows|!rows.is_empty())||manifest["capabilities"].as_array().is_some_and(|rows|rows.iter().any(|v|v=="top.cooperative-pure-table.v1")))&&!pure_table_task(manifest) ||
        !names(&manifest["algorithmCategories"])?.is_empty() ||
        manifest["pluginDependencies"].as_array().is_some_and(|rows|!rows.is_empty()) {
        return None;
    }
    Some(id)
}

impl ExternalActivity {
    pub fn make(manifest:&Value,files:&BTreeMap<String,String>, token:String)->Option<Self>{
        Self::make_scope(manifest,files,token,None)
    }

    // Only the official signature-verified DKTS route calls this. A generic
    // external ZIP remains forbidden from declaring task-backed TOP scopes.
    pub(crate) fn make_official_dkts(manifest:&Value,files:&BTreeMap<String,String>,token:String,baseline:&Value)->Option<Self>{
        const ID:&str="com.dkts.keithley-4200";
        const ACTIVITY:&str="dkts-keithley-4200";
        if manifest["id"]!=ID||manifest["window"]["activity"]!=ACTIVITY||manifest["window"]["persistence"]!="project"||
            baseline["pluginId"]!=ID||baseline["activity"]!=ACTIVITY||baseline["source"]!="builtin"||
            manifest["pluginDependencies"]!=baseline["packageManifest"]["pluginDependencies"]||
            manifest["requiresCore"]!=baseline["packageManifest"]["requiresCore"]||
            manifest["tasks"]!=baseline["packageManifest"]["tasks"] {return None;}
        Self::make_scope(manifest,files,token,Some(baseline))
    }

    // No public generic bundled override path. Only the separate signed
    // Pulse descriptor token can use the exact embedded worker contract.
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub(crate) fn make_verified_bundled_tool(verified:&crate::signed_bundled_tool::VerifiedBundledTool,token:String)->Option<Self>{
        let mut activity=Self::make_scope(verified.manifest(),verified.files(),token,Some(verified.baseline()))?;
        activity.spec["packageDigest"]=json!(verified.digest());activity.signed_bundled_digest=Some(verified.digest().into());
        Some(activity)
    }

    fn make_scope(manifest:&Value,files:&BTreeMap<String,String>,token:String,baseline:Option<&Value>)->Option<Self>{
        let capture=!token.is_empty();
        let activity=if baseline.is_some(){manifest["window"]["activity"].as_str()?}else{manifest_activity(manifest)?};
        let id=manifest["id"].as_str()?;
        let version=manifest["version"].as_str()?;
        let entry=manifest["entry"].as_str()?;
        let w=&manifest["window"];
        let (width,height,min_width,min_height)=dimensions(w)?;
        let desktop=&manifest["platformPresentation"]["desktop"];
        let mut package=names(&manifest["scripts"])?;
        if !package.iter().any(|s|s==entry) {package.push(entry.to_owned());}
        let support=names(&w["scripts"])?;
        let platform=names(&desktop["scripts"])?;
        let runtime=w["runtime"].as_str().unwrap_or("");
        let mut scripts=BTreeMap::new();
        for name in package.iter().chain(&support).chain(&platform) {add_script(files,&mut scripts,name,capture)?;}
        if !runtime.is_empty(){add_script(files,&mut scripts,runtime,capture)?;}
        let styles=names(&manifest["styles"])?;
        let platform_styles=names(&desktop["styles"])?;
        let mut css=BTreeMap::new();
        for name in styles.iter().chain(&platform_styles){
            if !name.ends_with(".css"){return None;}
            let value=files.get(name)?;
            if capture {css.insert(name.clone(),value.clone());}
        }
        let hydration=match w["artifactHydration"].as_str(){
            Some("project")=> "project", Some("live")=>"live", Some(_)=>return None,
            None if manifest["pluginType"]=="workbench" && manifest["data"]["accepts"].as_array().is_some_and(|a|!a.is_empty())=>"live",
            None=>"project"
        };
        // Only the exact bundled worker contract can use sealed Core worker
        // sources. Worker JS comes from the new verified ZIP, not the old bundle.
        if capture&&baseline.is_some(){
            for task in manifest["tasks"].as_array()?{
                let entry=task["entry"].as_str()?;
                add_script(files,&mut css,entry,true)?;
                for name in names(&task["imports"])? {add_script(files,&mut css,&name,true)?;}
            }
        }
        // Separate ordinary scoped worker grant. Preserve the signed bundled
        // worker/prelude route above unchanged.
        if baseline.is_none()&&pure_table_task(manifest){
            const WORKER:&str="generated-table-transform-run-workflow.js";
            if files.len()!=3||!["plugin.js","README.md",WORKER].iter().all(|name|files.contains_key(*name)){return None;}
            add_script(files,&mut css,WORKER,capture)?;
        }
        let title=w["title"].as_str().or(manifest["name"].as_str()).unwrap_or(activity);
        let mut spec=json!({
            "source":if baseline.is_some(){"override"}else{"external"},"mode":"dedicated","activity":activity,"pluginId":id,
            "entry":entry,"version":version,"revision":version,"title":title,
            "artifactHydration":hydration,"persistence":"project","prewarm":false,"reuse":true,
            "dependencies":dependencies(manifest)?,"width":width,"height":height,
            "minWidth":min_width,"minHeight":min_height,"runtime":runtime,
            "scripts":support,"packageScripts":package,"platformScripts":platform,
            "styles":styles,"platformStyles":platform_styles,"packageFiles":css,
            "platformPresentationMode":desktop["mode"].as_str().unwrap_or("shared"),
            "packageManifest":manifest,"scriptBase":format!("{ORIGIN}{token}/")
        });
        if let Some(baseline)=baseline{
            for key in ["taskCoreSources","themeProviders","algorithmProviders"]{
                if let Some(data)=baseline.get(key){spec[key]=data.clone();}
            }
        }
        Some(Self{spec,scripts,token,signed_bundled_digest:None})
    }

    pub(crate) fn signed_bundled_digest(&self)->Option<&str>{self.signed_bundled_digest.as_deref()}
    pub fn script(&self,path:&str)->Option<String>{
        let (token,name)=path.strip_prefix('/')?.split_once('/')?;
        if self.token.is_empty() || token!=self.token {return None;}
        self.scripts.get(name).cloned()
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugin_stage;
    use base64::{Engine,engine::general_purpose::STANDARD};
    use std::collections::BTreeSet;

    #[test]
    fn derives_grant_from_approved_zip_without_returning_script_source_in_the_bootstrap(){
        let bytes=STANDARD.decode(include_str!("../../tests/fixtures/tauri-format2-top-sample.b64").trim()).unwrap();
        let candidate=plugin_stage::verify(bytes,&BTreeSet::new()).unwrap();
        let p=candidate.files();
        let token="c".repeat(48);
        let w=ExternalActivity::make(&p.manifest,&p.files,token.clone()).unwrap();
        assert_eq!(w.spec["artifactHydration"],"live");
        assert!(w.spec["dependencies"].as_array().unwrap().contains(&json!("data-model")));
        assert_eq!(w.spec["packageScripts"],json!(["support.js","plugin.js"]));
        assert!(w.spec["packageFiles"]["plugin.js"].is_null());
        assert!(w.spec["packageFiles"]["fixture.css"].is_string());
        assert!(w.script(&format!("/{token}/support.js")).is_some());
        assert!(w.script(&format!("/{token}/opaque.txt")).is_none());
        assert!(w.script(&format!("/{token}/../support.js")).is_none());
        assert!(w.script("/main-owner-token/support.js").is_none());
        let no_grant=ExternalActivity::make(&p.manifest,&p.files,String::new()).unwrap();
        assert!(no_grant.script("//support.js").is_none());
        let mut unsupported=p.manifest.clone();
        for (key,value) in [
            ("dependencies",json!(["shell"])), ("activity",json!("../other")),
            ("persistence",json!("memory")), ("width",json!(5000))
        ] {
            unsupported["window"]=p.manifest["window"].clone();
            unsupported["window"][key]=value;
            assert!(ExternalActivity::make(&unsupported,&p.files,"t".into()).is_none(),"{key}");
        }
    }
}
