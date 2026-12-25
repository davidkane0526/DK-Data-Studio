// Audited immutable Unit identities: see each built-in's unit-presentation.js.
// Labels are fixed translations, never text/values copied from the project DOM.
use serde::Serialize;
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all="camelCase")]
pub struct Entry {
    #[serde(skip_serializing_if="Option::is_none")] pub dom_id: Option<&'static str>,
    #[serde(skip_serializing_if="Option::is_none")] pub action_id: Option<&'static str>,
    #[serde(skip_serializing_if="Option::is_none")] pub field_label: Option<&'static str>,
    #[serde(skip_serializing_if="Option::is_none")] pub field_label_en: Option<&'static str>,
    pub semantic_id: &'static str,
    pub role: &'static str,
    #[serde(skip)] pub activity: &'static str,
    #[serde(skip)] pub zh: &'static str,
    #[serde(skip)] pub en: &'static str,
}
macro_rules! e {
    ($activity:literal,$dom:literal,$id:literal,$role:literal,$zh:literal,$en:literal) => {
        Entry{activity:$activity,dom_id:Some($dom),action_id:None,field_label:None,field_label_en:None,semantic_id:$id,role:$role,zh:$zh,en:$en}
    };
}
macro_rules! a {
    ($action:literal,$id:literal,$zh:literal,$en:literal) => {
        Entry{activity:"pulse-sampler-tool",dom_id:None,action_id:Some($action),field_label:None,field_label_en:None,semantic_id:$id,role:"button",zh:$zh,en:$en}
    };
}
macro_rules! f {
    ($label:literal,$id:literal,$role:literal,$en:literal) => {
        Entry{activity:"pulse-sampler-tool",dom_id:None,action_id:None,field_label:Some($label),field_label_en:Some($en),semantic_id:$id,role:$role,zh:$label,en:$en}
    };
}
const ENTRIES: &[Entry] = &[
    // Core's plugin-window/index.html.
    e!("*","pluginWindowMinimizeBtn","window.minimize","button","最小化窗口","Minimize window"),
    e!("*","pluginWindowMaximizeBtn","window.maximize","button","最大化或还原窗口","Maximize or restore window"),
    e!("*","pluginWindowCloseBtn","window.close","button","关闭窗口","Close window"),
    // src/plugins/data-center/unit-presentation.js.
    e!("data-center","dcMultiSelectBtn","data-center.selection.multi","button","多选","Multi-select"),
    e!("data-center","dcSelectAllBtn","data-center.selection.all","button","全选","Select all"),
    e!("data-center","dcInvertSelectionBtn","data-center.selection.invert","button","反选","Invert selection"),
    e!("data-center","dcClearSelectionBtn","data-center.selection.clear","button","清除选择","Clear selection"),
    e!("data-center","dcLineageFilter","data-center.filter.lineage","combobox","按数据层级筛选","Filter by data lineage"),
    e!("data-center","dcFieldFilter","data-center.filter.field","combobox","按列标题或字段筛选","Filter by column or field"),
    e!("data-center","dcAssignmentFilter","data-center.filter.assignment","combobox","按分析用途筛选","Filter by analysis assignment"),
    e!("data-center","dcChartProvider","data-center.chart.provider","combobox","图形类型","Chart type"),
    e!("data-center","dcStepType","data-center.workflow.step-type","combobox","步骤类型","Workflow step type"),
    e!("data-center","dcProviderSelect","data-center.workflow.provider","combobox","分析提供器","Workflow provider"),
    e!("data-center","dcSavedRecipe","data-center.workflow.saved-recipe","combobox","已保存工作流","Saved workflow"),
    e!("data-center","dcRecipeName","data-center.workflow.recipe-name","textbox","工作流名称","Workflow name"),
    e!("data-center","dcDataActionsBtn","data-center.edit-menu","button","编辑","Edit"),
    e!("data-center","dcApplyFormula","data-center.formula.derive","button","生成派生列","Create derived column"),
    e!("data-center","dcAddStep","data-center.workflow.add-step","button","添加步骤","Add step"),
    // src/plugins/ter-analysis/unit-presentation.js.
    e!("ter","terApplyDisplayBtn","ter.display.apply","button","应用显示","Apply display settings"),
    e!("ter","terResetDisplayBtn","ter.display.auto-scale","button","自动色阶/刻度","Automatic color scale and ticks"),
    e!("ter","terExportLongBtn","ter.export.long-csv","button","导出 TER_long.csv","Export TER_long.csv"),
    e!("ter","terCopyLongBtn","ter.copy.long","button","复制长表","Copy long-form data"),
    e!("ter","terExportMatrixBtn","ter.export.matrix-csv","button","导出 TER_matrix.csv","Export TER_matrix.csv"),
    e!("ter","terCopyMatrixBtn","ter.copy.matrix","button","复制矩阵","Copy matrix"),
    // src/plugins/pulse-analysis/unit-presentation.js.
    e!("pulse","pulseCheckAllBtn","pulse.selection.all","button","全选","Select all files"),
    e!("pulse","pulseUncheckAllBtn","pulse.selection.none","button","全不选","Deselect all files"),
    e!("pulse","pulseRemoveFilesBtn","pulse.files.remove","button","从脉冲分析移除","Remove from pulse analysis"),
    e!("pulse","pulseApplySettingsBtn","pulse.settings.apply-selected","button","当前设置应用到勾选文件","Apply settings to checked files"),
    e!("pulse","pulseCopyCsvBtn","pulse.results.copy-visible","button","复制可见结果","Copy visible results"),
    e!("pulse","pulseExportCsvBtn","pulse.results.export-visible","button","导出可见 CSV","Export visible results as CSV"),
    // Exact signed Pulse Sampler 1.9.33/1.9.34 Unit contract.
    a!("generate","pulse-sampler.preview.generate","生成预览","Preview"),
    a!("addSegment","pulse-sampler.sequence.add","加入序列","Add to sequence"),
    a!("clearChannel","pulse-sampler.sequence.clear","清空通道","Clear channel"),
    a!("exportWave","pulse-sampler.wave.export","导出合并 CSV","Export merged CSV"),
    a!("removeSegment","pulse-sampler.sequence.remove-last","删除最后片段","Delete last segment"),
    a!("extract","pulse-sampler.analysis.extract","提取稳态电流","Extract steady current"),
    a!("copyResult","pulse-sampler.result.copy","复制结果表","Copy result table"),
    a!("exportResult","pulse-sampler.result.export","导出结果 CSV","Export result CSV"),
    f!("脉冲电压上限","pulse-sampler.parameter.voltage-max","spinbutton","Pulse limit"),
    f!("电压步长 / 方波数","pulse-sampler.parameter.voltage-step","spinbutton","Voltage step / square waves"),
    f!("读取电压","pulse-sampler.parameter.read-voltage","spinbutton","Read voltage"),
    f!("脉冲时间","pulse-sampler.parameter.pulse-time","spinbutton","Pulse time"),
    f!("读取时间","pulse-sampler.parameter.read-time","spinbutton","Read time"),
    f!("时间偏移","pulse-sampler.parameter.time-shift","spinbutton","Time offset"),
    f!("周期","pulse-sampler.parameter.cycle","spinbutton","Cycle"),
    f!("拉伸系数","pulse-sampler.parameter.ratio","spinbutton","Stretch factor"),
    f!("工程数据","pulse-sampler.analysis.source","combobox","Project data"),
    f!("Time 列","pulse-sampler.analysis.time","combobox","Time column"),
    f!("Current 列","pulse-sampler.analysis.current","combobox","Current column"),
    f!("前剔除点","pulse-sampler.analysis.trim-left","spinbutton","Points cut in front"),
    f!("后剔除点","pulse-sampler.analysis.trim-right","spinbutton","Points cut at end"),
    f!("X","pulse-sampler.result.x","combobox","X"),
    f!("Y","pulse-sampler.result.y","combobox","Y"),
    // src/plugins/resonance-workbench/unit-presentation.js.
    e!("resonance","reswinShowAll","resonance.scan.all","button","全部扫描","All scans"),
    e!("resonance","reswinShowForward","resonance.scan.forward","button","仅正扫","Forward scans only"),
    e!("resonance","reswinShowReverse","resonance.scan.reverse","button","仅反扫","Reverse scans only"),
    e!("resonance","reswinHideAll","resonance.scan.none","button","全不选","Deselect all scans"),
    e!("resonance","reswinDetectorSelect","resonance.detector.algorithm","combobox","寻峰算法","Peak detection algorithm"),
    e!("resonance","reswinDetectSelected","resonance.peaks.detect-current","button","当前扫描寻峰","Find peaks in current scan"),
    e!("resonance","reswinDetectAll","resonance.peaks.detect-visible","button","全部可见寻峰","Find peaks in visible scans"),
    e!("resonance","resparResetView","resonance.view.recenter","button","重新居中","Recenter view"),
];
pub fn entries(activity:&str)->impl Iterator<Item=Entry>+'_ {
    ENTRIES.iter().copied().filter(move |e|e.activity=="*"||e.activity==activity)
}
pub fn lookup(activity:&str, id:&str)->Option<Entry> {
    entries(activity).find(|e|e.semantic_id==id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn immutable_catalog_has_unique_ids_and_bounded_fixed_translations() {
        let mut keys=std::collections::BTreeSet::new();
        for e in ENTRIES {
            assert!(keys.insert(e.semantic_id));
            assert!(e.zh.len()<=96 && e.en.len()<=96 && e.zh.chars().chain(e.en.chars()).all(|c|!c.is_control()));
        }
        for (activity,count) in [("data-center",15),("ter",6),("pulse",6),("resonance",8),("pulse-sampler-tool",23)] {
            assert_eq!(entries(activity).filter(|e|e.activity==activity).count(),count);
        }
        assert!(lookup("pulse","ter.display.apply").is_none());
        assert!(entries("data-center").count() <= 32);
        assert!(entries("pulse-sampler-tool").count()<=32);
        for (key,role) in [("data-center.filter.assignment","combobox"),("data-center.chart.provider","combobox"),("data-center.workflow.step-type","combobox"),("data-center.workflow.provider","combobox"),("data-center.workflow.saved-recipe","combobox"),("data-center.workflow.recipe-name","textbox")] {
            assert_eq!(lookup("data-center",key).unwrap().role,role);
            assert!(lookup("pulse",key).is_none());
        }
    }
}
