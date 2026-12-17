# AI provider adapters: what is wired and what is verified

## Using the chat

Open **AI** from the status bar. In settings save a provider, endpoint, model
and API key. Selecting a file or a control does not submit it. Review the
recipient and selected content, then send the question. With no attachment,
document context or cloud options selected, the regular Agent uses the
existing project/tool loop. Document and advanced sends are **scoped turns**:
only the selected attachment, the displayed question/context and the adapter
instruction are sent. They do not silently add a project snapshot, previous
conversation, local path, user filename or unrestricted local tools.

**云端选项** (official OpenAI preset, stock endpoint):

- **云端计算** requests the provider's Code Interpreter. No local Python or
  arbitrary local process is run. For complete CSV calculations, choose this
  option: the original bytes are attached to the execution container. For
  ordinary CSV file input the service can expose only a preview of the first
  1,000 rows plus a summary. A preview is not evidence of a full-table run.
- **结构化表格** requests strict JSON Schema with `summary`, `columns` and
  rectangular `rows`. Unit-bearing column labels and nulls are preserved.
  A refusal or malformed response is not a successful table. Review the
  selected result before saving it as derived data.
- **流式显示** shows provisional text events only. An interrupted stream or a
  final failed/incomplete status is not a completed result.
- **后台任务（服务端保存）** submits a stored response. Query or cancel its
  actual response ID in the task list. After retrieval, **接着上次云端结果**
  explicitly sends a follow-up using that ID. A replayed local chat is not
  cloud resumption. Background and streaming are mutually exclusive in this
  client. Local cancellation stops waiting and aborts in-flight transport;
  it cannot recall bytes already sent or guarantee that a provider stopped.
  Use remote cancellation for a known running background job. A lost create
  response is not automatically replayed.
- **输出上限** sets a response token budget, not a price guarantee. Usage
  is drawn from provider receipts. Unknown token counts, balance, rate
  limits and charges are not replaced by zeros. Multiple tool rounds are
  aggregated only when the relevant counts are present for every round.
- In the result view, inspect the returned execution code and logs. Only
  a completed typed `code_interpreter_call` with a call ID, container ID
  and code is marked as execution evidence. This does not prove that the
  calculation, input coverage or conclusion is correct. Model prose is
  never accepted as an execution receipt.
- A returned `container_file_citation` enables **获取文件**. After retrieval
  choose **保存到本机** (opens the native save dialog) or, for a supported
  text/table result, **保存为派生表**. For PNG, JPEG or WebP choose
  **保存为派生图片** to verify the signature, decode the dimensions and save
  the original bytes and SHA-256 as a derived image Artifact with provenance.
  The four channels describe the decoded RGBA view, not the file encoding.
  A model-authored URL is not a file
  citation. Download generated files promptly: containers can expire after
  20 minutes of inactivity. Reopening an expired container is not supported.

The visible transfer trace shows provider, model, progress, returned IDs,
usage and failures. It is bounded to 24 entries in the mounted controls and
is cleared on reset. No keys, file bytes or prompt bodies are written to
this trace. Local task references are distinct from remote storage. Provider
billing, retention, availability and model limits still apply.

## Capability matrix and limits

| Preset | Chat / tool loop | Isolated attachments | Independent Files + Responses operations |
|---|---|---|---|
| OpenAI | Yes | PDF, PNG, JPEG, WebP; CSV/TXT through Files | Official endpoint only: upload, structured output, hosted compute, streaming, background retrieval/cancel, explicit follow-up and cited downloads |
| Anthropic | Yes | Inline PDF, PNG, JPEG, WebP via Messages | Not implemented |
| DeepSeek, Kimi, GLM, Qwen, custom | OpenAI-compatible chat | Text only | Not implemented |

Desktop Electron and the Android native host expose the same provider
operations. An ordinary browser lacks the native transport. This matrix
describes local wiring, **not** entitlement, device acceptance or proof
that a configured endpoint/model supports a particular option.

- Official OpenAI: one selected file, at most **49,999,999 bytes**, below
  the documented 50 MB input limit. For PDF or image above 8 MiB, for a
  selected CSV/TXT, or for a computation with a file, DKDS uses the Files
  endpoint with 384 KiB chunks across the local bridge and one multipart
  request to the service. 8 MiB is now an inline routing threshold, **not**
  the upload ceiling. The local staging buffer is cleared on use, cancel or
  timeout. Uploads request `purpose=user_data` and expiry after 3,600 seconds.
  Scoped Responses requests use `store:false` unless background is selected.
  Additional limits: 16 MiB per downloaded file, 8 MiB JSON result, 32 MiB
  stream budget and a 120 s host request timeout.
- Anthropic: DKDS allows **24,000,000 bytes** per inline PDF (local encoding
  budget) and **7,500,000 bytes** per raw image (up to 10 MB base64). The
  service request budget includes the encoded data and surrounding JSON.
- Changing the OpenAI endpoint never redirects data to the official Files
  API. Nonstandard endpoints are limited to inline and ordinary chat paths.
  Provider/model/page, context, memory and account limits may be tighter.

## Developer contract

`ai.provider.capabilities` (MCP `dkds_ai_provider_capabilities`) is a
read-only, offline query. It does not read settings, credentials, the
project or the network. No arguments list the catalog. Supply `presetId`
and up to 32 names in `requires` for an explicit preflight:

```js
await DKDSKernel.call('ai.provider.capabilities', {
  presetId: 'custom', requires: ['text', 'codeExecution']
});
// status: 'unsupported', unsupported: ['codeExecution']
```

`unverified` means wired locally, not authorized. `unsupported` lists absent
operations. `unknown-preset`, `preset-required`, `invalid-request` and
`unavailable` are not usable preflight results. Missing costs and quotas
are `null`.

The Core service `DKDSConnectivity.agent` exposes `prepareAttachment(file)`,
`preparePdf(file)` and `prepareDocument()`. A one-shot handle is scoped to
the active project, recipient and model. `send(prompt, options)` returns
text; `options.onEvent` and `options.onResult` deliver typed progress and
receipts. The optional `options.validate` callback rechecks selected input revisions immediately before upload and dispatch. The result includes `status`, `provider`, `model`, `actualModel`,
`responseId`, `usage`, `compute`, `files`, `structured` and `resume`. For an
explicit independent upload, call `prepareAttachment(file).upload()` and
pass the returned in-memory receipt as `uploaded` to a fresh document send.
A fresh document handle can `retrieve(resume)`, `cancelRemote(resume)` or
`download(citation)`. Copied or fabricated upload and file references are
not accepted. Full credentials and file data are not task references.

Offline coverage: `node tests/test-agent-provider-operations.js`,
`node tests/test-provider-capabilities.js` and
`node tests/test-agent-pdf-chat.js`. These use synthetic input and a mock
provider; they do not certify a live model, a subscription, billing, a
Windows installation, an Android device or a hardware test.

As of 2026-12-17, the original GPT-5 / GPT-5 mini and Claude Sonnet
4.5 presets are retired on their respective official services. New settings
use [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini)
and Claude Sonnet 4.6. Already saved models are not silently replaced.
If an existing official configuration receives a 404, select an available
model in settings. See the [OpenAI retirement notices](https://developers.openai.com/api/docs/deprecations)
and [Anthropic model lifecycle](https://platform.claude.com/docs/en/about-claude/model-deprecations).

## Protocol references

- OpenAI [file inputs](https://developers.openai.com/api/docs/guides/file-inputs),
  [Files upload and expiry](https://developers.openai.com/api/reference/resources/files/methods/create),
  [images](https://developers.openai.com/api/docs/guides/images-vision).
- OpenAI [Responses](https://developers.openai.com/api/reference/resources/responses/methods/create),
  [Code Interpreter](https://developers.openai.com/api/docs/guides/tools-code-interpreter),
  [container file content](https://developers.openai.com/api/reference/resources/containers/subresources/files/subresources/content/methods/retrieve).
- OpenAI [structured output](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses),
  [streaming](https://developers.openai.com/api/docs/guides/streaming-responses),
  [background](https://developers.openai.com/api/docs/guides/background),
  [conversation state](https://developers.openai.com/api/docs/guides/conversation-state).
- Anthropic [PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support),
  [vision](https://platform.claude.com/docs/en/build-with-claude/vision).
