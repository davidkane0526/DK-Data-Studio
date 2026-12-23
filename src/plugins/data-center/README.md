# Data Center

`builtin.data-center` is the generic customization workspace for the plugin branch.

It demonstrates and exposes the five platform layers introduced in 3.18:

1. standard `DKDSData` artifacts and provenance;
2. Processor / Analyzer / Chart provider interfaces;
3. `DKDSWorkflow` recipe execution;
4. schema-driven parameter panels through `DKDSParameters`;
5. safe formula-derived DataTable columns through `DKDSFormula`.

The plugin is intentionally domain-neutral. Resonance, TER and pulse analysis remain separate plugins/workflows.


## Unit migration runtime seams

During the Unit migration, `domain-runtime.js` owns the bounded serializable live snapshot/action surface, `chart-runtime.js` owns Chart Provider lifecycle, and `live-domain-bridge.js` binds those generic seams to the existing production Data Center state and callbacks. This keeps `feature-runtime.js` focused on production page orchestration and below the repository module-size ceiling.


## Production Unit presentation

As of v3.71.30, `unit-presentation.js` is the sole production presentation/composition owner. It builds the accepted Data Center page, titleless data-control PRIME, bounded preview table, Formula/Workflow/Provenance tools, and scientific-secondary chart PRIME through the public Unit Templates contract. `shared-views.js` is only a thin behavior-to-presentation adapter; the former Mobile-specific presentation module has been removed. Domain, selection, workflow and Chart Provider ownership remain in the existing production runtimes.

## Explicit CSV table import for the Kernel

`data.flows.list({ kind: "importer" })` exposes `table-csv` from the main Data Center.
This opt-in reader does **not** join Import Workbench detection or change any science importer.
Use complete, authorized text from a local read, not a path or a preview. This flow does
not open a file, send anything to an AI provider, or change the project.

```js
const { artifacts: [table] } = await call("data.flows.run", {
  kind: "importer", id: "table-csv",
  payload: {
    name: "orders.csv",
    text: "store,orders,sales [SGD],status\n01,2,24,OK\n02,3,90,OK",
    columns: [
      { header: "orders", dtype: "number" },
      { header: "sales [SGD]", key: "sales", dtype: "number", unit: "SGD" }
    ]
  }
});
// After reviewing the detached result and obtaining authority to publish:
// await call("data.artifacts.upsert", { artifact: table });
```

Here `call` is the existing Kernel caller. Use the published table's current ID and
revision from `data.artifacts.list` for `data.clean.table`. Specify the intended numeric
columns when plotting; an identifier like `01` is text, not an axis measurement.

- First record: unique nonempty headers. Input: comma separated with standard CSV quoting,
  optional leading BOM, up to 1,048,576 UTF-16 code units, 256 columns and 65,536 data cells.
  Upstream transports may impose smaller limits. This is not a streaming reader.
- Undeclared columns retain their header, decoded strings (including spaces and empty
  cells) and an empty unit. No dtype, unit or scientific role is inferred. Match declarations
  to exact headers. A declared unit must agree with a trailing `[unit]` if present.
- Only explicit `dtype: "number"` permits decimal conversion. Blank numeric cells are
  missing (`null` in JSON, `NaN` in the Store). Invalid quoting, ragged rows, ambiguous
  aliases, padded integers, unsafe integers and non-round-tripping digits reject the
  import rather than silently changing a value. Keep exact decimal spellings as strings.
- `record:2` identifies the first data record, not a physical line number. Provenance
  carries the supplied column declarations, source display name and optional encoding,
  not a copy of the file. Save a project to retain this history. Reopening exported CSV
  requires reapplying declarations; a bare CSV does not encode types or lineage.
