---
title: transformers.js
---

# transformers.js

ONNX models from the Hugging Face Hub, on WebGPU or WASM.

```bash
pnpm add @huggingface/transformers
```

```ts
import { TransformersJsEngine } from '@soverius-ai/browser-models/transformers';

new TransformersJsEngine('onnx-community/Qwen3-0.6B-ONNX', {
  maxOutputTokens: 1024,
  sampling: 'balanced',
  storage: 'opfs',
});
new TransformersJsEngine('onnx-community/gemma-4-E4B-it-ONNX', {
  task: 'image-text-to-text', // multimodal models; they get text only
});
// A fine-tune: the files it was tested with, and no reasoning before the answer.
new TransformersJsEngine('soverius-ai/gemma-4-E2B-it-A2UI-Express-ONNX', {
  revision: 'a50ff5d2695da98bcd5ea44a40854602b97f22c7',
  templateVariables: { enable_thinking: false },
});
```

| Option              | Values                                                            | Default                                   |
| ------------------- | ----------------------------------------------------------------- | ----------------------------------------- |
| `task`              | `'text-generation'`, `'image-text-to-text'` (`AutoProcessor`)     | `'text-generation'`                       |
| `revision`          | a commit, branch or tag of the model repository                   | `main`                                    |
| `templateVariables` | variables of the chat template, e.g. `{ enable_thinking: false }` | none; no thinking on `image-text-to-text` |
| `worker`            | `true` for a dedicated Web Worker                                 | `false`                                   |
| `device`            | `'webgpu'`, `'wasm'`                                              | `'webgpu'`                                |
| `dtype`             | `'q4f16'`, `'q4'`, `'q8'`, `'fp16'`, `'fp32'`                     | `'q4f16'` (WebGPU), `'q4'` (WASM)         |
| `maxOutputTokens`   | longest reply                                                     | `1024`                                    |
| `sampling`          | see [Settings](./settings.md)                                     | always the likeliest word                 |
| `contextWindowSize` | the [compaction](../agent/compaction.md) budget                   | none: never compacted                     |
| `storage`           | `'cache-api'`, `'opfs'` (global for all transformers.js models)   | `'cache-api'`                             |
| `native`            | transformers.js generation settings; the settings above win       | –                                         |

| Behaviour    |                                                                       |
| ------------ | --------------------------------------------------------------------- |
| context size | the model's own maximum; nothing stops a long conversation but memory |
| token counts | its tokenizer: prompt and reply                                       |
| finish       | `length` when `maxOutputTokens` is reached                            |

With `templateVariables`, a `text-generation` model gets the whole prompt: the engine applies the chat template itself, where the transformers.js pipeline would cut a prompt at the tokenizer's limit. A repository that holds only the text part of a multimodal model, such as the Gemma 4 fine-tunes above, loads with `text-generation`.

Model loading and generation run on the main thread by default, where the page does not respond while a model loads. Set `worker: true` to run them in a dedicated Web Worker. Progress callbacks and streamed parts still arrive in the page, and the same `AbortSignal` API cancels loading or generation. Call `unload()` to terminate the worker and release the model.

```ts
import { TransformersJsEngine } from '@soverius-ai/browser-models/transformers';

const engine = new TransformersJsEngine('onnx-community/Qwen3-0.6B-ONNX', {
  worker: true,
});

await engine.load({ onProgress: (fraction) => console.log(fraction) });
// Call engine.generate() as usual, then engine.unload() when done.
```

ONNX Runtime loads its wasm from a CDN. With Vite, add the official condition, or Vite emits an unused 26 MB copy:

```ts
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
  },
});
```

API: [transformers](../api/browser-models/transformers.md)
