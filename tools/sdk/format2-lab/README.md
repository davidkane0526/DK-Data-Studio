# Private SDK lab: text-only Format 2 proof

This is an opt-in, **in-memory experiment**, not a public packaging contract. No host, installer, SDK CLI, default format, channel, updater or API version switches to Format 2. The lab stays under `tools/sdk`, outside the shipped `sdk/` directory and authoring corpus. The ordinary SDK developer bundle uses the extracted deterministic ZIP writer with its original compression policy. A compressed SDK export is **not** a plugin.

Run only the inert examples in this directory from a checkout that has the schema-1 inventory:

```sh
node --test tools/sdk/format2-lab/container.test.js
```

## What the experiment proves

- `readPackage(input, expected)` requires bytes and a separately supplied `{bytes, sha256}` before parsing. Optional expected ID, version and API version constrain the result. The tests derive the JSON pins from known synthetic fixtures and pin the ZIP outputs as golden bytes. A hash is not proof of a trusted author.
- A single frozen view exposes `manifest`, sorted per-source-file byte/hash rows, the original container identity and byte count, `readText(name)` and a copied `schema1Bytes()`. Original JSON bytes are preserved for JSON inputs. ZIP to JSON preserves the manifest, array order, file names and exact text, not JSON formatting. The existing schema-1 inventory checks both forms. This does not replace runtime manifest, inline declaration, dependency, permission, UI, host or trust validation.
- `writeFormat2(jsonBytes, expected)` accepts only the three-field JSON schema-1 envelope. It produces deterministic ZIP32, UTF-8 flag, STORE only (1:1), DOS timestamp 1980-01-01 00:00, ASCII path order, no extraction, no evaluation. The two fixtures exercise a single entry and multiple scripts, CSS, mobile presentation, documentation, line endings and Unicode source text. The reader accepts only canonical bytes, not arbitrary equivalent ZIP encodings.
- `plugin.json` is `{packageFormat: 2, manifest}`. `integrity.json` lists every other member including the descriptor as `{path, bytes, sha256}` under `{algorithm: "sha256", files}`. The required outer digest covers the inventory itself. Metadata is recursively ordered using sorted JS object keys, JSON.stringify and one LF. Array order is never sorted.
- The reader walks bounded local records without following central directory offsets, then compares a complete re-encoding (including CRC, metadata, directory and end record) and the canonical inventory computed from raw members. Only after those checks does it decode the descriptor and source bodies. It does not inflate, mount, write, import or run a file.
- Budget: 10 MiB for the input and bounded JSON projection, 64 text assets, 4 MiB per asset, 8 MiB total, 256 KiB descriptor and 64 KiB inventory. Portable ASCII paths, reserved metadata names, text extensions and current API constraints are intentionally stricter than historical JSON. Compressed entries, binary resources, ZIP64, comments, extra fields, links and unknown encodings are outside the profile. The proof keeps data in memory; it is not a streaming or lazy mobile reader.

## Blocked from activation

Do not distribute these bytes or use this experiment as an installer. Real activation still requires prior visual and interaction acceptance (including the built-in analysis workbench and external instrument workbench), a reviewed shared reader and legacy compatibility tests on Desktop, Android SAF and storage, LAN, AI and downstream product hosts, bounded resource access, source/manifest and dependency checks, trusted-source approval and recovery of installed state. Keep the existing JSON channels for old hosts. Verify real import/update, cross-version project reopening, offline/interrupted updates, failed activation rollback, hot/full releases and source/package identity before considering any switch. The dormant lab has no migration or version-bump side effects.
