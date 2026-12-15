# Studio Kernel / AI Agent / MCP Architecture

Version: DK Data Studio 3.61.51

## 1. One kernel, two clients

The built-in AI Agent and external MCP clients are peers over the same `DKDSKernel` registry. Neither path owns a second data model, plotting stack, plugin API, or project mutation mechanism.

- **Kernel** owns stable callable operations and JSON schemas.
- **Core Capability Runtime** is the deep extension escape hatch. New plugin/Core capabilities become callable through `core.capabilities.*` without adding an Agent-specific bridge.
- **DataFlow / Workflow / Scientific Transform registries** expose typed scientific providers directly.
- **Desktop / Android Host adapters** only provide operating-system capabilities such as files, SMB, secrets and network transport.

This keeps Agent/MCP access broad without binding automation to private renderer variables.

## 2. Capability domains

The 3.61.51 kernel exposes these domains:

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
5. Generate a complete JSON package object. The response's `minimalPackage` is a schema-1 extension example, not an install request. Its top-level fields are `schema`, `manifest` and `files`; `files[manifest.entry]` contains the entry source as text. Generate the inline manifest from the same object. `packageFormat.required` lists manifest fields, not top-level keys.
6. Call `plugin.package.validate` with `{package: minimalPackage}` (or your completed package). Validation neither authenticates the author nor grants approval to execute code.
7. Call `plugin.package.install` only if the source is trusted, validation succeeds and installation is authorized.
8. Check whether a restart is required. Verify activation through `plugin.list`, `core.capabilities.list`, activities/surfaces, or plugin diagnostics.

Use `sdk.authoring.describe` and `sdk.authoring.read` on `sdk/contract.json` for the bundled versions. Read `sdk/plugin-manifest.schema.json` and `docs/PLUGIN_PACKAGES.md` for the current envelope and manifest rules. The reference also contains TypeScript API definitions, UI/workspace/data-model guides and official plugin templates.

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

### Native grouped plot from one table

Call `plot.render` (`dkds_plot_render` in MCP) after previewing the table.
Send the Artifact ID, not a copied array of points. For example, with a
catalog row for `orders:clean` at revision 2:

```json
{
  "title": "Unit price by store",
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
  stale selection. `artifactRevision` and `groupStyles` are grouped-only.
  Existing ungrouped table defaults and explicit traces are unchanged.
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
  data. This view does not publish a new Artifact, modify history or
  persist the plot in the project. A bad selection does not replace the
  current figure.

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
provided by the caller; they are not inferred. See
`tests/test-kernel-clean-lineage.js` for the offline CSV → plot and save request
fixture. Its importer binding and plot/save hosts are test doubles, not
evidence of a shipping general-purpose import UI, actual file writes,
rendered graphs or cloud execution. The CSV contains column labels and
values; restore the project Artifact for units and provenance.

## 7. Host boundary

Plugins and Agent-generated plugins must not access Electron IPC, React Native modules, or raw host bridges directly. OS-specific operations remain Core/Host services so the same plugin and Kernel semantics work on desktop and Android.
