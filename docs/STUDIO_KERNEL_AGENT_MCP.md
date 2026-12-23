# Studio Kernel / AI Agent / MCP Architecture

Use `sdk.authoring.describe` for the running host and bundled SDK versions. For this SDK's contract, see [`sdk/contract.json`](../sdk/contract.json); a standalone SDK export records its build identity in `SDK_MANIFEST.json`.

## 1. One kernel, two clients

The built-in AI Agent and external MCP clients are peers over the same `DKDSKernel` registry. Neither path owns a second data model, plotting stack, plugin API, or project mutation mechanism.

- **Kernel** owns stable callable operations and JSON schemas.
- **Core Capability Runtime** is the deep extension escape hatch. New plugin/Core capabilities become callable through `core.capabilities.*` without adding an Agent-specific bridge.
- **DataFlow / Workflow / Scientific Transform registries** expose typed scientific providers directly.
- **Desktop / Android Host adapters** only provide operating-system capabilities such as files, SMB, secrets and network transport.

This keeps Agent/MCP access broad without binding automation to private renderer variables.

### Live control geometry and visible AI actions

The built-in Agent and MCP share the read-only **`ui.controls.tree`** tool (MCP: **`dkds_ui_controls_tree`**). Start with `{}`, or request e.g. `{"semantic":"project.new","limit":20}`. Each sample identifies its renderer, mounted activity, capture time and sample revision. Nodes have a stable **within-that-renderer** ref, parentRef, role, short name, semantic keys, state and CSS bounding box. A point is returned only if a live DOM hit test reaches that control. `ancestors` completes a paged hierarchy; `nextOffset` continues the current view. A broad scan stops after 25,000 DOM elements; if `scanLimited` is true, query a known semantic key directly. `includeOffscreen:true` also describes clipped, covered or offscreen controls with **no usable point**. Collapsed/unmounted content has no invented geometry. Read again after navigation, scrolling, a menu change, resize or zoom; logical CSS px are not device pixels or global screen coordinates.

Desktop defaults to the focused, visible **owned** plugin window when one exists. Use `{"renderer":"current"}` for the primary kernel's own surface. Focus or ownership changing mid-read returns `unavailable`, not a primary-window substitute. A dedicated plugin provides geometry through a **read-only** observer, without a second kernel. Its tree never authorizes a device/file/data mutation or a coordinate click. Android returns WebView CSS and measured shell-control window DPs in **separate frames** (`native`); a native sheet obscures the WebView. Only the currently mounted sheet's registered actions are reported. The tree does not contain field values, selected option contents, arbitrary page text, URLs or file paths from title attributes.

An opted-in direct Unit presentation control includes an `invoke` descriptor in the dedicated window's tree. Use its `id`, `activityId`, `windowId`, `controlRef` and one declared `itemId` as inputs to `dkds_ui_action_invoke`. Do not pass CSS coordinates. The dedicated renderer measures its live target, shows the edge light and pointer trail, and calls the same registered handler as the human control. Success names the actual window and reports the handler's readback. Omit window fields to keep the original main-renderer command. Unregistered buttons, including device controls, are not directly invocable through this route.

The action is prepared without changing the app, then committed once. The same owner, project tab, document, focused renderer and live control must still match; a different window, closed window or replaced control does not fall back to the main window. On `WINDOW_ACTION_OUTCOME_UNKNOWN`, refresh the tree and read the application state before trying again. Plugin authors opt in with `direct:true`, an `activity`, and `windowAutomation:{effect:'presentation',items:[{id,label}]}` on an appropriate Unit Action. Use explicit, idempotent presentation choices. Measurement, persisted scientific data and file access stay with canonical domain commands.

Keep using the existing registered action, surface, activity or workflow tool IDs. For a visible semantic target Studio draws its indicator, pointer trail and screen-edge marquee; it never moves the system pointer. A read, a computation or a target without verifiable screen geometry shows a labeled background phase, not a simulated click. A foreground dedicated window labels actions owned by the primary as such. If the registered workflow supplies a target and the same project and plugin have exactly one matching visible control, it draws a **non-clicking** trail there, labeled ‘主窗口执行 · 对应控件’. The dedicated renderer remeasures the control itself; it receives no coordinates, arguments or edit values and does not run a handler. For a multi-step edit only the initial durable object can be highlighted this way; transient editor targets remain with their owner. Unmatched background work has no pointer. The terminal phase is per call (done, failed, pending or cancelled), not evidence of an instrument result. Emergency stop does not wait for motion. Reduced-motion keeps the static marker, edge and status. `dkds:ai-operation` and the last 64 in-memory `DKDSAiPresence.recent()` entries omit tool arguments and result bodies; this is not a persistent transcript.

Verification: `node tests/test-ai-visible-controls.js` checks registration and the shared mobile projection. With Playwright, a local Chromium in `CHROME`, and generated renderer assets, `node tools/quality/ai-visible-controls.cjs` exercises Agent and MCP, and `node tools/quality/ai-window-observer.cjs` exercises the primary plus a real dedicated plugin UI (optional trusted `PLUGIN_PATH`). The browser harness substitutes only the model/network or IPC transport; it does not verify a signed installation or physical hardware.

## 2. Capability domains

Common kernel domains include:

- `kernel`: discovery and generic kernel execution.
- `core`: live Core/plugin Capability Registry discovery and invocation.
- `project`: current project, project switching, create/open/save.
- `history`: undo/redo state and execution.
- `data`: Canonical Artifact catalog/read/preview/statistics/lineage/mutation, cleaning, formulas, and registered DataFlow providers.
- `transform`: canonical scientific transforms for curves and scalar fields.
- `workflow`: typed scientific workflow providers and recipe execution.
- `plot`: inspect currently rendered D3 figures and render new Core-owned plots.
- `selection`: typed data/selection contracts.
- `ui`: activities, actions and surfaces.
- `plugin`: plugin state plus `.dkplugin` validation/install/enable/uninstall and authoring contract.
- `sdk`: complete packaged SDK authoring corpus search/read APIs.
- `filesystem`: native/SAF Provider read and native result saving.
- `smb`: discovery, shares, directory listing and file reads.
- `runtime` / `diagnostics`: runtime, automation, plugin, UI and performance diagnostics.

`core.capabilities.invoke` is intentionally the deepest stable generic bridge. A provider that registers a new Core Capability automatically becomes available to AI/MCP.

## 3. Full access vs read-only

The built-in Agent supports:

- **Full kernel**: all registered operations, including project/data/plugin mutations.
- **Read-only**: only tools whose kernel descriptor explicitly declares `readOnly: true`.

MCP is an administrator-style interface: possession of the configured MCP token grants the exposed full kernel. Mutation still passes through normal Core Artifact, History, Plugin Kernel and Capability contracts rather than directly editing private renderer state.

## Validated domain commands

Studio UI, scripts, the built-in AI agent and MCP share the Plugin Kernel domain-command registry. Use `commands.list` / `commands.get` to discover explicitly exposed actions, `commands.run` to execute them, `commands.history` to inspect bounded execution provenance, and `commands.replay` for opt-in replayable commands. Replay checks recorded input Artifact revisions by default. UI-only legacy commands are intentionally not exposed through this discovery surface.


## 4. Autonomous plugin authoring

Complex plugin generation follows this loop:

1. Call `plugin.authoring.contract` for current package/API/runtime information.
2. Search the packaged reference with `sdk.authoring.search`.
3. Read exact contracts/types/templates with `sdk.authoring.read`.
4. Inspect live `core.capabilities.list` and `data.flows.list` because installed plugins may extend the runtime beyond the static SDK.
5. Build the in-memory model. The contract returns a complete, working `minimalPackage`: `{schema: 1, manifest, files}`. Its entry registers a harmless `ping` capability. The manifest inside the entry must match the outer manifest. `packageFormat.required` lists **manifest** fields; `requiredPackage` lists the three **model** fields.
6. **To test a generated model in Studio:** pass `{package: minimalPackage}` to `plugin.package.validate`. This checks the model; it does not install or run it. For an authorized local install, pass that same object to `plugin.package.install`, follow the returned restart status and check `plugin.list` / `core.capabilities.list`.
7. **To deliver a plugin file:** use the [runnable ZIP quickstart](PLUGIN_PACKAGES.md#five-minute-zip-example). Save the source manifest as `plugin.json` and its files as source files, then run the official SDK packager. Do **not** rename the JSON model to `.dkplugin`: the Plugin Manager and update readers take ZIP bytes. A ZIP's own `plugin.json` and `integrity.json` are written by the packager, not by the caller.

Use `sdk.authoring.describe` for bundled versions. Use `sdk.authoring.read` on `docs/PLUGIN_PACKAGES.md` for the exact commands, `sdk/templates/algorithm-provider/plugin.js` for an executable source example, or `sdk/plugin-manifest.schema.json` for the manifest fields. The reference also contains TypeScript definitions, UI/workspace/data-model guides and the other official templates.

## 5. MCP resources

The Streamable HTTP MCP server publishes dynamic tools plus stable resources including:

- `dkds://kernel`
- `dkds://project`
- `dkds://artifacts`
- `dkds://artifact/{id}`
- `dkds://capabilities`
- `dkds://plugins`
- `dkds://plots`
- `dkds://sdk`
- `dkds://sdk/files`
- `dkds://sdk/file/{path}`

The transport does not duplicate Studio semantics. Requests are forwarded into the renderer Kernel Registry.

## 6. Data and plotting rules

Agent/MCP code should operate on Canonical Artifacts and typed registries, not legacy plugin-local arrays.

- Inspect catalog/preview/statistics before requesting entire large artifacts.
- Mutations go through Artifact + History so undo/redo and lineage remain valid.
- Scientific transforms and workflows use registered providers.
- Current figures are inspected through `plot.inspect`; new figures are rendered by the Core D3 renderer through `plot.render`.
- Generated reports, CSV/JSON, source, and binary outputs use native filesystem save tools.

### Statistics without exporting the source rows

Call `data.artifacts.stats` (`dkds_data_artifacts_stats` in MCP) with
`{"id":"orders:clean"}`. Use the reply's `input.artifactId` as `id` and
pass back **both** `input.artifactRevision` and `input.fingerprint` on a
follow-up. A missing or changed input then fails instead of silently
reporting on a different table. A revision belongs to one Store; another
project can reuse it. The canonical fingerprint ignores timestamps and is
a change detector, not a cryptographic proof or a project identifier.

The result covers all stored observations, not just the preview. Tables
use positional reads of at most 65,536 cells at a time. Computing the exact
median still sorts one column's finite values in memory. A curve reports
X and Y separately, and a matrix reports its Z cells. No raw rows are
returned. Units and column IDs accompany the numbers.

- `count` = `finite` + `missing` + `nonNumeric` + `nonFinite`. Null, numeric
  NaN and blank cells are missing, not zero. Text such as `NaN`, `01`,
  status flags and booleans is not a measurement.
- `numericText` is the subset of `finite` parsed from decimal text (including
  scientific notation). Parsing uses JS numbers, excluding unsafe integers
  and nonzero text that underflows to zero. Overflow counts as non-finite.
  Source values are not rewritten.
- Min, max, mean, median and sample standard deviation use only finite
  cells. With no such cells the metrics are null. A singleton has standard
  deviation zero; an unrepresentable standard deviation is null.

In Data Center → 列统计摘要, leave the selection empty for numeric
columns, or explicitly select a text column to analyze decimal readings.
For compatibility, workflow rows use `count` for **finite** observations
and `total` for all rows. A wholly missing numeric column stays visible.
The result retains its source fingerprint. Only an input matching the main
Store gets a revision. An independent window has its own snapshot numbering:
it reports the original ID and fingerprint, not a guessed owner revision.
For such a report, check the fingerprint in the originating project before
reusing it; a later edit makes the old report historical, not live.
Plugins can feature-detect `ctx.data.model.statistics`
and use `summaryRows(table, keys)` or `fromStore(ctx.data.artifacts, {id})`.

### Native plot from one table

Call `plot.render` (`dkds_plot_render` in MCP) after previewing the table.
Send the Artifact ID, not a copied array of points. For example, with a
catalog row for `orders:clean` at revision 2:

```json
{
  "title": "Unit price by store",
  "remember": true,
  "artifactIds": ["orders:clean"],
  "artifactRevision": 2,
  "x": "day",
  "ys": ["price"],
  "groupBy": "store",
  "groupStyles": [
    {"group": "02", "y": "price", "color": "#106493", "width": 3},
    {"group": "01", "y": "price", "color": "#b04e22", "dash": "dash"}
  ],
  "layout": {"xaxis": {"title": "Day", "range": [0, 8]}, "yaxis": {"range": [0, 32]}}
}
```

- Grouping requires exactly one nonempty table, distinct X, Y and grouping
  columns and no explicit `traces`. Use a unique key, name or ID; for
  duplicate names use distinct IDs. Pass the catalog revision to reject a
  stale selection. Omit both `groupBy` and `groupStyles` to plot pinned X/Y
  columns without grouping. Existing unpinned defaults and explicit traces
  are unchanged.
- The order is first group occurrence, then table column order (duplicate
  Y references collapse). Each series keeps input row order, including
  missing-value gaps. String codes like `"01"`, numeric `1`, booleans,
  empty strings, and missing groups (`null`) are distinct. Use that same
  typed value plus a selected Y in each style; do not use a trace index.
  Specify at least one of six-digit hex color, width 0.5–8 or dash
  (`solid`, `dot`, `dash`, `dashdot`, `longdash`, `longdashdot`).
- A grouped plot accepts finite numeric or decimal-text axes and blanks.
  Linear and positive log axes use the existing D3 layout convention
  (log ranges are base-10 exponents). Titles default to column names and
  units. Overriding labels does not convert units. Styles, ranges and
  axis titles can be changed by reissuing the selection. A maximum of
  64 series and 65,536 row × Y pairs is enforced before drawing. Filter
  or split larger selections explicitly; no silent truncation.
- `plot.inspect` exposes per-series `rowIds`, stable `seriesId` and
  `meta` with input ID/revision/fingerprint, X/Y/group column identities,
  typed group value, row count and valid-pair count. Inspection is a
  preview (first 240 array entries); use the source Artifact for full
  data. A bad selection does not replace the current figure.
- By default plots are temporary. With `remember:true` and a pinned table,
  a successful render also creates one undoable `plot.table-recipe`
  annotation. It records field identities, source ID/revision/fingerprint,
  chart title, group styles and axis titles/types/ranges, not the underlying
  arrays. Save the project to keep the recipe. Chart settings are not an image
  and are not automatically exported.
- After reopening a project use `data.artifacts.list` with
  `{"kind":"annotation"}`. Pass the recipe's current `id` and
  `artifactRevision` to `plot.reopen` to redraw the original data. If that
  data changed, or to redraw a new result, also provide the selected table's
  `targetId` and `targetRevision`. Column identity, units, data types and
  groups must resolve. To revise the styling, issue a fresh `plot.render`:
  each remembered variant keeps the previous recipe intact.

### Table derivation and source identity

Read the input ID and `artifactRevision` from `data.artifacts.list`. Pass both
as `id` and `artifactRevision` to `data.clean.table` or `data.formula.derive`
when acting on a previous preview. The revision is optional for existing
callers. A stale revision fails without writing history. Revisions belong to
the current store; after reopening a project refresh the catalog.

Cleaning selects and renames columns before applying missing-value checks,
a filter, deduplication, sorting and ordered formula steps. Use post-rename
names for those steps. Unresolved cleaning columns and filter evaluation
errors fail the request instead of silently dropping rows. A supplied
`outputId` must be unused or an earlier clean result of that same input.
One history entry publishes the whole result, not intermediate formula tables.

`dropNonFinite: true` checks only the selected, declared numeric columns
(`number`, `float64`, `float32` and the supported integer dtypes), after
renaming. If none are numeric, this step drops nothing. Use a column list,
such as `dropNonFinite: ["current"]`, to check individual columns by key,
name or ID, even when they are text. Every checked cell must be a finite
number or unambiguous decimal/scientific text, e.g. `0`, `-0`, `+1.2e-3`
or `-2.5E+2`. Surrounding whitespace is allowed around a valid token, but
empty or whitespace-only cells, booleans, hex, padded identifiers like
`"01"`, unsafe integer text, overflow and nonzero text that underflows to
zero do not qualify. The cleaning step neither changes cell types/spellings
nor guesses locale. If needed, choose the import locale before cleaning.
`false` or an empty list skips this step.

Derived tables retain source row identities and declared units, not the
imported-source flag. `lineage.metadata.input` and the new provenance steps'
`environment.input` identify the source by `artifactId`, `artifactRevision`
and the store's non-cryptographic `fingerprint`. Formula units must be
provided by the caller; they are not inferred. Pass `summaryOnly:true` to
return a result ID, input reference, revision, fingerprint and row count
instead of echoing all computed cells through the model. Preview coverage
is explicit; a preview is not an export. AI tool calculations are local,
not evidence of the provider executing code.

### Reuse, edit and export

With a current numeric `qty` and `sales` table, for example, ask the AI
panel: “Drop incomplete orders and zero quantities. Make a new price table,
draw day vs. unit price by store, remember the chart and export all rows.”
The corresponding `data.clean.table` call might be:

```json
{
  "id":"orders:raw", "artifactRevision":1, "summaryOnly":true,
  "name":"Unit prices", "dropNonFinite":["qty","sales"],
  "filterFormula":"[qty]>0", "sortBy":[{"column":"day"}],
  "deriveColumns":[{"name":"price","formula":"[sales]/[qty]","unit":"SGD/item"}]
}
```

- Use the new table's ID and revision, **not** the original table's, for
  `data.derived.edit`. For example,
  `"changes":[{"row":1,"column":"price","value":15.25}]` edits the second
  row by column key or ID. Use `null` for a numeric blank. A batch is one
  history step or none. Cell edits do not recalculate dependent formulas.
- `data.clean.replay` takes the saved result's `id` and `artifactRevision`
  and the intended input's `sourceId` and `sourceRevision`. It reapplies
  cleaning and formulas to matching column keys, types and units. It creates
  a fresh table, never repeats later cell edits, exports or file writes.
  Redraw it with `plot.reopen` as above.
- `data.artifacts.export-csv` takes the table's `id`, `artifactRevision`
  and optionally `fingerprint` and `defaultName`. Confirm **导出 CSV** in
  Studio. It serializes the entire table locally with units in headers and
  the stored numbers, not formatted ticks. A browser acknowledges a download;
  a cancelled save is not a completed export. Save the project separately
  to retain data types, provenance and chart recipes.

The offline unit cases live in `tests/test-kernel-clean-lineage.js` and
`tests/test-kernel-plot-columns.js`. After `npm run check`, optional
`node tests/helpers/ai-table-roundtrip.cjs` uses Playwright with Chromium
(`CHROME` may point to a local executable). It loads a synthetic CSV using
the table-csv DataFlow importer, exercises the AI panel with a mock provider,
compares the actual CSV download, reloads the project and redraws the stored
chart. No network, live provider, instrument or desktop installation is needed.

## 7. Host boundary

Plugins and Agent-generated plugins must not access Electron IPC, React Native modules, or raw host bridges directly. OS-specific operations remain Core/Host services so the same plugin and Kernel semantics work on desktop and Android.
