# Host AI provider preflight

The host exposes the read-only Kernel tool `ai.provider.capabilities` in the `ai` domain. Its MCP name is `dkds_ai_provider_capabilities`. Discover it through `kernel.tools.list` or MCP `tools/list`; it adds no plugin API or settings fields.

Call `ai.provider.capabilities` with no arguments to list public preset IDs,
adapter names and known feature names. To check a set, pass one explicit
preset ID and up to 32 feature names. For example:

```js
await DKDSKernel.call('ai.provider.capabilities', {
  presetId: 'custom', requires: ['text', 'codeExecution']
});
// status: 'unsupported', unsupported: ['codeExecution']
```

This is a read-only query of the local adapter, not an endpoint test. It
does not choose the current user’s preset, read settings, check credentials
or inspect a project. It performs no network or file operation. The Agent
and MCP use the same registry and `DKDSConnectivity.agent.capabilities`.

- `catalog`: discovery only. `preset-required`, `unknown-preset`,
  `invalid-request` and `unavailable` are not usable preflight results.
- `unsupported`: at least one request is absent in the adapter; check
  `unsupported` for the names. Do not dispatch such a job or substitute an
  unverified text estimate for computation.
- `unverified`: the local adapter has the requested wiring; this says
  **nothing** about the chosen endpoint, model, authorization or quota.
  There is no ready/authorized response from this query.

The two current adapters implement text and tool calling. Both send string
history and consume complete JSON responses. JSON tool arguments are not
structured model outputs; replaying local history is not cloud resumption.
Image/PDF input, file upload/download, cloud code execution, structured
output, streaming and remote session/task resumption are unsupported.
`maxUploadBytes: null` is not applicable; `cost` and `usage` are unknown,
not free or unlimited. Local Artifact and filesystem tools remain distinct.
