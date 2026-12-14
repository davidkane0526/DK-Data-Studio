# Workflow / Recipe Engine — v3.18

Global API:

```js
window.DKDSWorkflow
```

## Concepts

A workflow combines registered providers without modifying the application host.

```text
input Artifact
   ↓
Processor
   ↓
Processor
   ↓
Analyzer
   ↓
Result Artifact
```

Charts are registered separately but can also appear as chart nodes that produce chart specifications without requiring DOM side effects.

## Provider registries

Plugins should use typed APIs:

```js
ctx.workflow.processors.register(id, spec)
ctx.workflow.analyzers.register(id, spec)
ctx.charts.register(id, spec)
ctx.workflow.recipes.register(id, recipe)
```

Do not manually write to generic registries when a typed API exists.

## Processor

A Processor transforms data.

```js
ctx.workflow.processors.register('table.normalize', {
  name: 'Normalize',
  inputKinds: ['data.table'],
  outputKinds: ['data.table'],
  parameterSchema: {...},
  async run({ inputs, parameters, context, signal, execution }) {
    const table = inputs.input;
    return newTable;
  }
});
```

Processors should return new artifacts rather than silently editing source artifacts.

## Analyzer

An Analyzer extracts a result.

```js
ctx.workflow.analyzers.register('fit.linear', {
  inputKinds: ['data.table'],
  outputKinds: ['result.fit'],
  parameterSchema: {...},
  run({ inputs, parameters }) {
    return DKDSData.createFitResult(...);
  }
});
```

## Chart Provider

A Chart Provider controls workflow-specific visualization.

```js
ctx.charts.register('spectrum.fit', {
  inputKinds: ['data.table'],
  parameterSchema: {...},
  render({ container, artifact, parameters }) {
    ctx.ui.scientificPlot.react(container, traces, layout, config);
  }
});
```

Optional:

```js
buildSpec(...)
```

allows the chart to participate in a recipe without immediately rendering to a DOM element.

## Recipe format

```json
{
  "schema": 1,
  "id": "my.recipe",
  "name": "My Recipe",
  "version": "1.0.0",
  "inputs": [
    { "id": "main", "kind": "data.table" }
  ],
  "nodes": [
    {
      "id": "derive",
      "type": "processor",
      "provider": "formula.derived-column",
      "inputs": {
        "table": "input:main"
      },
      "parameters": {
        "name": "Resistance",
        "formula": "abs(Vd / Id)",
        "unit": "Ω"
      }
    },
    {
      "id": "summary",
      "type": "analyzer",
      "provider": "table.summary",
      "inputs": {
        "input": "node:derive"
      },
      "parameters": {}
    }
  ],
  "outputs": {
    "table": "node:derive",
    "summary": "node:summary"
  }
}
```

References:

```text
input:<input-id>
node:<node-id>
node:<node-id>:<object-key>
```

The engine topologically sorts nodes, detects cycles and resolves node references.

## Recipe-level parameters

A Recipe may have its own `parameterSchema`.

Node parameters can reference recipe parameters:

```json
{
  "formula": { "$param": "formula" }
}
```

or:

```text
"param:formula"
```

Execution:

```js
await DKDSWorkflow.run(recipe, {
  inputs: { main: table },
  parameters: { formula: 'Vd / Id' }
});
```

## Execution result

```text
id                 workflow execution id
recipeId
recipeVersion
parameters
startedAt
completedAt
outputs
nodeResults
```

Artifact outputs receive workflow provenance with execution and node ids.

For Kernel `workflow.run` calls, the Store lookup binds the actual input
object to its ID, Store-local revision and canonical fingerprint. Node
provenance keeps `inputs` as the original list of IDs. For a single
verified ID, `environment.input` holds
`{artifactId, artifactRevision, fingerprint}` as in table cleaning.
For several IDs, `environment.inputs` lists only verified references.
A missing reference means **unknown**, not revision zero. Direct SDK
objects, unpublished intermediate results, ambiguous IDs and changed
input copies cannot borrow a Store version by ID alone.

These fields describe the input consumed by this step, not the current
project state or the revision assigned after reopening. They are not
a data copy, a cryptographic proof or permission to replay a task.
Returning a previous run's result preserves that run's step; returning
a newly created provider step augments it without adding another one.

### Execution events and cancellation

Each invocation of `run` reports **one** Workflow outcome through the
existing plugin event bus: `workflow:completed`, `workflow:failed`, or
`workflow:cancelled`. Correlate by `executionId`, not recipe name. The
success event retains the result fields and adds `executionId` and `state`;
the returned result shape is unchanged. Recipe validation can fail before
`workflow:started`. A node that actually started also ends with a matching
`workflow:node-completed`, `workflow:node-failed` or
`workflow:node-cancelled`. An invalid input does not fabricate a node start.

Failure and cancellation events contain IDs, state, stage (validation,
input, provider or output), completed-node count (`index`), total and
timestamps, not exception text, parameter values or partial outputs.
The original error still rejects the caller's Promise. An `onProgress`
callback can receive a final `failed` or `cancelled` phase. A node phase
of `completed` does not mean that the whole workflow has completed.

An aborted signal or an `AbortError` from an existing Core Task cancels
the workflow. Providers receive the signal and remain responsible for
honouring it, including cancelling their own task handles. If a provider
ignores cancellation, the engine waits for it to settle and rejects a late
result before handing it to the next node or returning it to the host.
This is not proof that an external operation stopped, nor does it undo
side effects, retry a task, or resume after restart. A Core Task's final
progress listener can cancel before publication; a synchronous publish
callback that throws fails the task without first recording success.

## Sequential builder

For UI-driven workflows where every step consumes the previous step:

```js
const recipe = ctx.workflow.buildSequentialRecipe({
  id: 'user.workflow',
  name: 'User workflow',
  steps: [
    { type:'processor', provider:'formula.derived-column', parameters:{...} },
    { type:'analyzer', provider:'table.summary', parameters:{...} }
  ]
});
```

The Data Center UI uses this form. A future visual node editor can emit the full DAG recipe format without changing the engine.
