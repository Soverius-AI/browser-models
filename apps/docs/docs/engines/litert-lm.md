---
title: LiteRT-LM
---

# LiteRT-LM

LiteRT-LM is Google's on-device LLM runtime. Its web SDK loads compatible `.litertlm` packages and uses WebGPU to generate text locally in the browser. The [Web LLM Models](https://huggingface.co/collections/litert-community/web-llm-models) collection includes Gemma builds you can try. The early web SDK supports text input and output.

```bash
pnpm add @litert-lm/core
```

```ts
import { LiteRtLmEngine } from '@soverius-ai/browser-models/litert-lm';

new LiteRtLmEngine('hf://litert-community/gemma-4-E2B-it-litert-lm', {
  contextWindowSize: 16384,
  sampling: 'predictable',
});
new LiteRtLmEngine('https://example.com/models/gemma-4-E2B-it-gpu.litertlm');
```

| Option              | Values                                                                                                | Default                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| model               | `hf://<org>/<repo>[@<revision>][/<file>]` (LiteRT-LM picks the web file) or a `.litertlm` URL         | –                                            |
| `contextWindowSize` | `maxNumTokens`: memory for the whole window is reserved on load                                       | the model's build value                      |
| `maxOutputTokens`   | longest reply, thinking included                                                                      | until the model stops or the context is full |
| `sampling`          | `samplerParams.temperature`; `most-predictable` is the greedy sampler                                 | the model's own                              |
| `accessToken`       | the user's Hugging Face token, for gated models                                                       | –                                            |
| `worker`            | `false` (main thread) or a function that creates your own worker                                      | the package's worker                         |
| `wasmPath`          | folder of the LiteRT-LM wasm, once per worker; in a worker start it with `/`                          | jsDelivr                                     |
| `engineSettings`    | LiteRT-LM `EngineSettings` for `Engine.create()`: `backend`, `activationDataType`, …                  | `benchmarkEnabled: true`, for token counts   |
| `native`            | LiteRT-LM `SessionConfig`, every reply: `samplerParams` (`k`, `p`, `seed`), …; the settings above win | –                                            |

| Behaviour    |                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| storage      | LiteRT-LM keeps no files: this engine downloads the model once into OPFS (`soverius-litert-lm`)                                                              |
| download     | the file `hf://` resolves to, pinned to its commit; a file whose size differs from the Hub is not kept; a new revision needs `delete()`                      |
| conversation | a new LiteRT-LM conversation per call: the history is its preface, the last message is sent                                                                  |
| token counts | `promptTokens`, `outputTokens` (benchmark info), `totalTokens` (`getTokenCount()`)                                                                           |
| finish       | `length` when the context is full or the reply reached `maxOutputTokens`                                                                                     |
| thinking     | Gemma's thinking channel is left out of the text; it counts toward `outputTokens`                                                                            |
| tools        | native (`supportsTools`): declared in `preface.tools`, in the format of the model's chat template; calls and results in the history go in as the model's own |
| tool calls   | arrive whole, not while the model writes; a call LiteRT-LM cannot read goes to the [repair](../tools/repair.md#repair) as the model wrote it                 |
| runs on      | a Web Worker; needs WebGPU, unless `engineSettings.backend` is `Backend.CPU`                                                                                 |

## Your own worker

```ts
import { LiteRtLmEngine } from '@soverius-ai/browser-models/litert-lm';

new LiteRtLmEngine('hf://litert-community/gemma-4-E2B-it-litert-lm', {
  worker: () =>
    new Worker(new URL('./litert-lm.worker.ts', import.meta.url), {
      type: 'module',
    }),
});
```

```ts title="litert-lm.worker.ts"
import { startLiteRtLmWorker } from '@soverius-ai/browser-models/litert-lm/worker';

startLiteRtLmWorker();
```

The bundler notes of [WebLLM](./web-llm.md#your-own-worker) apply here too.

## Wasm

The 121 MB of LiteRT-LM wasm in `node_modules` is loaded by URL, so no bundler copies it. To serve it yourself, copy `node_modules/@litert-lm/core/wasm` and set `wasmPath`.

API: [litert-lm](../api/browser-models/litert-lm.md)
