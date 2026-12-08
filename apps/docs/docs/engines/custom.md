---
title: Custom engine
---

# Custom engine

Any object with the `Engine` interface works everywhere an engine does: `Models`, `ModelStore`, the agent.

```ts
import type { Engine } from '@soverius-ai/browser-models';

const echo: Engine = {
  id: 'echo',
  supportsConstraint: false,
  availability: async () => 'available',
  load: async () => undefined,
  unload: async () => undefined,
  async *generate({ messages }) {
    yield { type: 'text', text: messages.at(-1)?.content ?? '' };
    yield { type: 'finish', reason: 'stop' };
  },
};
```

| Member                                              | Purpose                                                       |
| --------------------------------------------------- | ------------------------------------------------------------- |
| `id`                                                | stable id, shown as `engineId` in the model state             |
| `kind`                                              | optional: set by the engines of this library                  |
| `supportsConstraint`                                | `generate()` can force JSON Schema output with `constraint`   |
| `supportsTools`                                     | optional: `generate()` declares `tools` in the model's format |
| `contextWindowSize`                                 | optional: tokens the context holds, for the compaction        |
| `availability()`                                    | `available` · `downloadable` · `downloading` · `unavailable`  |
| `load({ onProgress, signal })`                      | download and load                                             |
| `generate({ messages, constraint, tools, signal })` | `text` parts, then `finish`; throws when `signal` aborts      |
| `unload()`                                          | free memory, GPU buffers, worker; stop a load in progress     |
| `delete()`                                          | optional: unload, then remove the download                    |

An engine with `supportsTools` gets the tools in `generate()`, and the agent leaves its instructions for writing a call out of the system prompt. The engine translates at its edge: ` ```tool_call ` and ` ```tool_result ` blocks in `messages` become the model's own calls and results (`OutputParser.readCalls`, `OutputParser.readResults`), and a call the model makes goes back as a ` ```tool_call ` block in the text (`OutputParser.toolCall`). So the agent reads, repairs and checks it like any other call. `LiteRtLmEngine` does this in `libs/agent/browser-models/src/engines/litert-lm-tools.ts`.

`AsyncQueue` (core) turns a callback API into the async stream `generate()` returns; `untilAborted` lets one caller stop waiting for a shared load.

API: [Engine](../api/browser-models/core.md#engine)
