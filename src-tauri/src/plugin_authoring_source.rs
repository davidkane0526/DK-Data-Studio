//! Host-only inputs for the fixed SDK compiler, not an IPC or execution surface.
use std::{
    fs,
    io::{self, Read},
    path::Path,
};

const MAX_SOURCE_BYTES: usize = 4 * 1024 * 1024;

// Embed the exact canonical SDK inputs; no directory scanning or caller-selected scripts.
const SDK_SOURCES: [(&str, &[u8]); 6] = [
    (
        "dkds_source_import.py",
        include_bytes!("../../sdk/python/dkds_source_import.py"),
    ),
    (
        "dkds_source_workflow.py",
        include_bytes!("../../sdk/python/dkds_source_workflow.py"),
    ),
    (
        "dkds_table_transform.py",
        include_bytes!("../../sdk/python/dkds_table_transform.py"),
    ),
    (
        "dkds_table_transform_task.py",
        include_bytes!("../../sdk/python/dkds_table_transform_task.py"),
    ),
    (
        "dkds_plugin_gen.py",
        include_bytes!("../../sdk/python/dkds_plugin_gen.py"),
    ),
    (
        "dkds_portable_task.py",
        include_bytes!("../../sdk/python/dkds_portable_task.py"),
    ),
];

#[derive(Debug)]
pub(crate) struct PickedSource {
    pub(crate) name: String,
    bytes: Box<[u8]>,
}

fn regular(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            // FILE_ATTRIBUTE_REPARSE_POINT
            return false;
        }
    }
    meta.file_type().is_file()
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Choose a regular .py or .ipynb file no larger than 4 MiB.",
    )
}

// Call only with a file returned by the native picker. Once this returns,
// analyze and build must consume these same bytes, never reopen the selection.
pub(crate) fn snapshot_picked_source(path: &Path) -> io::Result<PickedSource> {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(invalid)?;
    let ext = path
        .extension()
        .and_then(|ext| ext.to_str())
        .ok_or_else(invalid)?;
    if !(ext.eq_ignore_ascii_case("py") || ext.eq_ignore_ascii_case("ipynb")) {
        return Err(invalid());
    }

    let before = fs::symlink_metadata(path)?;
    if !regular(&before) || before.len() > MAX_SOURCE_BYTES as u64 {
        return Err(invalid());
    }

    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Open the reparse point itself so a replacement between the two
        // metadata checks never follows the final path component.
        options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let file = options.open(path)?;
    let opened = file.metadata()?;
    if !regular(&opened) || opened.len() > MAX_SOURCE_BYTES as u64 {
        return Err(invalid());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if (before.dev(), before.ino()) != (opened.dev(), opened.ino()) {
            return Err(invalid());
        }
    }
    let bytes = read_bounded(file)?;
    Ok(PickedSource {
        name: name.to_owned(),
        bytes,
    })
}

fn read_bounded(reader: impl Read) -> io::Result<Box<[u8]>> {
    let mut bytes = Vec::new();
    reader
        .take((MAX_SOURCE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() > MAX_SOURCE_BYTES {
        return Err(invalid());
    }
    Ok(bytes.into_boxed_slice())
}

// Private injection point: a future host adapter must obtain this path from a
// vetted bundled or administrator-provisioned resource, never from the renderer.
#[derive(Clone)]
pub(crate) struct TrustedPython(std::path::PathBuf);

// Build supplies an inventory from the vetted, pinned Windows embeddable
// archive. Do not derive it from the installed directory at runtime.
// Validation assumes an application-owned resource directory (installer ACL).
struct PythonResource<'a> {
    dll: &'a str,
    files: &'a [(&'a str, [u8; 32])],
}

impl PythonResource<'_> {
    // The caller is the platform host's installed resource path provider, not
    // a path supplied in an invocation payload. No alternate paths are tried.
    fn resolve_installed(&self, installed_resources: &Path) -> Result<TrustedPython, &'static str> {
        self.verify(&installed_resources.join("dkds-python-embed"))
    }

    fn verify(&self, root: &Path) -> Result<TrustedPython, &'static str> {
        use sha2::{Digest, Sha256};
        use std::collections::BTreeMap;
        const FAIL: &str = "Bundled compiler resource failed provenance verification.";
        const MAX_FILE: usize = 32 * 1024 * 1024;
        const MAX_TOTAL: u64 = 64 * 1024 * 1024;
        if !root.is_absolute()
            || !fs::symlink_metadata(root).is_ok_and(|meta| {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x400 != 0 {
                        return false;
                    }
                }
                meta.file_type().is_dir()
            })
            || !(6..=128).contains(&self.files.len())
        {
            return Err(FAIL);
        }
        let stem = self.dll.strip_suffix(".dll").ok_or(FAIL)?;
        let minor = stem.strip_prefix("python3").ok_or(FAIL)?;
        if !(1..=2).contains(&minor.len()) || !minor.bytes().all(|b| b.is_ascii_digit()) {
            return Err(FAIL);
        }
        let library = format!("{stem}.zip");
        let pth = format!("{stem}._pth");
        let mut expected = BTreeMap::new();
        for (name, digest) in self.files {
            if name.is_empty()
                || name.len() > 100
                || name.ends_with('.')
                || name.starts_with('.')
                || !name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                || expected.insert(name.to_ascii_lowercase(), digest).is_some()
            {
                return Err(FAIL);
            }
        }
        for required in [
            "python.exe",
            "python3.dll",
            self.dll,
            &library,
            &pth,
            "license.txt",
        ] {
            if !expected.contains_key(required) {
                return Err(FAIL);
            }
        }
        let mut size = 0_u64;
        for entry in fs::read_dir(root).map_err(|_| FAIL)? {
            let entry = entry.map_err(|_| FAIL)?;
            let name = entry.file_name().into_string().map_err(|_| FAIL)?;
            let digest = expected.remove(&name.to_ascii_lowercase()).ok_or(FAIL)?;
            let meta = fs::symlink_metadata(entry.path()).map_err(|_| FAIL)?;
            if !regular(&meta) || meta.len() == 0 || meta.len() > MAX_FILE as u64 {
                return Err(FAIL);
            }
            size = size
                .checked_add(meta.len())
                .filter(|total| *total <= MAX_TOTAL)
                .ok_or(FAIL)?;
            let bytes = read_output(&entry.path(), MAX_FILE).map_err(|_| FAIL)?;
            let actual: [u8; 32] = Sha256::digest(&bytes).into();
            if bytes.len() as u64 != meta.len() || &actual != digest {
                return Err(FAIL);
            }
            if name.eq_ignore_ascii_case(&pth) {
                let search = std::str::from_utf8(&bytes).map_err(|_| FAIL)?;
                let entries = search
                    .lines()
                    .map(str::trim)
                    .filter(|line| !line.is_empty() && !line.starts_with('#'))
                    .collect::<Vec<_>>();
                if entries != [library.as_str(), "."] {
                    return Err(FAIL);
                }
            }
        }
        if !expected.is_empty() {
            return Err(FAIL);
        }
        TrustedPython::from_vetted_path(&root.join("python.exe")).map_err(|_| FAIL)
    }
}

/// Checked-in inventory derived only after verifying the published PSF archive
/// SHA256 52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964.
/// The resource directory must be supplied by the native install at build time.
pub(crate) fn installed_python(root: &Path) -> Result<TrustedPython, &'static str> {
    use serde::Deserialize;
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Inventory {
        schema: u32,
        dll: String,
        files: Vec<(String, [u8; 32])>,
    }
    static PIN: std::sync::LazyLock<Inventory> = std::sync::LazyLock::new(|| {
        serde_json::from_str(include_str!("python-3.14.11-embed-amd64.inventory.json"))
            .expect("audited Python artifact inventory")
    });
    if PIN.schema != 1 {
        return Err("Invalid bundled Python inventory.");
    }
    let files = PIN
        .files
        .iter()
        .map(|(name, hash)| (name.as_str(), *hash))
        .collect::<Vec<_>>();
    PythonResource {
        dll: &PIN.dll,
        files: &files,
    }
    .resolve_installed(root)
}

impl TrustedPython {
    fn from_vetted_path(path: &Path) -> Result<Self, &'static str> {
        if !path.is_absolute() || !fs::symlink_metadata(path).is_ok_and(|meta| regular(&meta)) {
            return Err("Trusted compiler interpreter is unavailable.");
        }
        let canonical = path
            .canonicalize()
            .map_err(|_| "Trusted compiler interpreter is unavailable.")?;
        Ok(Self(canonical))
    }

    fn run(&self, sdk: &Path, args: &[&std::ffi::OsStr]) -> Result<(), &'static str> {
        // Isolated interpreter excludes the selected source directory and user
        // import configuration. Insert exactly the sealed compiler SDK location.
        const BOOT: &str = concat!(
            "import os,runpy,sys;",
            "root=os.getcwd();sys.path.insert(0,root);",
            "script=os.path.join(root,'dkds_source_import.py');",
            "sys.argv=[script,*sys.argv[1:]];runpy.run_path(script,run_name='__main__')"
        );
        use std::{
            process::{Command, Stdio},
            time::{Duration, Instant},
        };
        let mut command = Command::new(&self.0);
        command
            .args(["-I", "-S", "-B", "-X", "utf8", "-c", BOOT])
            .args(args)
            .current_dir(sdk)
            .env_clear()
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
            if let Some(root) = std::env::var_os("SystemRoot") {
                command.env("SystemRoot", root);
            }
        }
        let mut child = command
            .spawn()
            .map_err(|_| "Unable to start the trusted compiler.")?;
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => return Ok(()),
                Ok(Some(_)) => return Err("Source compiler rejected the input."),
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(20))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Source compiler did not finish in time.");
                }
            }
        }
    }
}

pub(crate) struct AuthoringSession {
    interpreter: TrustedPython,
    work: tempfile::TempDir,
    source: std::path::PathBuf,
    pub(crate) analysis: serde_json::Value,
    pub(crate) expires: std::time::Instant,
}

fn create_payload(path: &Path, bytes: &[u8]) -> io::Result<()> {
    use std::io::Write;
    fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)?
        .write_all(bytes)
}

fn read_output(path: &Path, limit: usize) -> Result<Vec<u8>, &'static str> {
    let file = fs::File::open(path).map_err(|_| "Compiler output is missing.")?;
    if !file
        .metadata()
        .is_ok_and(|meta| regular(&meta) && meta.len() <= limit as u64)
    {
        return Err("Compiler output is invalid or too large.");
    }
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Compiler output cannot be read.")?;
    if bytes.len() > limit {
        return Err("Compiler output is too large.");
    }
    Ok(bytes)
}

const TABLE_WORKFLOW: &str = "workflow:table-transform";
const MULTI_WORKFLOW: &str = "workflow:multi-action";
const COMPOSITION: &str = "/sourceModel/workflow/composition";

// Accept only the sealed compiler's pure, bounded table-stage graph. This
// adds no interpreter or host I/O and never reads the selected data sources.
fn pure_composition(analysis: &serde_json::Value) -> Option<&serde_json::Value> {
    use std::collections::BTreeSet;
    let c = analysis.pointer(COMPOSITION)?;
    if !supports_table_workflow(analysis)
        || c["schema"] != "dkds.workflow-composition.v1"
        || c["candidateId"] != MULTI_WORKFLOW
        || c["buildable"] != true
        || !c["diagnostics"].as_array()?.is_empty()
        || c["stageExecutionPlan"]["schema"] != "dkds.stage-execution-plan.v1" { return None; }
    let roots = slice_ids(analysis)?;
    let stages = c["stages"].as_array()?;
    let plan = c["stageExecutionPlan"]["stages"].as_array()?;
    let actions = c["spec"]["actions"].as_array()?;
    if !(2..=8).contains(&stages.len()) || roots.len()!=stages.len()
        || plan.len()!=stages.len() || actions.len()!=stages.len()
        || c["preview"]["selectedRootIds"] != serde_json::json!(roots) { return None; }
    let mut seen_roots = BTreeSet::new();
    let mut seen_stages = BTreeSet::new();
    let mut seen_tasks = BTreeSet::new();
    for (i, stage) in stages.iter().enumerate() {
        let row = &plan[i];
        let root = stage["rootId"].as_str()?;
        let id = stage["id"].as_str()?;
        let action = stage["actionId"].as_str()?;
        let task = stage["taskId"].as_str()?;
        if !roots.iter().any(|r| r==root) || !seen_roots.insert(root)
            || id.is_empty() || id.len()>160 || !id.bytes().all(|b| b.is_ascii_alphanumeric()||b==b'-')
            || seen_stages.contains(id) || !seen_tasks.insert(task)
            || action!=format!("run-{id}") || task!=format!("task-{id}")
            || actions[i]["id"]!=action || stage["task"]["actionId"]!=action || stage["task"]["id"]!=task
            || stage["order"]!=serde_json::json!(i+1) || stage["valueKind"]!="table"
            || stage["buildable"]!=true || !stage["hostEffects"].as_array()?.is_empty()
            || !stage["task"]["hostEffects"].as_array()?.is_empty()
            || row["stageId"]!=id || row["actionId"]!=action || row["taskId"]!=task { return None; }
        let parents = row["prerequisiteStageIds"].as_array()?;
        let parent_tasks = row["prerequisiteTaskIds"].as_array()?;
        let deps = stage["artifactDependencies"].as_array()?;
        if parents.len()!=parent_tasks.len() || parents.len()!=deps.len() { return None; }
        for (j, parent) in parents.iter().enumerate() {
            let parent_id = parent.as_str()?;
            if !seen_stages.contains(parent_id) || parent_tasks[j]!=format!("task-{parent_id}")
                || deps[j]["producerStageId"]!=parent_id { return None; }
            let producer = stages[..i].iter().find(|s|s["id"]==parent_id)?;
            let artifact = &producer["publishedArtifact"];
            if deps[j]["artifactId"]!=artifact["artifactId"] || deps[j]["semanticType"]!=artifact["semanticType"]
                || deps[j]["artifactKind"]!="data.table" { return None; }
        }
        seen_stages.insert(id);
        let published=&stage["publishedArtifact"];
        let expected=row["expectedArtifacts"].as_array()?;
        if expected.len()!=1 || expected[0]["artifactId"]!=published["artifactId"]
            || expected[0]["kind"]!="data.table" || expected[0]["semanticType"]!=published["semanticType"] { return None; }
    }
    Some(c)
}

fn verify_composition_archive(analysis:&serde_json::Value, report:&serde_json::Value,
    zip:&crate::plugin_zip::PluginZip) -> bool {
    let Some(c)=pure_composition(analysis) else { return false; };
    let Some(stages)=c["stages"].as_array() else { return false; };
    let Some(tasks)=zip.manifest["tasks"].as_array() else { return false; };
    if tasks.len()!=stages.len() || report["blueprint"]!=*c
        || report["sourceExecuted"]!=false || report["pythonRuntimeRequiredByPlugin"]!=false
        || report["source"]["candidateId"]!=MULTI_WORKFLOW
        || report["source"]["selectedRootIds"]!=c["preview"]["selectedRootIds"]
        || zip.manifest["id"]!=c["spec"]["plugin"]["id"] || zip.manifest["entry"]!="plugin.js"
        || zip.manifest["scripts"]!=serde_json::json!(["plugin.js"]) { return false; }
    let Some(core)=zip.manifest["requiresCore"].as_array() else { return false; };
    if core.iter().any(|v| !matches!(v.as_str(),Some("status"|"ui.workspace"|"ui.unit-templates"|"ui.pages"|"workspace"|"ui.activities"|"ui.top-workspace"|"ui.scientific-plot"|"ui.group-area"|"ui.plot-views"|"ui.portable"|"ui.table"|"parameters"|"execution.tasks"|"data.artifacts"|"data.sources"|"data.model"))) { return false; }
    let Some(caps)=zip.manifest["capabilities"].as_array() else { return false; };
    if caps.iter().any(|v| !matches!(v.as_str(),Some("ui.page"|"ui.plugin-workspace"|"ui.top-workspace"|"ui.scientific-plot"|"ui.group-area"|"ui.portable"|"ui.table"|"data.scoped-sources"))) { return false; }
    if zip.manifest.get("pluginDependencies").is_some() || zip.files.len()!=tasks.len()+2
        || !zip.files.contains_key("plugin.js") || !zip.files.contains_key("README.md") { return false; }
    for (stage,task) in stages.iter().zip(tasks) {
        let Some(id)=stage["taskId"].as_str() else { return false; };
        let entry=format!("generated-table-transform-{id}.js");
        if task!=&serde_json::json!({"id":id,"entry":&entry}) || !zip.files.get(&entry).is_some_and(|body|body.contains("DKDSTaskDefinition")) { return false; }
    }
    true
}

const WORKFLOW_SLICE: &str = "/sourceModel/workflow/tableTransformPlan/workflowSlice";

pub(crate) struct RootSelection {
    pub(crate) ids: Option<Vec<String>>,
    analysis: serde_json::Value,
}

// Retain the verified pure-table boundary for every candidate.
fn pure_table_slice(analysis: &serde_json::Value) -> bool {
    let Some(workflow) = analysis.pointer("/sourceModel/workflow") else { return false; };
    workflow.get("sourceExecuted").and_then(serde_json::Value::as_bool) == Some(false)
        && workflow.pointer("/blueprint/candidateId").and_then(serde_json::Value::as_str) == Some(TABLE_WORKFLOW)
        && matches!(workflow.pointer("/tableTransformPlan/workflowSlice/selectionMode").and_then(serde_json::Value::as_str), Some("all-observable" | "explicit"))
        && workflow.pointer("/tableTransformPlan/execution/hostEffects").and_then(serde_json::Value::as_array).is_some_and(Vec::is_empty)
}
fn supports_table_workflow(analysis: &serde_json::Value) -> bool {
    pure_table_slice(analysis)
        && analysis.pointer("/sourceModel/workflow/blueprint/buildable").and_then(serde_json::Value::as_bool) == Some(true)
        && analysis.pointer("/sourceModel/workflow/tableTransformPlan/execution/executable").and_then(serde_json::Value::as_bool) == Some(true)
}
fn slice_ids(analysis: &serde_json::Value) -> Option<Vec<String>> {
    analysis.pointer(&format!("{WORKFLOW_SLICE}/selectedRootIds"))?.as_array()?
        .iter().map(|row| row.as_str().map(str::to_owned)).collect()
}

impl AuthoringSession {
    pub(crate) fn analyze(
        interpreter: &TrustedPython,
        input: PickedSource,
    ) -> Result<Self, &'static str> {
        use std::ffi::OsStr;
        use std::time::{Duration, Instant};
        const RESOURCE_ERROR: &str = "Cannot prepare the private compiler workspace.";
        let work = tempfile::Builder::new()
            .prefix("dkds-authoring-")
            .tempdir()
            .map_err(|_| RESOURCE_ERROR)?;
        let sdk = work.path().join("sdk");
        let input_dir = work.path().join("input");
        fs::create_dir(&sdk)
            .and_then(|_| fs::create_dir(&input_dir))
            .map_err(|_| RESOURCE_ERROR)?;
        let source = input_dir.join(input.name);
        create_payload(&source, &input.bytes).map_err(|_| RESOURCE_ERROR)?;
        for (name, bytes) in SDK_SOURCES {
            create_payload(&sdk.join(name), bytes).map_err(|_| RESOURCE_ERROR)?;
        }
        let report = work.path().join("analysis.json");
        interpreter.run(
            &sdk,
            &[
                OsStr::new("analyze"),
                source.as_os_str(),
                OsStr::new("--output"),
                report.as_os_str(),
            ],
        )?;
        let analysis = serde_json::from_slice(&read_output(&report, 8 * 1024 * 1024)?)
            .map_err(|_| "Compiler analysis report is invalid.")?;
        Ok(Self {
            interpreter: interpreter.clone(),
            work,
            source,
            analysis,
            expires: Instant::now() + Duration::from_secs(30 * 60),
        })
    }

    pub(crate) fn public_analysis(&self) -> serde_json::Value {
        self.public_report(&self.analysis)
    }

    pub(crate) fn public_selection(&self, selection: &RootSelection) -> serde_json::Value {
        self.public_report(&selection.analysis)
    }

    fn public_report(&self, analysis:&serde_json::Value) -> serde_json::Value {
        let mut report=analysis.clone();
        if let Some(workflow)=report.pointer_mut("/sourceModel/workflow").and_then(serde_json::Value::as_object_mut) {
            // Preserve single-table reports and expose only validated pure composition.
            if !supports_table_workflow(&self.analysis)||!pure_table_slice(analysis) {
                workflow.remove("blueprint");
            } else if !supports_table_workflow(analysis) {
                if let Some(blueprint)=workflow.get_mut("blueprint").and_then(serde_json::Value::as_object_mut) {
                    blueprint.insert("buildable".into(),serde_json::Value::Bool(false));
                }
            }
            if !supports_table_workflow(&self.analysis) || pure_composition(analysis).is_none() {
                workflow.remove("composition");
                workflow.remove("compositionCandidate");
            }
        }
        report
    }

    // All root authority comes from the *immutable original* compiler
    // analysis, including bounded stage-boundary candidates. The caller
    // cannot create a root by sending a path, arbitrary command or ID.
    pub(crate) fn canonical_root_ids(&self, requested: Option<Vec<String>>) -> Result<Option<Vec<String>>, &'static str> {
        let Some(requested)=requested else { return Ok(None); };
        if requested.is_empty()||requested.len()>64{return Err("Select between 1 and 64 Workflow Roots.");}
        if !supports_table_workflow(&self.analysis){return Err("Select a supported pure table workflow.");}
        use std::collections::BTreeSet;
        let mut wanted=BTreeSet::new();
        for raw in requested {
            let id=raw.trim();
            if id.is_empty()||id.len()>256||id.chars().any(char::is_control){return Err("Invalid Workflow Root ID.");}
            wanted.insert(id.to_owned());
        }
        let mut ordered=Vec::new();
        for key in ["rootCandidates","stageBoundaryCandidates"] {
            let Some(rows)=self.analysis.pointer(&format!("{WORKFLOW_SLICE}/{key}")).and_then(serde_json::Value::as_array) else {continue};
            for row in rows {
                if let Some(id)=row.get("id").and_then(serde_json::Value::as_str) {
                    if wanted.remove(id){ordered.push(id.to_owned());}
                }
            }
        }
        if !wanted.is_empty()||ordered.is_empty(){return Err("Workflow Root is not in this source analysis.");}
        Ok(Some(ordered))
    }

    pub(crate) fn select_roots(&self,requested:Option<Vec<String>>) -> Result<RootSelection,&'static str>{
        use std::ffi::OsStr;
        if std::time::Instant::now()>=self.expires{return Err("Authoring session expired.");}
        if !supports_table_workflow(&self.analysis){return Err("Select a supported pure table workflow.");}
        let ids=self.canonical_root_ids(requested)?;
        let Some(ref roots)=ids else {return Ok(RootSelection{ids,analysis:self.analysis.clone()});};
        // Reuse only the sealed private source and embedded SDK. The
        // original selected path is never reopened. Every analysis gets
        // a separate private directory and bounded report.
        let analysis_dir=tempfile::Builder::new().prefix("root-analysis-").tempdir_in(self.work.path())
            .map_err(|_|"Cannot prepare the private compiler workspace.")?;
        let report=analysis_dir.path().join("analysis.json");
        let sdk=self.work.path().join("sdk");
        let mut args=vec![OsStr::new("analyze"),self.source.as_os_str(),OsStr::new("--output"),report.as_os_str()];
        for id in roots {args.push(OsStr::new("--root-id"));args.push(OsStr::new(id));}
        self.interpreter.run(&sdk,&args)?;
        let analysis=serde_json::from_slice(&read_output(&report,8*1024*1024)?)
            .map_err(|_|"Compiler analysis report is invalid.")?;
        // Compiler re-slices the original immutable graph. Verify its
        // canonical result matches the exact requested authority.
        if !pure_table_slice(&analysis)
            || analysis.pointer(&format!("{WORKFLOW_SLICE}/selectionMode")).and_then(serde_json::Value::as_str)!=Some("explicit")
            || slice_ids(&analysis).as_ref()!=Some(roots) {
            return Err("Compiler rejected the selected pure workflow roots.");
        }
        Ok(RootSelection{ids,analysis})
    }

    pub(crate) fn build(&self, function: &str) -> Result<Vec<u8>, &'static str> {
        self.build_selected(function,None)
    }

    pub(crate) fn build_selected(&self,function:&str,selection:Option<&RootSelection>)->Result<Vec<u8>,&'static str>{
        use std::ffi::OsStr;
        if std::time::Instant::now() >= self.expires { return Err("Authoring session expired."); }
        let listed=self.analysis.pointer("/sourceModel/functions").and_then(serde_json::Value::as_array).is_some_and(|rows|{
            rows.iter().any(|row|row.get("id").and_then(serde_json::Value::as_str)==Some(function)
                &&row.pointer("/blueprint/buildable").and_then(serde_json::Value::as_bool)==Some(true))
        });
        let workflow=matches!(function,TABLE_WORKFLOW|MULTI_WORKFLOW);
        let analysis=selection.map(|selected|&selected.analysis).unwrap_or(&self.analysis);
        let roots=if workflow{selection.and_then(|selected|selected.ids.as_ref())}else{None};
        let allowed=if function.starts_with("workflow:"){workflow&&supports_table_workflow(&self.analysis)&&supports_table_workflow(analysis)&&(function!=MULTI_WORKFLOW||pure_composition(analysis).is_some())}else{listed};
        if !allowed||function.len()>256||function.starts_with('-')||function.chars().any(char::is_control){
            return Err("Select a supported function from this analysis.");
        }
        let build = tempfile::Builder::new()
            .prefix("build-")
            .tempdir_in(self.work.path())
            .map_err(|_| "Cannot prepare the private build workspace.")?;
        let archive = build.path().join("generated.dkplugin");
        let report = build.path().join("build.json");
        let sdk = self.work.path().join("sdk");
        let mut args=vec![OsStr::new("build"),self.source.as_os_str(),OsStr::new("--function-id"),OsStr::new(function),
            OsStr::new("--package"),archive.as_os_str(),OsStr::new("--report"),report.as_os_str()];
        if let Some(roots)=roots{for id in roots{args.push(OsStr::new("--root-id"));args.push(OsStr::new(id));}}
        self.interpreter.run(&sdk,&args)?;
        let bytes = read_output(&archive, crate::plugin_zip::MAX_INPUT_BYTES)?;
        let validated = crate::plugin_zip::read(&bytes)
            .map_err(|_| "Generated ZIP failed native package validation.")?;
        if function==MULTI_WORKFLOW {
            let generated_report=serde_json::from_slice(&read_output(&report,8*1024*1024)?).map_err(|_|"Compiler build report is invalid.")?;
            if !verify_composition_archive(analysis,&generated_report,&validated){return Err("Generated composition failed native task validation.");}
            return Ok(bytes);
        }
        if !validated
            .manifest
            .get("tasks")
            .and_then(serde_json::Value::as_array)
            .is_some_and(|tasks| tasks.len() == 1)
            || validated.files.keys().any(|name| {
                matches!(
                    Path::new(name)
                        .extension()
                        .and_then(|ext| ext.to_str())
                        .map(str::to_ascii_lowercase)
                        .as_deref(),
                    Some("py" | "pyc" | "pyo" | "ipynb")
                )
            })
        {
            return Err("Generated ZIP does not contain a supported standalone task.");
        }
        Ok(bytes)
    }
}

// Independent real-Worker fixture; not a stand-in for consent. The only
// source is this fixed local arithmetic sample, with no external file input.
#[cfg(all(windows, feature = "top-ci"))]
pub(crate) fn worker_fixture_archive(resource_dir: &Path) -> Result<Vec<u8>, &'static str> {
    const SYNTHETIC: &[u8] = b"raise RuntimeError('AUTHORING_WORKER_ORIGINAL_MUST_NEVER_RUN')\ndef twice(value: float=1.0) -> dict:\n    return {'result': value*2}\n";
    let interpreter = installed_python(resource_dir)?;
    let picked = PickedSource {
        name: "authored_worker.py".into(),
        bytes: SYNTHETIC.into(),
    };
    let session = AuthoringSession::analyze(&interpreter, picked)?;
    let candidate = session
        .analysis
        .pointer("/sourceModel/functions/0/id")
        .and_then(serde_json::Value::as_str)
        .ok_or("Synthetic authoring fixture did not declare its function.")?;
    let bytes = session.build(candidate)?;
    let package = crate::plugin_zip::read(&bytes)
        .map_err(|_| "Synthetic authoring ZIP validation failed.")?;
    if package.manifest["id"] != "generated.authored_worker.twice"
        || package
            .manifest
            .pointer("/tasks/0/id")
            .and_then(serde_json::Value::as_str)
            != Some("run-twice")
        || package
            .files
            .values()
            .any(|file| file.contains("AUTHORING_WORKER_ORIGINAL_MUST_NEVER_RUN"))
    {
        return Err("Synthetic authoring fixture identity or marker mismatch.");
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };
    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            loop {
                let path = std::env::temp_dir().join(format!(
                    "dkds-authoring-source-test-{}-{}",
                    std::process::id(),
                    NEXT.fetch_add(1, Ordering::Relaxed)
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(err) => panic!("{err}"),
                }
            }
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn selection_is_read_once_and_does_not_write_the_original() {
        let dir = TestDir::new();
        for name in ["sample.PY", "analysis.ipynb"] {
            let file = dir.path().join(name);
            fs::write(&file, b"original").unwrap();
            let snapshot = snapshot_picked_source(&file).unwrap();
            assert_eq!(fs::read(&file).unwrap(), b"original");
            fs::write(&file, b"changed").unwrap();
            assert_eq!(snapshot.name, name);
            assert_eq!(&*snapshot.bytes, b"original");
        }
    }

    #[test]
    fn bounds_actual_bytes_and_rejects_wrong_file_type() {
        let dir = TestDir::new();
        assert!(snapshot_picked_source(&dir.path().join("input.py.txt")).is_err());
        let directory = dir.path().join("directory.py");
        fs::create_dir(&directory).unwrap();
        assert!(snapshot_picked_source(&directory).is_err());
        let large = dir.path().join("large.py");
        fs::File::create(&large)
            .unwrap()
            .set_len(MAX_SOURCE_BYTES as u64 + 1)
            .unwrap();
        assert!(snapshot_picked_source(&large).is_err());
        assert_eq!(
            read_bounded(io::repeat(0).take(MAX_SOURCE_BYTES as u64))
                .unwrap()
                .len(),
            MAX_SOURCE_BYTES
        );
        assert!(read_bounded(io::repeat(0)).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_direct_symbolic_link() {
        let dir = TestDir::new();
        let real = dir.path().join("real.py");
        fs::write(&real, b"content").unwrap();
        let link = dir.path().join("link.py");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(snapshot_picked_source(&link).is_err());
    }

    #[test]
    fn inventory_matches_canonical_host_and_starts_at_fixed_compiler() {
        let host = include_str!("../../desktop/main-modules/plugin-authoring-runtime.js");
        let list = host
            .lines()
            .find_map(|line| line.strip_prefix("const PYTHON_FILES=["))
            .unwrap();
        let names: Vec<_> = list
            .trim_end_matches("];")
            .split(',')
            .map(|name| name.trim_matches('\''))
            .collect();
        assert_eq!(names, SDK_SOURCES.map(|(name, _)| name));
        assert_eq!(SDK_SOURCES[0].0, "dkds_source_import.py");
        assert!(SDK_SOURCES.iter().all(|(_, contents)| !contents.is_empty()));
    }
    #[test]
    fn private_compiler_builds_only_the_analyzed_pure_automatic_table_workflow() {
        let Some(path) = std::env::var_os("DKDS_TEST_TRUSTED_PYTHON") else {
            eprintln!(
                "Skipping compiler subprocess fixture: no explicit trusted interpreter configured."
            );
            return;
        };
        let interpreter = TrustedPython::from_vetted_path(Path::new(&path)).unwrap();
        prove_pure_table_workflow(&interpreter);
    }

    fn prove_pure_table_workflow(interpreter: &TrustedPython) {
        let dir = TestDir::new();
        let source = dir.path().join("cross-cell.ipynb");
        let make = |tail: &str| {
            serde_json::json!({"nbformat":4,"nbformat_minor":5,"metadata":{},"cells":[
                {"cell_type":"code","metadata":{},"execution_count":null,"outputs":[],
                    "source":"import pandas as pd\nraw = pd.read_csv(\"fixture-does-not-exist.csv\")\nclean = raw.abs()\n"},
                {"cell_type":"code","metadata":{},"execution_count":null,"outputs":[
                    {"output_type":"stream","name":"stdout","text":"PRIVATE-NOTEBOOK-OUTPUT"}
                ],"source":format!("delta = clean.diff()\nresult = delta.dropna()\n{tail}")}
            ]})
        };
        fs::write(&source, serde_json::to_vec(&make("")).unwrap()).unwrap();
        let session =
            AuthoringSession::analyze(interpreter, snapshot_picked_source(&source).unwrap())
                .unwrap();
        assert!(supports_table_workflow(&session.analysis));
        assert_eq!(
            session
                .public_analysis()
                .pointer("/sourceModel/workflow/blueprint/candidateId")
                .and_then(serde_json::Value::as_str),
            Some(TABLE_WORKFLOW)
        );
        assert!(session.build("workflow:multi-action").is_err());
        assert!(
            session
                .build("workflow:table-transform --root-id forged")
                .is_err()
        );
        // The compiler reads only the immutable picked bytes, never the notebook
        // now on disk, notebook output, or the CSV path declared in the source.
        fs::write(
            &source,
            serde_json::to_vec(&make("result.to_clipboard()\n")).unwrap(),
        )
        .unwrap();
        let bytes = session.build(TABLE_WORKFLOW).unwrap();
        let zip = crate::plugin_zip::read(&bytes).unwrap();
        assert_eq!(zip.manifest["tasks"].as_array().unwrap().len(), 1);
        assert!(
            zip.manifest["data"]["produces"]
                .as_array()
                .unwrap()
                .iter()
                .any(|value| value.as_str() == Some("generated.table-transform"))
        );
        let entry = zip.manifest["tasks"][0]["entry"].as_str().unwrap();
        assert!(zip.files[entry].contains("DKDSTaskDefinition"));
        assert!(
            zip.files
                .values()
                .all(|file| !file.contains("PRIVATE-NOTEBOOK-OUTPUT"))
        );
        assert!(zip.files["plugin.js"].contains("ctx.data.artifacts.readColumnRange("));
        assert!(!zip.files["plugin.js"].contains("ctx.io."));
        assert!(!zip.files[entry].contains("read_csv"));

        let effect =
            AuthoringSession::analyze(interpreter, snapshot_picked_source(&source).unwrap())
                .unwrap();
        assert_eq!(
            effect
                .analysis
                .pointer("/sourceModel/workflow/blueprint/buildable")
                .and_then(serde_json::Value::as_bool),
            Some(true)
        );
        assert!(!supports_table_workflow(&effect.analysis));
        assert!(
            effect
                .public_analysis()
                .pointer("/sourceModel/workflow/blueprint")
                .is_none()
        );
        assert!(effect.build(TABLE_WORKFLOW).is_err());
        assert!(effect.build(MULTI_WORKFLOW).is_err());
    }

    #[test]
    fn private_compiler_explicit_root_multiselect_preserves_immutable_source_and_native_lease(){
        let Some(path)=std::env::var_os("DKDS_TEST_TRUSTED_PYTHON") else {
            eprintln!("Skipping root compiler fixture: no explicit trusted interpreter configured.");
            return;
        };
        let interpreter=TrustedPython::from_vetted_path(Path::new(&path)).unwrap();
        prove_explicit_root_workflow(&interpreter);
    }
    fn prove_explicit_root_workflow(interpreter:&TrustedPython){
        let dir=TestDir::new();
        let source=dir.path().join("multiple-roots.ipynb");
        let cell=|script:&str|serde_json::json!({"cell_type":"code","metadata":{},"execution_count":null,"outputs":[],"source":script});
        let original=serde_json::json!({"nbformat":4,"nbformat_minor":5,"metadata":{},"cells":[
            cell("import pandas as pd\nraw = pd.read_csv(\"must-never-open.csv\")\n"),
            cell("clean = raw.abs()\n"),
            cell("left = clean.diff()\n"),
            cell("right = raw.dropna()\n"),
            cell("third = raw.abs()\n")
        ]});
        fs::write(&source,serde_json::to_vec(&original).unwrap()).unwrap();
        let session=AuthoringSession::analyze(interpreter,snapshot_picked_source(&source).unwrap()).unwrap();
        assert!(supports_table_workflow(&session.analysis));
        let baseline=slice_ids(&session.analysis).unwrap();
        assert_eq!(baseline,vec!["root:left","root:right","root:third"]);
        assert!(session.select_roots(Some(vec![])).is_err());
        assert!(session.select_roots(Some(vec!["root:unknown".into()])).is_err());
        // Deliberately replace the real picked file. Re-analysis and build
        // must use only the captured immutable source; never reopen or execute.
        fs::write(&source,b"raise RuntimeError('MUST_NEVER_EXECUTE_CHANGED_SOURCE')\n").unwrap();
        let selection=session.select_roots(Some(vec!["root:right".into()," root:left ".into(),"root:right".into()])).unwrap();
        assert_eq!(selection.ids.as_ref().unwrap(),&vec!["root:left".to_owned(),"root:right".to_owned()]);
        assert_eq!(slice_ids(&selection.analysis).unwrap(),vec!["root:left","root:right"]);
        assert!(supports_table_workflow(&selection.analysis));
        let report=session.public_selection(&selection);
        assert_eq!(report.pointer(&format!("{WORKFLOW_SLICE}/selectionMode")).and_then(serde_json::Value::as_str),Some("explicit"));
        assert!(pure_composition(&selection.analysis).is_some());
        assert_eq!(report.pointer("/sourceModel/workflow/composition/candidateId").and_then(serde_json::Value::as_str),Some(MULTI_WORKFLOW));
        assert!(report.pointer(&format!("{WORKFLOW_SLICE}/prunedCells")).and_then(serde_json::Value::as_array).is_some_and(|rows|!rows.is_empty()));
        let bytes=session.build_selected(TABLE_WORKFLOW,Some(&selection)).unwrap();
        let zip=crate::plugin_zip::read(&bytes).unwrap();
        assert_eq!(zip.manifest["tasks"].as_array().unwrap().len(),1);
        assert!(zip.files.values().all(|body|!body.contains("MUST_NEVER_EXECUTE_CHANGED_SOURCE")));
        let composition=session.build_selected(MULTI_WORKFLOW,Some(&selection)).unwrap();
        let composed=crate::plugin_zip::read(&composition).unwrap();
        assert_eq!(composed.manifest["tasks"].as_array().unwrap().len(),2);
        assert!(composed.files.values().all(|body|!body.contains("MUST_NEVER_EXECUTE_CHANGED_SOURCE")));
        assert!(!composed.files["plugin.js"].contains("ctx.io."));
        let mut rejected=selection.analysis.clone();
        rejected["sourceModel"]["workflow"]["composition"]["stages"][0]["hostEffects"]=serde_json::json!([{"kind":"write"}]);
        assert!(pure_composition(&rejected).is_none());
        let mut wrong_plan=selection.analysis.clone();
        wrong_plan["sourceModel"]["workflow"]["composition"]["stageExecutionPlan"]["stages"][0]["taskId"]=serde_json::json!("forged");
        assert!(pure_composition(&wrong_plan).is_none());
        let automatic=session.build(MULTI_WORKFLOW).unwrap();
        assert_eq!(crate::plugin_zip::read(&automatic).unwrap().manifest["tasks"].as_array().unwrap().len(),3);
        let single=session.select_roots(Some(vec!["root:left".into()])).unwrap();
        assert!(session.build_selected(MULTI_WORKFLOW,Some(&single)).is_err());
        let chained=session.select_roots(Some(vec!["root:clean".into(),"root:left".into()])).unwrap();
        let chain=pure_composition(&chained.analysis).unwrap();
        assert_eq!(chain["stageExecutionPlan"]["stages"][1]["prerequisiteStageIds"],serde_json::json!(["stage-1-clean"]));
        assert_eq!(chain["stages"][1]["artifactDependencies"][0]["artifactId"],chain["stages"][0]["publishedArtifact"]["artifactId"]);
        let chain_zip=crate::plugin_zip::read(&session.build_selected(MULTI_WORKFLOW,Some(&chained)).unwrap()).unwrap();
        assert_eq!(chain_zip.manifest["tasks"].as_array().unwrap().len(),2);
        assert!(!chain_zip.files["plugin.js"].contains("ctx.io."));
        let auto=session.select_roots(None).unwrap();
        assert!(auto.ids.is_none());
        assert_eq!(slice_ids(&auto.analysis).unwrap(),baseline);
        assert_eq!(auto.analysis,session.analysis);
        assert_eq!(fs::read(&source).unwrap(),b"raise RuntimeError('MUST_NEVER_EXECUTE_CHANGED_SOURCE')\n");
        crate::plugin_authoring_ipc::prove_root_selection_lease(session,selection);
    }

    #[test]
    fn private_compiler_analyzes_and_builds_a_rust_validated_zip() {
        let Some(path) = std::env::var_os("DKDS_TEST_TRUSTED_PYTHON") else {
            eprintln!(
                "Skipping compiler subprocess fixture: no explicit trusted interpreter configured."
            );
            return;
        };
        let interpreter = TrustedPython::from_vetted_path(Path::new(&path)).unwrap();
        let dir = TestDir::new();
        let source = dir.path().join("sample.py");
        let bytes = b"raise RuntimeError('not executed')\ndef twice(value: float=1.0) -> dict:\n    return {'result': value*2}\n";
        fs::write(&source, bytes).unwrap();
        let analyze = || {
            AuthoringSession::analyze(&interpreter, snapshot_picked_source(&source).unwrap())
                .unwrap()
        };
        let first = analyze();
        let first_dir = first.work.path().to_owned();
        assert!(first.build("--bogus").is_err());
        drop(first);
        assert!(!first_dir.exists());
        let mut expired = analyze();
        expired.expires = std::time::Instant::now();
        assert_eq!(
            expired.build("unused").unwrap_err(),
            "Authoring session expired."
        );
        let session = analyze();
        let id = session
            .analysis
            .pointer("/sourceModel/functions/0/id")
            .unwrap()
            .as_str()
            .unwrap()
            .to_owned();
        let work = session.work.path().to_owned();
        fs::write(&source, b"invalid changed original").unwrap();
        let package = session.build(&id).unwrap();
        assert_eq!(session.build(&id).unwrap(), package);
        drop(session);
        assert!(!work.exists());
        let zip = crate::plugin_zip::read(&package).unwrap();
        let task = zip
            .manifest
            .pointer("/tasks/0/entry")
            .unwrap()
            .as_str()
            .unwrap();
        assert!(zip.files[task].contains("DKDSTaskDefinition"));
        assert!(zip
            .files
            .values()
            .all(|contents| !contents.contains("not executed")));
        assert_eq!(fs::read(&source).unwrap(), b"invalid changed original");
    }
    #[test]
    fn resource_needs_exact_inventory_license_and_isolated_import_path() {
        use sha2::{Digest, Sha256};
        let dir = TestDir::new();
        let mut files: Vec<(&str, [u8; 32])> = Vec::new();
        let resource_dir = dir.path().join("dkds-python-embed");
        fs::create_dir(&resource_dir).unwrap();
        let pth = "python313._pth";
        let clean = b"python313.zip\r\n.\r\n# import site\r\n";
        for name in [
            "python.exe",
            "python3.dll",
            "python313.dll",
            "python313.zip",
            pth,
            "LICENSE.txt",
        ] {
            let contents: &[u8] = if name == pth { clean } else { name.as_bytes() };
            fs::write(resource_dir.join(name), contents).unwrap();
            files.push((name, Sha256::digest(contents).into()));
        }
        let check = |files| {
            PythonResource {
                dll: "python313.dll",
                files,
            }
            .resolve_installed(dir.path())
        };
        assert!(check(&files).is_ok()); // fake fixture is never executed
        fs::write(resource_dir.join("extra.pyd"), b"unexpected").unwrap();
        assert!(check(&files).is_err());
        fs::remove_file(resource_dir.join("extra.pyd")).unwrap();
        fs::remove_file(resource_dir.join("LICENSE.txt")).unwrap();
        assert!(check(&files).is_err());
        fs::write(resource_dir.join("LICENSE.txt"), b"LICENSE.txt").unwrap();
        fs::write(resource_dir.join("python3.dll"), b"tampered").unwrap();
        assert!(check(&files).is_err());
        fs::write(resource_dir.join("python3.dll"), b"python3.dll").unwrap();
        let widened = b"python313.zip\n.\nimport site\n";
        fs::write(resource_dir.join(pth), widened).unwrap();
        let mut altered = files.clone();
        altered.iter_mut().find(|(name, _)| *name == pth).unwrap().1 =
            Sha256::digest(widened).into();
        assert!(check(&altered).is_err()); // even an inventory match cannot widen import policy
    }
    // Run only in the non-publishing Windows top-ci fixture and only when the
    // official installer resource and its separately reviewed inventory pin
    // have already been staged. The production binary has no acceptance entry.
    #[cfg(all(windows, feature = "top-ci"))]
    #[test]
    #[ignore = "requires the reviewed offline Windows embedded Python fixture"]
    fn windows_pinned_resource_authoring_export_acceptance() {
        use serde::Deserialize;
        use sha2::{Digest, Sha256};
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Inventory {
            schema: u32,
            dll: String,
            files: Vec<(String, [u8; 32])>,
        }
        let root = std::env::var_os("DKDS_TOP_CI_PYTHON_RESOURCE_ROOT")
            .expect("stage a reviewed resource root");
        let manifest = std::env::var_os("DKDS_TOP_CI_PYTHON_INVENTORY")
            .expect("provide the reviewed offline inventory");
        let pin = std::env::var("DKDS_TOP_CI_PYTHON_INVENTORY_SHA256")
            .expect("provide the separately reviewed inventory SHA-256");
        let metadata = Path::new(&manifest);
        assert!(
            metadata.is_absolute()
                && fs::symlink_metadata(metadata).is_ok_and(|meta| regular(&meta))
        );
        let raw = read_output(metadata, 128 * 1024).expect("read bounded review inventory");
        assert_eq!(
            format!("{:x}", Sha256::digest(&raw)),
            pin,
            "review inventory differs from the fixed external pin"
        );
        let inventory: Inventory = serde_json::from_slice(&raw).expect("parse review inventory");
        assert_eq!(inventory.schema, 1);
        let expected = inventory
            .files
            .iter()
            .map(|(name, digest)| (name.as_str(), *digest))
            .collect::<Vec<_>>();
        let resource = PythonResource {
            dll: &inventory.dll,
            files: &expected,
        };
        resource
            .resolve_installed(Path::new(&root))
            .expect("verify reviewed offline embedded resource");
        let interpreter = installed_python(Path::new(&root))
            .expect("verify production embedded inventory against official resource");
        prove_pure_table_workflow(&interpreter);
        prove_explicit_root_workflow(&interpreter);
        let workspace = TestDir::new();

        const SOURCE: &str = "raise RuntimeError('SOURCE_MUST_NOT_EXECUTE')\ndef twice(value: float=1.0) -> dict:\n    return {'result': value*2}\n";
        let notebook = serde_json::json!({
            "nbformat": 4, "nbformat_minor": 5, "metadata": {},
            "cells": [{"cell_type": "code", "metadata": {}, "execution_count": 1,
              "source": SOURCE, "outputs": [{"output_type":"stream", "name":"stdout",
                "text":["NOTEBOOK_OUTPUT_MUST_NOT_PROPAGATE"]}]}]
        });
        for (name, input, kind) in [
            ("fixtures.py", SOURCE.as_bytes().to_vec(), "python"),
            (
                "fixtures.ipynb",
                serde_json::to_vec(&notebook).unwrap(),
                "jupyter",
            ),
        ] {
            let selected = workspace.path().join(name);
            create_payload(&selected, &input).unwrap();
            let session =
                AuthoringSession::analyze(&interpreter, snapshot_picked_source(&selected).unwrap())
                    .unwrap();
            assert_eq!(
                session
                    .analysis
                    .pointer("/sourceModel/kind")
                    .and_then(serde_json::Value::as_str),
                Some(kind)
            );
            let id = session
                .analysis
                .pointer("/sourceModel/functions/0/id")
                .and_then(serde_json::Value::as_str)
                .unwrap()
                .to_owned();
            let package = session.build(&id).unwrap();
            let path = workspace.path().join(format!("{name}.dkplugin"));
            crate::export::persist_new(&path, "dkplugin", &package).expect("native scoped export");
            assert!(crate::export::persist_new(&path, "dkplugin", b"should not clobber").is_err());
            let copied = fs::read(&path).unwrap();
            assert_eq!(copied, package);
            let verified = crate::plugin_zip::read(&copied)
                .expect("independently revalidate actual exported ZIP");
            let task = verified
                .manifest
                .pointer("/tasks/0/entry")
                .and_then(serde_json::Value::as_str)
                .unwrap();
            assert!(verified.files[task].contains("DKDSTaskDefinition"));
            assert!(verified
                .files
                .values()
                .all(|asset| !asset.contains("SOURCE_MUST_NOT_EXECUTE")
                    && !asset.contains("NOTEBOOK_OUTPUT_MUST_NOT_PROPAGATE")));
            assert_eq!(fs::read(selected).unwrap(), input);
        }
        println!("PASS native Windows Python/Jupyter authoring: verified offline resource, static analyze/build, native ZIP and no-clobber export.");
    }
}
