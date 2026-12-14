# Workflow result ownership

This rule applies to the main application's Kernel `workflow.run`, including
calls through AI and MCP. It does not grant any new permissions.

- The application binds each invocation to the current tab instance,
  project identity, active mount and Artifact Store **before** any optional
  UI delay. Switching away and back, reopening data in the same tab, or
  replacing the last tab while reusing its display ID expires that run.
- Inputs still refer to the snapshots consumed by each node. Editing an
  unrelated Artifact while an analysis runs does not cancel the result.
  An output ID modified or deleted after the run started is a conflict.
  For concurrent runs writing one ID, the first successful commit wins;
  a later explicit run may replace it and is separately undoable.
- The owner validates every output before writing. One workflow publication
  is one synchronous Store batch and one project history entry. The tab and
  output checks are repeated at the write boundary. Store notifications
  follow that commit. A switch by a post-commit observer does not undo an
  already committed batch or transfer its history to another tab.
- `workflow:completed` follows successful publication. A rejected publication
  reports `stage: "publication"` and a failed or cancelled terminal event.
  A rejected node may cancel earlier. A node completion is not a publication.
  The Kernel rejects cancellations with `name: "AbortError"`; a local MCP
  error response includes `structuredContent: {state: "cancelled", code}`.

| Code | Meaning | Next step |
| --- | --- | --- |
| `WORKFLOW_PROJECT_CHANGED` | The original project scope is no longer active. | Select the intended project and verify the inputs before starting a new run. |
| `WORKFLOW_OUTPUT_CHANGED` | Another operation changed a target ID. | Review the newer result; choose another target or intentionally rerun. |
| `WORKFLOW_ABORTED` | The caller's cancellation signal was observed. | Inspect the run before deciding whether to retry. |

These are publication guards, not a rollback of provider side effects.
The application does not switch back, retry, or resume a device operation.
An ignored cancellation cannot forcibly stop an external service. A plugin
that calls `ctx.workflow.run` and writes its own results outside the Kernel
still owns those separate writes. A standalone embedding without project
services must keep a stable Store for a call; it has no project history
transaction supplied by this application.
