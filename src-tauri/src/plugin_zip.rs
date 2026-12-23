//! Byte-only DKDS Format 2 reader. Mirrors the SDK STORE profile; package
//! provenance, manifest policy specific to a host, and installation are separate.
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

pub const MAX_INPUT_BYTES: usize = 10 * 1024 * 1024;
const MAX_ENTRIES: usize = 66;
const MAX_SOURCE: usize = 4 * 1024 * 1024;
const MAX_TOTAL: usize = 8 * 1024 * 1024;
const DESCRIPTOR: &str = "plugin.json";
const INTEGRITY: &str = "integrity.json";

#[derive(Clone)]
pub struct PluginZip {
    pub manifest: Value,
    pub files: BTreeMap<String, String>,
}

struct Entry<'a> {
    name: &'a str,
    data: &'a [u8],
}

static SCHEMA: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../sdk/plugin-manifest.schema.json"))
        .expect("the bundled DKDS schema must be valid")
});

const fn crc_table() -> [u32; 256] {
    let mut table = [0; 256];
    let mut i = 0;
    while i < table.len() {
        let mut c = i as u32;
        let mut bit = 0;
        while bit < 8 {
            c = (c >> 1) ^ (0xedb88320 & 0u32.wrapping_sub(c & 1));
            bit += 1;
        }
        table[i] = c;
        i += 1;
    }
    table
}
const CRC_TABLE: [u32; 256] = crc_table();
fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(u32::MAX, |c, &byte| {
        CRC_TABLE[((c ^ u32::from(byte)) & 0xff) as usize] ^ (c >> 8)
    })
}
fn u16le(h: &[u8], at: usize) -> u16 {
    u16::from_le_bytes(h[at..at + 2].try_into().unwrap())
}
fn u32le(h: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(h[at..at + 4].try_into().unwrap())
}
fn text(bytes: &[u8]) -> Result<&str, String> {
    std::str::from_utf8(bytes).map_err(|_| "插件包必须使用有效的 UTF-8 文本。".into())
}

fn valid_name(name: &str, len: usize) -> bool {
    if name == DESCRIPTOR {
        return len <= 256 * 1024;
    }
    if name == INTEGRITY {
        return len <= 64 * 1024;
    }
    let lower = name.to_ascii_lowercase();
    if name.len() > 220 || len > MAX_SOURCE
        || ![".js", ".css", ".md", ".txt", ".json"].iter().any(|s| lower.ends_with(s))
        || [DESCRIPTOR, INTEGRITY].iter().any(|n| lower == *n || lower.strip_prefix(n).is_some_and(|s| s.starts_with('/')))
    {
        return false;
    }
    lower.split('/').all(|part| {
        let first = part.as_bytes().first().copied();
        let stem = part.split('.').next().unwrap_or("");
        let reserved = ["aux", "con", "nul", "prn"].contains(&stem)
            || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt"))
                && matches!(stem.as_bytes()[3], b'1'..=b'9'));
        first.is_some_and(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            && !part.ends_with('.') && !reserved
            && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    })
}

// Local entries are contiguous, sorted and follow the SDK's fixed headers.
// Next compare the corresponding central records in the same order instead of
// trusting pointers into input, then require the exact final record and EOF.
fn unpack(bytes: &[u8]) -> Result<Vec<Entry<'_>>, String> {
    let invalid = || "不是规范的 DKDS Format 2 STORE 插件包。".to_string();
    if !(22..=MAX_INPUT_BYTES).contains(&bytes.len()) {
        return Err(invalid());
    }
    let mut locals = Vec::new();
    let mut cursor = 0usize;
    while let Some(h) = bytes.get(cursor..cursor + 30) {
        if u32le(h, 0) != 0x04034b50 {
            break;
        }
        let length = usize::from(u16le(h, 26));
        let size = u32le(h, 22) as usize;
        if locals.len() == MAX_ENTRIES || !(1..=220).contains(&length)
            || u16le(h, 4) != 20 || u16le(h, 6) != 0x0800 || u16le(h, 8) != 0
            || u16le(h, 10) != 0 || u16le(h, 12) != 33
            || u32le(h, 18) as usize != size || u16le(h, 28) != 0
        {
            return Err(invalid());
        }
        let start = cursor + 30 + length;
        let end = start.checked_add(size).filter(|n| *n <= bytes.len() - 22).ok_or_else(invalid)?;
        let name = text(bytes.get(cursor + 30..start).ok_or_else(invalid)?)?;
        let data = bytes.get(start..end).ok_or_else(invalid)?;
        if !valid_name(name, size) || crc32(data) != u32le(h, 14) {
            return Err(invalid());
        }
        if locals.last().is_some_and(|(_, _, previous): &(usize, &[u8], Entry<'_>)| previous.name >= name) {
            return Err(invalid());
        }
        locals.push((cursor, h, Entry { name, data }));
        cursor = end;
    }
    if !(3..=MAX_ENTRIES).contains(&locals.len()) {
        return Err(invalid());
    }
    let central = cursor;
    for (offset, local, entry) in &locals {
        let h = bytes.get(cursor..cursor + 46).ok_or_else(invalid)?;
        if u32le(h, 0) != 0x02014b50 || u16le(h, 4) != 20 || h[6..32] != local[4..30]
            || h[32..42] != [0; 10] || u32le(h, 42) as usize != *offset
        {
            return Err(invalid());
        }
        let start = cursor + 46;
        cursor = start + entry.name.len();
        if bytes.get(start..cursor) != Some(entry.name.as_bytes()) {
            return Err(invalid());
        }
    }
    let end = bytes.get(cursor..).ok_or_else(invalid)?;
    if end.len() != 22 || u32le(end, 0) != 0x06054b50 || u32le(end, 4) != 0
        || usize::from(u16le(end, 8)) != locals.len() || u16le(end, 8) != u16le(end, 10)
        || u32le(end, 12) as usize != cursor - central || u32le(end, 16) as usize != central
        || u16le(end, 20) != 0
    {
        return Err(invalid());
    }
    let entries = locals.into_iter().map(|(_, _, entry)| entry).collect::<Vec<_>>();
    let mut lower = BTreeSet::new();
    let mut total = 0;
    let mut projection = 64;
    for e in &entries {
        if !lower.insert(e.name.to_ascii_lowercase()) {
            return Err(invalid());
        }
        if e.name == DESCRIPTOR {
            projection += e.data.len();
        } else if e.name != INTEGRITY {
            total += e.data.len();
            projection += e.name.len() + 6 + e.data.iter().map(|&b| match b {
                b'"' | b'\\' | 8..=10 | 12..=13 => 2,
                0..=31 => 6,
                _ => 1,
            }).sum::<usize>();
        }
    }
    if total > MAX_TOTAL || projection > MAX_INPUT_BYTES
        || !lower.contains(DESCRIPTOR) || !lower.contains(INTEGRITY)
        || lower.iter().any(|name| name.match_indices('/').any(|(at, _)| lower.contains(&name[..at])))
    {
        return Err(invalid());
    }
    Ok(entries)
}

// The SDK sorts metadata keys as JavaScript UTF-16 strings, then JSON.stringify
// emits any object-index keys in numeric order. Honor both rules.
fn object_index(key: &str) -> Option<u32> {
    let index = key.parse::<u32>().ok()?;
    (index != u32::MAX && index.to_string() == key).then_some(index)
}

fn push_number(number: &serde_json::Number, out: &mut String) -> Result<(), String> {
    let invalid = || "插件包元数据数值无效。".to_string();
    let value = number.as_f64().ok_or_else(invalid)?;
    if !value.is_finite() || (value == 0.0 && value.is_sign_negative())
        || (value.fract() == 0.0 && value.abs() > 9_007_199_254_740_991.0)
    {
        return Err(invalid());
    }
    // Rust's f64 Display produces shortest round-trippable decimal digits;
    // ECMAScript uses fixed notation for magnitudes >= 1e-6 in our safe range.
    if value != 0.0 && value.abs() < 1e-6 {
        out.push_str(&format!("{value:e}"));
    } else {
        out.push_str(&value.to_string());
    }
    Ok(())
}

fn canonical(value: &Value, depth: usize, out: &mut String) -> Result<(), String> {
    if depth > 32 {
        return Err("插件包元数据嵌套过深。".into());
    }
    match value {
        Value::Object(obj) => {
            let mut keys = obj.keys().collect::<Vec<_>>();
            keys.sort_unstable_by(|a, b| match (object_index(a), object_index(b)) {
                (Some(a), Some(b)) => a.cmp(&b),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => a.encode_utf16().cmp(b.encode_utf16()),
            });
            out.push('{');
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 { out.push(','); }
                out.push_str(&serde_json::to_string(key).expect("valid JSON text"));
                out.push(':');
                canonical(&obj[key], depth + 1, out)?;
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 { out.push(','); }
                canonical(item, depth + 1, out)?;
            }
            out.push(']');
        }
        Value::Number(number) => push_number(number, out)?,
        _ => out.push_str(&value.to_string()),
    }
    Ok(())
}
fn canonical_line(value: &Value) -> Result<String, String> {
    let mut out = String::new();
    canonical(value, 0, &mut out)?;
    out.push('\n');
    Ok(out)
}

fn version_is_valid(value: &str) -> bool {
    let (version, suffix) = value.split_once('-').map_or((value, None), |(v, s)| (v, Some(s)));
    let parts = version.split('.').collect::<Vec<_>>();
    parts.len() == 3 && parts.iter().all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        && suffix.is_none_or(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-')))
}

fn check_manifest(m: &Map<String, Value>, files: &BTreeMap<String, String>) -> Result<(), String> {
    let invalid = || "不支持的插件包清单或缺少已声明的文件。".to_string();
    let schema = SCHEMA["properties"].as_object().expect("manifest properties");
    let req = m.get("requiresCore").and_then(Value::as_array).ok_or_else(invalid)?;
    let mut seen = BTreeSet::new();
    let id = m.get("id").and_then(Value::as_str).ok_or_else(invalid)?;
    let entry = m.get("entry").and_then(Value::as_str).ok_or_else(invalid)?;
    if id.is_empty() || !id.as_bytes()[0].is_ascii_alphanumeric()
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        || m.get("name").and_then(Value::as_str).is_none_or(|s| s.trim().is_empty())
        || m.get("version").and_then(Value::as_str).is_none_or(|s| !version_is_valid(s))
        || m.get("apiVersion") != schema["apiVersion"].get("const")
        || m.get("pluginType").is_none_or(|kind| !schema["pluginType"]["enum"].as_array().unwrap().contains(kind))
        || m.keys().any(|key| !schema.contains_key(key))
        || req.iter().any(|item| {
            !schema["requiresCore"]["items"]["enum"].as_array().unwrap().contains(item)
                || !item.as_str().is_some_and(|item| seen.insert(item))
        })
        || entry.len() <= 3 || entry.contains('/') || entry.contains('\\') || !entry.ends_with(".js")
    {
        return Err(invalid());
    }
    let mut declared = BTreeSet::new();
    fn claim<'a>(name: Option<&'a str>, suffix: &str, files: &BTreeMap<String, String>, declared: &mut BTreeSet<&'a str>) -> bool {
        name.is_some_and(|name| name.to_ascii_lowercase().ends_with(suffix)
            && files.contains_key(name) && { declared.insert(name); true })
    }
    fn group<'a>(list: Option<&'a Value>, suffix: &str, files: &BTreeMap<String, String>, declared: &mut BTreeSet<&'a str>) -> bool {
        list.is_none_or(|list| list.as_array().is_some_and(|items| items.len() <= 64
            && items.iter().all(|v| claim(v.as_str(), suffix, files, declared))))
    }
    if !claim(Some(entry), ".js", files, &mut declared) {
        return Err(invalid());
    }
    for row in [Some(m), m.get("platformPresentation").and_then(|p| p["desktop"].as_object()),
                 m.get("platformPresentation").and_then(|p| p["mobile"].as_object())].into_iter().flatten() {
        if !group(row.get("scripts"), ".js", files, &mut declared)
            || !group(row.get("styles"), ".css", files, &mut declared)
        {
            return Err(invalid());
        }
    }
    if m.get("scripts").and_then(Value::as_array).is_some_and(|list| !list.is_empty()
        && !list.iter().any(|v| v.as_str() == Some(entry))) {
        return Err(invalid());
    }
    if let Some(window) = m.get("window") {
        if !group(window.get("scripts"), ".js", files, &mut declared)
            || window.get("runtime").is_some_and(|v| !claim(v.as_str(), ".js", files, &mut declared))
        {
            return Err(invalid());
        }
    }
    if let Some(tasks) = m.get("tasks") {
        let tasks = tasks.as_array().filter(|a| a.len() <= 64).ok_or_else(invalid)?;
        for task in tasks {
            if !claim(task.get("entry").and_then(Value::as_str), ".js", files, &mut declared)
                || !group(task.get("imports"), ".js", files, &mut declared)
            {
                return Err(invalid());
            }
        }
    }
    if files.keys().any(|key| key.to_ascii_lowercase().ends_with(".js") && !declared.contains(key.as_str())) {
        return Err(invalid());
    }
    Ok(())
}

fn metadata_cost(value: &Value) -> usize {
    match value {
        Value::Array(items) => items.len().max(1) + items.iter().map(metadata_cost).sum::<usize>(),
        Value::Object(obj) => obj.len().max(1) + obj.values().map(metadata_cost).sum::<usize>(),
        _ => 0,
    }
}

#[cfg(test)]
thread_local! { static READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }

#[cfg(test)]
pub(crate) fn test_read_count() -> usize { READS.with(std::cell::Cell::get) }

pub fn read(bytes: &[u8]) -> Result<PluginZip, String> {
    #[cfg(test)]
    READS.with(|count|count.set(count.get()+1));
    let entries = unpack(bytes)?;
    let file = |name| entries.iter().find(|e| e.name == name).map(|e| e.data).expect("checked entries");
    let inventory = entries.iter().filter(|e| e.name != INTEGRITY).map(|e| {
        json!({"path": e.name, "bytes": e.data.len(), "sha256": format!("{:x}", Sha256::digest(e.data))})
    }).collect::<Vec<_>>();
    if canonical_line(&json!({"algorithm":"sha256","files":inventory}))?.as_bytes() != file(INTEGRITY) {
        return Err("插件包文件清单与校验值不一致。".into());
    }
    let descriptor = file(DESCRIPTOR);
    let doc: Value = serde_json::from_str(text(descriptor)?).map_err(|_| "插件包描述文件不是有效的 JSON。".to_string())?;
    let manifest = doc.get("manifest").filter(|m| m.is_object()).ok_or("缺少插件包清单。")?;
    if doc.get("packageFormat").and_then(Value::as_u64) != Some(2)
        || canonical_line(&json!({"packageFormat":2,"manifest":manifest}))?.as_bytes() != descriptor {
        return Err("不是规范的 Format 2 描述文件。".into());
    }
    let files = entries.iter().filter(|e| !matches!(e.name, DESCRIPTOR | INTEGRITY))
        .map(|e| Ok((e.name.to_owned(), text(e.data)?.to_owned())))
        .collect::<Result<BTreeMap<_, _>, String>>()?;
    check_manifest(manifest.as_object().unwrap(), &files)?;
    if metadata_cost(manifest) + 4 + files.len() > 16_384 {
        return Err("插件包元数据超过大小限制。".into());
    }
    Ok(PluginZip { manifest: manifest.clone(), files })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};

    fn fixture() -> Vec<u8> {
        // Generated with sdk/format2/plugin-package-codec.mjs writePackage.
        STANDARD.decode(include_str!("../../tests/fixtures/tauri-format2-sample.b64").trim()).unwrap()
    }

    #[test]
    fn reads_canonical_sdk_format2_store() {
        let pkg = read(&fixture()).unwrap();
        assert_eq!(pkg.manifest["id"], "org.dkds.fixture.readonly");
        assert_eq!(pkg.manifest["name"], "读取示例");
        assert_eq!(pkg.manifest["version"], "1.2.3-preview.1");
        assert_eq!(pkg.files.len(), 4);
        assert_eq!(pkg.files["parts/help.js"], "// helper ✓\n");
        assert!(!pkg.files.contains_key(DESCRIPTOR));
        assert!(!pkg.files.contains_key(INTEGRITY));
    }

    #[test]
    fn rejects_wrong_format_and_incomplete_zip() {
        assert!(read(br#"{"schema":1,"manifest":{},"files":{}}"#).is_err());
        let mut data = fixture();
        data.pop();
        assert!(read(&data).is_err());
        assert!(read(&vec![0; MAX_INPUT_BYTES + 1]).is_err());
    }

    #[test]
    fn rejects_nonportable_asset_names() {
        for invalid in ["../helper.js", "aux.js", "Plugin.JSON", ".entry.js", "nested//file.js",
                        "folder.with.dot./entry.js", "notes.exe", "lower/intÉ.js"] {
            assert!(!valid_name(invalid, 10));
        }
        assert!(valid_name("folder.with-dot/x_1.JS", 10));
    }

    #[test]
    fn standard_crc_and_json_metadata_examples() {
        assert_eq!(crc32(b"123456789"), 0xcbf43926);
        let obj = json!({"9": "nine", "10": "ten", "2":"two", "duration":1e-7,
                         "children":["✓",1e-6,-0.000014]});
        assert_eq!(canonical_line(&obj).unwrap(),
            "{\"2\":\"two\",\"9\":\"nine\",\"10\":\"ten\",\"children\":[\"✓\",0.000001,-0.000014],\"duration\":1e-7}\n");
    }
}
