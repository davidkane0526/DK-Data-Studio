# Installable Plugin Packages (`.dkplugin`)

## Purpose

DK Data Studio supports installable plugins on Desktop and Android so a new algorithm or scientific workflow does not require rebuilding the application.

The default `.dkplugin` is text-only schema-1 JSON. An explicit [archive workflow](#optional-zip-store-profile) can package the same text for a compatible host; do not rely on the extension to identify the bytes.

```text
DK Data Studio desktop
        ↓ Plugin Manager → Install Plugin
<userData>/plugins/<plugin-id>.dkplugin
        ↓
Plugin Kernel
        ↓
commands / activities / UI / detectors / workflows / charts
```

This mechanism is intentionally separate from built-in plugins. External plugins **cannot** use the reserved `builtin.*` namespace and cannot overwrite a built-in plugin.

## Updating a legacy external package

After installing a **full compatible host**, enable the original plugin and open
**Plugin Manager → Check for updates** on its card. This fallback is only shown
when the active external package matches a reviewed release entry and supplies
no card actions. Save the project, finish all work and disconnect first. Review
the version, publisher host and SHA-256 in the trust prompt; cancel leaves the
package unchanged. Accepting replaces the same ID without uninstalling. Restart
the application and verify the version. Subsequent checks use the new plugin’s
own control and channel. This is not a background upgrade or an app update.

An entry marked `hold` is **information only**: the check shows why installation
is blocked and leaves the package in place. It does not download, authorize,
execute a command or write files. Even an empty current workspace cannot prove
all saved projects are compatible. Only `available` entries may ask to install.
Show the reviewed, plain-text migration notice before confirmation.

The release-only `release-catalog/plugin-upgrades.json` ships fixed, product-scoped
transitions. Each one must pin the installed schema/manifest/files fingerprint
(normalizing omitted `window.scripts` to `[]`), exact target JSON bytes, SHA-256,
plugin/API versions, minimum Core and a guarded command domain. Keep the pinned
target available independent of the rolling feed. Legacy commands consume JSON
text only: no ZIP reconstruction or format fallback. A supported native host
also checks for a changed installation in its final transaction; a renderer-only
refresh cannot add this capability to an old desktop preload. An unsupported
host, unverifiable installation, unknown or busy state, network/integrity error,
or changed source must stop the operation, never select another package.
Do not redirect an old channel to packages its clients cannot load.

### DKDS 3.72.42 release gate for the old 4200 package

The recovery entry applies to the exact installed **0.8.106** external package.
The reviewed target is **0.8.205**, not 0.8.201 or 0.8.204. The program update
does not install the plugin or redirect the older channel. The compatible
plugin retains supported old native fixed/list schedules and compliance
choices, and allows edits without converting timing mode. Unverifiable
older plans can be inspected and exported but cannot run as-is.

Before enabling the target, verify the official DKTS Pages run, its exact
reviewed commit, and the JSON/STORE digests produced by the checked artifact
build. Use the existing signing workflows for both DKDS native hosts. Use those values, **not digests copied from
the same live update index**, to verify the public readback:

```sh
node release-catalog/verify-4200-binding.cjs "$REVIEWED_DKTS_COMMIT" "$APPROVED_205_JSON_SHA256" "$APPROVED_205_ZIP_SHA256" > ../dkds-4200-catalog.checked.json
```

The tool is read-only; it emits a complete candidate catalog only after a
bounded HTTPS readback of the frozen source, exact 0.8.205 JSON and STORE,
and matching live update indices before/after both reads. It validates the
target with the same parser as the desktop host, requires the origin to allow
renderer downloads, and refuses any other release or previously bound digest.
After reviewing success and the patch, apply the emitted catalog to
`release-catalog/plugin-upgrades.json` for a **full-host** release. Keep the
source and target archives immutable. Do not modify signing, updater feeds or
the compatibility channel and do not bind an unsigned local test identity.

For both Windows and Android, save or export an existing project and make a
backup of the old plugin, install the full app using its signed update channel,
enable the external plugin, then use **Plugin Manager → Check for updates**.
The program update does not automatically install the plugin. Its installer
requires a local confirmation, the original package identity, and an idle,
disconnected source. After installing, restart and verify a saved legacy
project offline before reconnecting hardware. A project overwritten by
a different release cannot have its original schedule reconstructed by this
host bridge; use the original project backup. Test the existing updater and
both native hosts before claiming delivery.

## Package format

Schema version 1 (shape only; placeholder file contents):

```json
{
  "schema": 1,
  "manifest": {
    "id": "com.example.strong-detector",
    "name": "Strong Detector",
    "version": "1.0.0",
    "apiVersion": "1.19.0",
    "entry": "plugin.js",
    "pluginType": "algorithm",
    "platformPresentation": {"desktop":{"mode":"shared"},"mobile":{"mode":"adaptive"}},
    "scripts": ["plugin.js"],
    "styles": ["style.css"],
    "enabled": true,
    "requiresCore": ["analysis.algorithms"],
    "capabilities": ["analysis.peak-detector"]
  },
  "files": {
    "plugin.js": "...JavaScript source...",
    "style.css": "...CSS source..."
  }
}
```

Limits and Plugin API 1.19 layout safety are enforced before installation:

- package id must be valid and cannot start with `builtin.`;
- all paths must be relative and cannot traverse outside the package;
- JavaScript entries must end in `.js`;
- styles must end in `.css`;
- only text files are accepted;
- file count and total package size are bounded;
- the declared Plugin API must be exactly `1.19.0`; earlier 1.x packages are rejected before activation;
- API 1.16 workspace CSS cannot own Core shell selectors/viewport geometry or silently clip semantic UI; the same rules are checked by the standalone SDK and again by the application installer.
- SDK packages target Plugin API `1.19.0`; packages declaring any other Plugin API version are rejected before activation.

## Build a package

A complete external detector template is in:

```text
examples/external-plugins/resonance-detector-template/
```

For application maintainers, package any external plugin folder with:

```bash
npm run plugin:package -- examples/external-plugins/resonance-detector-template detector.dkplugin
```

For third-party developers, the standalone SDK requires no application source tree:

```bash
node sdk/tools/dkds-plugin.js validate my-plugin
node sdk/tools/dkds-plugin.js package my-plugin my-plugin.dkplugin
```

The distributable SDK contains the manifest schema, API declarations, validator/packager, standalone-workbench, true-TOP-workbench, tool and algorithm templates. For a dedicated TOP start from `sdk/templates/top-workspace-plugin/` and read `sdk/TOP_WORKSPACES.md`.

The folder must contain `plugin.json` and its declared source/style files.

## Read-only SDK inventory (JSON schema 1)

Use **inspect** on an existing package before considering any trusted-source validation. It reads one bounded regular file, never follows package paths, never runs entry code, and writes no files. By contrast, the SDK's **validate** and **package** commands evaluate the plugin entry in a development harness: use them only on source you trust.

```sh
node sdk/tools/dkds-plugin.js inspect my-plugin.dkplugin
node sdk/tools/dkds-plugin.js inspect my-plugin.dkplugin "$EXPECTED_SHA256"
```

The JSON report contains `format`, `schema`, `id`, `version`, `apiVersion`, exact input `bytes` and `sha256`, `digestCompared`, and sorted `files` rows (`path`, `bytes`, `sha256`). Without an independent expected digest, `digestCompared` is false. Mismatches fail rather than returning a positive report. The SDK module `require('./sdk/package-inventory').inspectPackageBytes(bytes, expected)` accepts a Uint8Array and an optional expected record: `sha256` required when supplied, with optional exact `bytes`, `id`, `version`, and `apiVersion`.

The outer hash covers **all** bytes including metadata and JSON whitespace. File rows hash the UTF-8 text values after JSON decoding, without newline normalization. They do not include the manifest or establish load order. A matching hash is not a signature, proof of trust, API review or permission to install.

This opt-in SDK profile requires UTF-8 JSON without BOM, numeric schema 1, the current SDK identity fields and a map of text files. It limits input to 10 MiB, 64 files, 4 Mi UTF-16 code units per file and 8 Mi total. Metadata depth is limited to 64 and structural items (open containers and commas) to 16,384. Only canonical relative NFC names up to 220 code units and JS/CSS/Markdown/JSON/TXT assets are inventoried. Duplicate JSON keys, case collisions, missing referenced assets and undeclared JS files fail inspection. The inventory is intentionally narrower than some historic JSON readers. It does not replace host manifest, capability, dependency or source checks.

### Optional ZIP STORE profile

See [the runnable standalone example](../sdk/README.md#optional-archive-packaging-nodejs-18).
These opt-in developer commands do not change the default package or installation paths:

```text
package-archive <schema1-file> <new-store-file> <id> <version> <apiVersion> <bytes> <sha256>
inspect-archive <store-file> <id> <version> <apiVersion> <bytes> <sha256>
verify-pair <schema1-file> <store-file> <id> <version> <apiVersion> <json-bytes> <json-sha256> <zip-bytes> <zip-sha256>
```

Each command checks the input identity, byte count and externally expected SHA-256.
Do not pass the JSON pin for its ZIP. The JSON input must be a source package
(`schema`, `manifest`, `files`), not a host's installed record with extra fields.
There is no folder extraction, source execution, installation or fallback to a
different format. Use a new output path. On any error discard incomplete output.

The canonical ZIP32 profile uses UTF-8 names, fixed timestamps, sorted entries,
STORE (no compression) and no extra fields. `plugin.json` (up to 256 KiB)
contains `packageFormat: 2` and the single manifest. The final inventory is
`integrity.json` (up to 64 KiB) with byte sizes and SHA-256 of the descriptor
and assets, excluding itself. Both names are reserved. Use only portable,
relative ASCII paths with no duplicate or case-colliding names. Binary data,
general ZIPs, Deflate, and undeclared executable scripts are not supported.
The SDK README lists byte and file limits. The inventory does not authorize
running code. Confirm the publisher and check host compatibility separately.

### Verify two delivery formats

Use `verify-pair` with separate expected sizes and hashes from the reviewed
build, not values learned from the downloads under test. On success, check
exit 0 and `sourceParity:true`; the report records `json.packageFormat:1`,
`archive.packageFormat:2`, their individual byte counts, SHA-256 hashes and
`digestCompared:true` for each. `files` covers plugin assets only. A mismatch
between two valid inputs reports a manifest field or asset path on stderr
and exits 2 without a JSON report. Do not publish the pair on failure.

The comparison uses the original schema-1 declarations, **before** host
normalization. For example, an omitted `styles` and an explicit `styles:[]`
are distinct. Generated ZIP `plugin.json` and `integrity.json` are container
metadata, not extra plugin assets. The ZIP's schema-1 projection need not
recreate JSON whitespace or object key order. Retain the original JSON bytes
and their own pin for legacy delivery and rollback.

### Migration boundary

- Verify each format in a separate disposable profile of a host that supports it. Check the installed ID, version and active instance after restart. Check declared `requiresCore` against the host and exercise the actual registered capabilities; matching declarations grant no permissions.
- Keep the previous known-good package and project backup. For an external update, exercise an activation failure and verify the previous package, commands and project state after restart. For a bundled override, install a strictly newer compatible version, restart, remove the override and verify the bundled version after another restart. These are host tests, not steps performed by the CLI.

- Keep existing JSON writers and transfer hashes. The ZIP produced by SDK **export** distributes developer tools, not an installable plugin. Legacy `inspect` refuses ZIP input; a filename, SDK number or Plugin API version never negotiates a new package format.
- A new delivery path must first demonstrate the same manifest identity, script order, task/window and platform assets, source checks and one active plugin per ID in the existing Kernel. Equal inventory rows alone cannot prove that.
- Before changing any default: test local import, generated object validation, LAN, same-ID updates, restart-pending overrides and recovery on each supported host. Include activation failures, interrupted writes, offline restart and preserved project data. Keep JSON delivery for existing hosts until compatibility is verified.

## Install / update / uninstall

Desktop application:

```text
Plugins
→ Install Plugin
→ choose *.dkplugin
```

The application displays a warning before installation because the package contains executable JavaScript.

Installing another package with the same external plugin id is treated as an update. Runtime loading/activation is part of the transaction. If the updated plugin fails to load, the kernel restores the previous installed package and runtime definition when possible.

External plugin cards expose:

```text
enable / disable
reload / retry
uninstall
```

Uninstalling a plugin does **not** delete its namespaced project data. Installing the current-contract plugin with the same id can access that plugin namespace again.

## Peak detector plugin contract

Peak detectors are normal plugins. A detector registers a provider:

```js
ctx.analysis.algorithms.register('my-detector-v1', {
  category: 'peak-detector',
  name: 'My Detector',
  description: '...',
  default: false,

  defaultSettings() {
    return { threshold: 3 };
  },

  parameterSchema: {
    fields: [
      { id: 'threshold', type: 'number', label: 'Threshold', default: 3 }
    ]
  },

  evidence: {
    custom: { key: 'custom', label: 'Custom evidence', glyph: '◆', symbol: 'diamond' }
  },

  detect(sweep, settings, options) {
    // Return peak candidate objects using raw sampled V/I coordinates.
  }
});
```

The Resonance Workbench discovers `peak.detectors` dynamically. It does not know the detector id in advance. Therefore a stronger detector can replace the built-in robust detector without editing the workbench or core application.

### Scientific invariant

For resonance analysis, an external detector must preserve the established contract:

> transformed/derived signals may locate candidate regions, but the final reported `Vpk` must map back to a real raw I–V sample coordinate.

Do not return derivative extrema as physical `Vpk` values.

## UI plugins

An external package can also customize its own user interface through Plugin API contributions:

```text
ui.activities
ui.sidebar
ui.toolbar
ui.mainTools
ui.mainOverlays
ui.mainViews
ui.inspectors
ui.groupViews
ui.groupCharts
ui.pages
ui.panels
ui.shortcuts
ui.styles
```

This is the preferred route for new experimental workflows. Do not patch `src/index.html` or the global toolbar merely to add a domain feature.

## Security model

An external plugin is **executable JavaScript**, not a passive data file.

Renderer context isolation prevents it from directly importing Node/Electron modules, but a plugin can use documented host/plugin APIs, inspect data made available to it, manipulate its DOM UI, and use ordinary browser capabilities.

Therefore:

- install only plugins you trust or whose source you have reviewed;
- do not install unknown `.dkplugin` files received from untrusted sources;
- the application deliberately shows a warning before installation.

This is not a cryptographically signed marketplace system.

## Web and Android

LAN Web remains a non-installing client. Android/React Native is a distinct native host. Builds with the bounded dual reader accept either JSON or this text-only STORE profile through the user-selected document picker, up to 10 MiB. Keep JSON for older hosts and unverified update paths. The package is validated and stored in the application's private IndexedDB storage, then loaded by the same Core plugin kernel; there is no Android source conversion step.

Algorithm/data/workbench packages using documented Plugin API contracts are portable. `ctx.ui.actions` is projected into the native action sheet, and PluginWorkspace PRIMARY/PRIME/SUB plus true-TOP window contracts are mapped to Android routes/layout. Direct Electron/Node access, private desktop DOM coupling and mouse-only controls are not portable and must be replaced with Core host/platform/input services.

Android and Desktop both execute one current package per plugin id. LAN distribution may transfer the current package, but neither host maintains an executable compatibility/history chain. Scientific algorithms remain shared; do not create a separate Android-only implementation.

## Optional dedicated window in an external package

Installed `.dkplugin` packages may use the same `manifest.window` contract as built-in plugins. When present, `scripts/package-plugin.js` automatically includes `window.runtime` and `window.scripts` in the package in addition to the ordinary plugin scripts/styles.

```json
"window": {
  "activity": "my-analysis",
  "title": "My Analysis",
  "prewarm": true,
  "reuse": true,
  "persistence": "project",
  "runtime": "window-runtime.js",
  "scripts": ["analysis-engine.js"],
  "dependencies": ["scientific-renderer", "platform", "plugin-kernel"]
}
```

The package still registers its Activity normally with `openMode:'window'`. Project-safe results should be registered through `ctx.project.registerSlice(...)` or stored as Data Model artifacts. The dedicated renderer merges only the external plugin's namespace and artifact deltas back into the project, so it cannot replace unrelated plugin state with an older prewarmed project snapshot.

If an installed package is updated while DK Data Studio is running, the package installation revision changes. Any hidden renderer from the previous revision is destroyed and a fresh dedicated renderer is created/prewarmed from the updated package.

## Current package and algorithm catalog

DK Data Studio executes one current package per plugin id. Updating an external package is transactional: if activation of the newly written package fails during that install operation, the installer may restore the file it just replaced so the transaction does not leave a broken installation. That immediate transaction restore is scoped to the in-progress write and does not create selectable prior package versions.

Algorithm Provider packages may register multiple exact versions of a scientific algorithm in the **current active package** for reproducible project locks. Publish those versions through `algorithmProvides`:

```json
{
  "algorithmProvider": true,
  "algorithmCategories": ["transport-transform", "ter-analysis"],
  "algorithmProvides": [
    {"category":"transport-transform","id":"transport.didv","version":"1.0.0"},
    {"category":"ter-analysis","id":"ter.high-low-ratio","version":"1.0.0"}
  ],
  "pluginDependencies": [
    {"id":"other.provider"}
  ]
}
```

`pluginDependencies` contains current package IDs only. Algorithm lookup considers currently installed providers only. When a project locks an unavailable algorithm version, Workbench code uses the Core Algorithm API to inspect/reload currently installed providers and must keep the exact project lock unchanged.

### Standalone workbench defaults and data ownership (Plugin API 1.19)

A package declared as `pluginType: "workbench"` that calls `ctx.ui.pages.add(...)` and does not declare a `workspace.role` is a standalone primary activity by default. It appears in the main activity strip according to `order`; it is not inserted into another workbench's contextual toolbar. Set `presentation: "toolbar"` only when a page is intentionally a contextual sub-tool.

`icon` is optional in the manifest. Core provides a category default icon when neither `manifest.icon` nor `workspace.icon` is supplied.

Imported project data is stored once and assigned to zero, one, or multiple analysis workbenches. New plugins should require `data.sources` and read sources through `ctx.data.sources.list()`. A workbench receives its own scoped view automatically. Source assignment is centralized in Import/Data Center rather than implemented by each plugin.

### True TOP workbench contract (Plugin API 1.19)

A workbench does not become TOP merely because it uses `ctx.ui.workspaceSurface` / PluginWorkspace. A true TOP must declare `workspace.role: "top"`, a matching dedicated `window.activity`, register an Activity with `openMode: "window"`, and register one `ctx.ui.topWorkspace` layout. Core uses that same implementation in a dedicated window or, when promoted, as SUPER in the main shell. The standalone SDK validator rejects incomplete/mismatched TOP packages.

Viewport-owned scientific plots in TOP workbenches should use `PluginWorkspace(primaryScroll: "contained")` and a bounded CSS height chain (`height:100%; min-height:0`, with chart rows such as `minmax(0,1fr)`). Do not use an intrinsic-height parent plus a positive-minimum `1fr` responsive chart; that can create a ResizeObserver feedback loop.
