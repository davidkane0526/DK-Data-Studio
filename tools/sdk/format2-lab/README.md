# Private SDK lab: text-only Format 2 proof

This directory contains opt-in, **in-memory experiments**, not a public packaging contract. Desktop now accepts the bounded text-only STORE profile alongside JSON through its existing manual picker. No default format, SDK CLI, channel, updater or API version switches to Format 2. The lab stays under `tools/sdk`, outside the shipped `sdk/` directory and authoring corpus. The ordinary SDK developer bundle uses the extracted deterministic ZIP writer with its original compression policy. A compressed SDK export is **not** a plugin.

Run only the inert examples in this directory from a checkout that has the schema-1 inventory:

```sh
node --test tools/sdk/format2-lab/container.test.js
```

## Source-checkout codec (opt in)

The implementation is `tools/sdk/plugin-package-codec.js`; this directory's
`container.js` forwards to it. The source tool is not a switch in the
distributed SDK, a public CLI release or a request to change a feed.

```js
const { readPackage, writeFormat2 } = require('./tools/sdk/plugin-package-codec');
const zipBytes = writeFormat2(jsonBytes, jsonPin); // pin describes the input
const view = readPackage(zipBytes, zipPin);       // a different pin for the ZIP
```

On supported Desktop builds only, a plugin can call
`await ctx.packages.readPackage(bytes, expected)` with a Uint8Array and a
trusted `{bytes,sha256,id,version,apiVersion}` index record for itself.
An optional numeric `packageFormat` (1 for JSON or 2 for STORE) must match
the input, including on the SDK paths. The result is a detached
`{schema:1,manifest,files}` object, not an install approval. There is no
path, network, install or update fallback in this operation. Check for the
function before choosing a download; hosts without it retain their JSON
path. Do not downgrade to JSON after a failed check. Existing installation
and activation rules still apply, and a digest alone never proves trust.

## What the experiment proves

- `readPackage(input, expected)` requires bytes and a separately supplied `{bytes, sha256}` before parsing. Optional expected ID, version and API version constrain the result. The tests derive the JSON pins from known synthetic fixtures and pin the ZIP outputs as golden bytes. A hash is not proof of a trusted author.
- A single frozen view exposes `manifest`, sorted per-source-file byte/hash rows, the original container identity and byte count, `readText(name)` and a copied `schema1Bytes()`. Original JSON bytes are preserved for JSON inputs. ZIP to JSON preserves the manifest, array order, file names and exact text, not JSON formatting. In the SDK, the existing schema-1 inventory independently checks both forms. This does not replace runtime manifest, inline declaration, dependency, permission, UI, host or trust validation.
- `writeFormat2(jsonBytes, expected)` accepts only the three-field JSON schema-1 envelope. It produces deterministic ZIP32, UTF-8 flag, STORE only (1:1), DOS timestamp 1980-01-01 00:00, ASCII path order, no extraction, no evaluation. The two fixtures exercise a single entry and multiple scripts, CSS, mobile presentation, documentation, line endings and Unicode source text. The reader accepts only canonical bytes, not arbitrary equivalent ZIP encodings.
- `plugin.json` is `{packageFormat: 2, manifest}`. `integrity.json` lists every other member including the descriptor as `{path, bytes, sha256}` under `{algorithm: "sha256", files}`. The required outer digest covers the inventory itself. Metadata is recursively ordered using sorted JS object keys, JSON.stringify and one LF. Array order is never sorted.
- The reader walks bounded local records without following central directory offsets, then compares each local header, CRC, directory and end record to the canonical writer's bytes, and the complete inventory to the raw member sizes and hashes. It does not assemble another copy of the archive. Only after those checks does it decode the descriptor and source bodies. It does not inflate, mount, write, import or run a file.
- Budget: 10 MiB for the input and bounded JSON projection, 64 text assets, 4 MiB per asset, 8 MiB total, 256 KiB descriptor and 64 KiB inventory. Portable ASCII paths, reserved metadata names, text extensions and current API constraints are intentionally stricter than historical JSON. Compressed entries, binary resources, ZIP64, comments, extra fields, links and unknown encodings are outside the profile. The proof keeps data in memory; it is not a streaming or lazy mobile reader.

## No default distribution change

Do not use these experiments as an installer or a reason to change release channels. General rollout still requires prior visual and interaction acceptance (including the built-in analysis workbench and external instrument workbench), a reviewed shared reader and legacy compatibility tests on Desktop, Android SAF and storage, LAN, AI and downstream product hosts, bounded resource access, source/manifest and dependency checks, trusted-source approval and recovery of installed state. Keep the existing JSON channels for old hosts. Verify real import/update, cross-version project reopening, offline/interrupted updates, failed activation rollback, hot/full releases and source/package identity before considering any switch. The dormant lab has no migration or version-bump side effects.

## Explicit host-boundary experiment

Run from a source checkout, never from the app or a plugin:

```sh
node --test tools/sdk/format2-lab/container.test.js tools/sdk/format2-lab/host-inspection.test.mjs tools/sdk/format2-lab/store-core.test.mjs tools/sdk/format2-lab/delivery-preview.test.mjs
```

`src/core/plugins/format2/bounded-input.mjs` accepts a Uint8Array or a **trusted, already bound**
`options => io.readDataChunks({ ...options, path: selected })` function.
The caller supplies the separately pinned byte count, raw SHA-256 hex,
id, version and API version. It snapshots these before the first await.
This module returns only a verified **byte transport**, with a frozen
pin and copies on demand; identity is still a claim at this point. This
module has no path, picker, credentials, network, plugin or storage API.
Use the existing Core `DKDSPackageCheck.sha256Hex` as the digest adapter.

Core enforces the chunk and in-flight limits and owns the read-session
token. Consumers must check contiguous offsets and exact counts, reject
truncation, and honor cancellation even after hashing. For unknown host
sizes we request one extra byte to observe EOF. The 10 MiB cap still
applies: at the exact cap an unknown-length input with no reported EOF
is rejected. A known positive size remains a host assertion, not
independent proof that a SAF provider reported the entire document.
A bounded bridge is not a lazy package reader. The lab still materializes
the input, makes defensive copies and may materialize the JSON projection.

`host-inspection.mjs` (Node **only**) composes the transport with the
**existing** `readPackage`, which rechecks the outer digest and verifies
identity and the correct container profile. It then passes a detached
schema-1 projection to a trusted host normalizer. Only the ordinary
entry/scripts, styles and enabled defaults are accepted as differences.
A changed declaration or changed source file fails inspection. The
original immutable Package view, not a second package model, is returned.
Neither a successful inspection nor a valid pin authorizes execution.

## Portable STORE projection, still not an installer

`src/core/plugins/format2/store-core.mjs` owns the single STORE parser. Both the synchronous SDK
route and the asynchronous `inspectStoreForHost` route use it. The reader
and SDK writer share CRC and record layout in `src/core/plugins/format2/zip-records.mjs`. Only
the writer has the existing optional Deflate path. The portable module
graph uses browser byte arrays, TextEncoder/Decoder and structuredClone.
It does not import the Node SDK inventory or any compression runtime.

For an explicitly selected, trusted test fixture, pass the already bound
source, independent pin and **host-supplied** adapters as follows:

```js
const view = await inspectStoreForHost(source, pin, {
  schema: trustedManifestSchema, // checkout's sdk/plugin-manifest.schema.json
  sha256Hex: DKDSPackageCheck.sha256Hex,
  normalize: DKDSMobilePluginPackage.normalize,
  signal
});
```

The portable route accepts STORE only; it never tries to interpret a failed
archive as JSON. It verifies the outer digest, then processes one member
digest at a time. The pinned descriptor, declared script order, source
bytes and host projection must agree. Cancellation can stop a result even
after a hash settles, not interrupt an already running digest. The host
must supply a trusted schema and real normalizer, never values from the
package. Hashes prove byte agreement, not author or install authority.

The Node tests exercise Desktop and Mobile's actual normalization routines
(the latter in a VM), known CRC and ZIP vectors, 64 assets, non-alphabetic
script order and the Core fallback digest. These tests do not certify real
WebView or storage behavior. The old Node inventory remains an additional
SDK gate; its equality cannot be assumed for every host or historical
manifest. No product code imports these lab files. Keep JSON on its
existing path. Do not ship a second parser, a Node shim or a silent fallback.

## Product boundaries

- Desktop's manual picker passes its selected file to
  `desktop/plugin-package-reader.js`. It bounds the open file, recognizes
  canonical STORE by the ZIP local-header signature, verifies the inventory
  and host projection, and returns the legacy envelope. A locally measured
  SHA-256 is **not** a trusted publisher pin. The ordinary install plan,
  dependency checks, explicit trust confirmation and recovery still apply.
  Installation writes normalized JSON, not a ZIP. Startup does not activate
  archives simply placed in the installed directory. There is no extraction.
  See `node tests/test-desktop-plugin-dual-reader.js`.
- Android's picker (`src/web-bridge.js`) still obtains a full Base64
  payload and decodes text. The existing Core binary read route uses
  `src/core/host/io-runtime.js`, the Web bridge, the React Native router
  and Android document sessions. It requires a registered file reference,
  not the raw picker result. Real SAF, memory, interrupted I/O, permission
  and low-storage trials remain open. Web clients gain no install route.
- LAN, AI authoring, SDK CLI, downstream packaging and update channels
  stay on schema 1. Installed records with host metadata are not outer
  three-field source packages. Neither activated migration nor a new
  publication format is covered by this experiment.

## Local, read-only companion preview

`delivery-preview.mjs` rehearses comparison **before** choosing an
installer or creating a plan. It is not a new channel or an update policy.
Only use inert test data and trusted checkout adapters:

```js
import { previewDelivery } from './delivery-preview.mjs';

const result = await previewDelivery({
  json: { source: v1Bytes, pin: v1Pin },
  store: { source: v2Bytes, pin: v2Pin }
}, {
  compareStore: true, // omit to skip the second input entirely
  normalize: hostNormalizer,
  schema: trustedManifestSchema,
  sha256Hex: DKDSPackageCheck.sha256Hex,
  signal
});
```

Use an independent pin for **each** byte sequence, not a digest taken
from that input. Each pin needs `{ id, version, apiVersion, bytes, sha256 }`.
The first three must agree. A source is a byte array or the already bound
chunk reader described above. This code never locates a file or acquires
a reference. A future picker must distinguish its own references from
borrowed references and release its own on exit as well as closing read
sessions. Do not reset an active workspace for this purpose.

- The default checks the JSON envelope, identity and host normalization
  only. `JSON_ONLY` is not SDK certification. Only literal `true` requests
  the additional comparison. A missing or incompatible companion never
  initiates discovery, download, installation or a retry in another format.
- `HOST_PAIR_MATCH` requires both outer pins, the bounded STORE inventory,
  agreement with the original JSON manifest (including omitted fields and
  order within arrays), exact file names and text, and the strict existing
  host check on both projections. Compact JSON and the SDK's two-space +
  LF encoding are recognized. Other equivalent encodings require review.
- `SOURCE_DIFFERS`, `HOST_DIFFERS`, `JSON_ENCODING_REVIEW` and
  `STORE_HOST_REJECTED` are not a match. Neither are cancellations, absent
  inputs, incomplete pins, identity mismatches or read failures. The frozen
  report only contains status, verified-input bookkeeping and, when
  relevant, names of defaulted JSON window fields. It is not an install
  token, a source of authority or a replacement for SDK validation.
- Compare formats **on the same host** separately from comparing hosts.
  For example, a sparse window may normalize equally from both formats
  on Desktop, yet add an undefined runtime, empty script list and default
  persistence not present on Mobile. An undefined property disappears
  during JSON serialization. Only absent runtime → undefined and absent
  scripts → [] are accepted as host defaults; implicit persistence still
  stops this candidate. This alone proves neither data loss nor a failed JSON install.

Keep the original JSON file, checksum, discovery and approval path intact.
Existing consumers must never be directed to alternate bytes. The private
preview does not authorize publishing a companion. Real native picker ownership, memory limits, platform parity,
interrupted reads, trust and rollback remain separate acceptance gates.
