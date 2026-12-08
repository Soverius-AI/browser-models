---
title: Streaming
---

# Streaming

`generate()` yields parts: `text` while the model writes, then one `finish`. Engines keep no history: send the whole conversation every time.

```ts
import type { ChatMessage } from '@soverius-ai/browser-models';
import { PromptApiEngine } from '@soverius-ai/browser-models/prompt-api';

const engine = new PromptApiEngine();
const history: ChatMessage[] = [{ role: 'user', content: 'Hello' }];
let answer = '';
for await (const part of engine.generate({ messages: history })) {
  if (part.type === 'text') answer += part.text;
  else console.log(part.reason, part.usage); // 'stop' | 'length', { totalTokens, promptTokens?, outputTokens? }
}
history.push({ role: 'assistant', content: answer });
```

| Engine          | Text from                | `usage`                                | `reason: 'length'`                               |
| --------------- | ------------------------ | -------------------------------------- | ------------------------------------------------ |
| Prompt API      | `promptStreaming()`      | `totalTokens` (`session.contextUsage`) | never                                            |
| WebLLM          | OpenAI-style chunks      | all three (`include_usage`)            | `finish_reason: 'length'`                        |
| transformers.js | `TextStreamer`           | all three (its tokenizer)              | `maxOutputTokens` reached                        |
| LiteRT-LM       | `sendMessageStreaming()` | all three (benchmark info)             | `maxOutputTokens` reached or the context is full |

## Thinking

Models like Qwen3 think in `<think>` tags. `OutputParser` splits that from the answer while the text streams.

```ts
import { OutputParser, type OutputPart } from '@soverius-ai/browser-models';
import { TransformersJsEngine } from '@soverius-ai/browser-models/transformers';

const engine = new TransformersJsEngine('onnx-community/Qwen3-0.6B-ONNX');
const thinking = document.body.appendChild(document.createElement('details'));
const answer = document.body.appendChild(document.createElement('p'));

function show(pieces: readonly OutputPart[]): void {
  for (const piece of pieces) {
    if (piece.kind === 'reasoning') thinking.append(piece.text);
    if (piece.kind === 'text') answer.append(piece.text);
  }
}

const parser = new OutputParser();
for await (const part of engine.generate({
  messages: [{ role: 'user', content: 'Why is the sky blue?' }],
})) {
  if (part.type === 'text') show(parser.push(part.text));
}
show(parser.end()); // the text held back at the end
```

| `OutputPart.kind`                                 | When                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `text`                                            | answer text                                                                                           |
| `reasoning`, `reasoning-end`                      | inside `<think>`, then the block closed                                                               |
| `tool-call-partial`, `tool-call`, `tool-call-cut` | a tool call block ([formats](../tools/repair.md#call-formats)): growing, complete, cut off by the end |

## Stop

```ts
import { PromptApiEngine } from '@soverius-ai/browser-models/prompt-api';

const engine = new PromptApiEngine();
const button = document.body.appendChild(document.createElement('button'));
button.textContent = 'Stop';

const stop = new AbortController();
button.onclick = () => stop.abort();
for await (const part of engine.generate({
  messages: [{ role: 'user', content: 'Tell a long story.' }],
  signal: stop.signal,
})) {
  // generate() throws an AbortError when stopped
  if (part.type === 'text') document.body.append(part.text);
}
```

Example: `apps/engine-chat` ([Playground](/playground?platform=engine)). API: [Engine](../api/browser-models/core.md#engine), [EnginePart](../api/browser-models/core.md#enginepart), [OutputParser](../api/browser-models/core.md#outputparser)
