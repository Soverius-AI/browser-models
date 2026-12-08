---
title: Generative UI
---

# Generative UI

The model calls a tool, and the chat shows a component instead of text. Both kinds work with CopilotKit and streamed tool calls.

| Kind                  | Who writes the UI | How                                                                                 |
| --------------------- | ----------------- | ----------------------------------------------------------------------------------- |
| Tool with a component | you               | a frontend tool with a `render` (or `component`); the model fills in the arguments  |
| Open Generative UI    | the model         | the model writes HTML, CSS and JavaScript; CopilotKit runs it in a sandboxed iframe |

## Tool with a component

Register a frontend tool and give it a component. The component gets the arguments while they stream.

| Framework | API                                      | Details                                                  |
| --------- | ---------------------------------------- | -------------------------------------------------------- |
| Angular   | `registerFrontendTool({ …, component })` | [Angular](../frameworks/angular.md#streaming-tool-calls) |
| React     | `useFrontendTool({ …, render })`         | [React](../frameworks/react.md#streaming-tool-calls)     |
| Vue       | `useFrontendTool({ …, render })`         | [Vue](../frameworks/vue.md#streaming-tool-calls)         |

```tsx
import { useFrontendTool } from '@copilotkit/react-core/v2';
import { z } from 'zod';

export function Weather() {
  useFrontendTool(
    {
      name: 'getWeather',
      description: 'Get the weather for a city',
      parameters: z.object({ city: z.string() }),
      handler: async ({ city }) => ({ city, temperature: 21 }),
      render: ({ args, status }) => (
        <div data-status={status}>Weather in {args.city ?? '…'}</div>
      ),
    },
    [],
  );
  return null;
}
```

The agent needs `tools: new ToolCalling()` (the client's tools come with every run); CopilotKit runs the tool and starts the follow-up run.

## Open Generative UI

CopilotKit's Open Generative UI: the model calls `generateSandboxedUi`, and CopilotKit shows the result in a sandboxed iframe ([`@jetbrains/websandbox`](https://github.com/JetBrains/websandbox)). Two steps.

### 1. Agent

```ts
import { BrowserModelsAgent } from '@soverius-ai/browser-models-agui';
import { ToolCalling } from '@soverius-ai/browser-models-tools';
import {
  OpenGenerativeUi,
  SandboxedUiCheck,
} from '@soverius-ai/browser-models-tools/copilotkit';

const agent = new BrowserModelsAgent({
  models,
  defaultModel: 'gemma',
  // The page is written through a tool call. The check sends a page back to the model when
  // its script does not parse or looks for elements the page lacks.
  tools: new ToolCalling({ checks: [new SandboxedUiCheck()] }),
});
agent.use(new OpenGenerativeUi());
```

`OpenGenerativeUi` is an AG-UI middleware. While the tool call streams, it reports what has arrived as `open-generative-ui` activity messages, which CopilotKit renders. CopilotKit's server runtime normally does this; an agent in the browser has no runtime.

`SandboxedUiCheck`: small models often write a script for another page than the one they wrote. It fails in the sandbox, where the model never hears of it. The check finds that before the page shows; the model fixes the call ([re-ask](./repair.md#repair)) or gets the error.

| `SandboxedUiCheck` | Rule                                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| page               | must have html or scripts; a call that ends after `placeholderMessages` shows nothing                                                                                         |
| scripts            | must parse                                                                                                                                                                    |
| library            | a script that waits for a global (`if (!window.Chart)`, `typeof d3 === 'undefined'`) needs a page that loads a script (`<script src>`, `createElement('script')`, `import()`) |
| rejected           | an id the page lacks, looked up and used at once (`getElementById('x').value`, `querySelector('#x').textContent`) or kept in a variable that is never tested                  |
| allowed            | a lookup that is tested: `if (el)`, `el?.`, `el &&`, `?.` or a fallback after the lookup; `querySelectorAll`; lookups in comments                                             |
| ids that count     | `id="x"` in any case or unquoted, `el.id = 'x'`, `setAttribute('id', 'x')`, `{ id: 'x' }`                                                                                     |
| not checked        | pages whose script builds an id at run time: `el.id = name`, `id="row-${i}"`                                                                                                  |

Patterns, not a parser: in doubt the call passes.

### 2. CopilotKit

Set `openGenerativeUI` on the provider. It registers the `generateSandboxedUi` tool, its design guidelines for the model, and the sandbox renderer.

```ts
// Angular, app.config.ts
import { provideCopilotKit } from '@copilotkit/angular';

provideCopilotKit({ agents: { default: agent }, openGenerativeUI: {} });
```

```tsx
// React
import { CopilotChat, CopilotKitProvider } from '@copilotkit/react-core/v2';

export const App = () => (
  <CopilotKitProvider
    agents__unsafe_dev_only={{ default: agent }}
    openGenerativeUI={{}}
  >
    <CopilotChat />
  </CopilotKitProvider>
);
```

```vue
<!-- Vue: pass it with v-bind. Vue reads `open-generative-ui` as `openGenerativeUi`. -->
<script setup lang="ts">
const sandbox = { openGenerativeUI: {} };
</script>

<template>
  <CopilotKitProvider :agents__unsafe_dev_only="agents" v-bind="sandbox">
    <CopilotChat />
  </CopilotKitProvider>
</template>
```

| Option             | Type                                           | Purpose                                            |
| ------------------ | ---------------------------------------------- | -------------------------------------------------- |
| `sandboxFunctions` | `{ name, description, parameters, handler }[]` | functions of your page the generated code may call |
| `designSkill`      | `string`                                       | your own design guidelines for the model           |

Generated code calls a sandbox function with `Websandbox.connection.remote.<name>(args)`.

### What the model writes

The arguments of `generateSandboxedUi`, in this order:

| Parameter             | Type       | Shown                                                                         |
| --------------------- | ---------- | ----------------------------------------------------------------------------- |
| `initialHeight`       | `number`   | height of the frame while the page is generated                               |
| `placeholderMessages` | `string[]` | texts while the page is generated                                             |
| `css`                 | `string`   | applied when complete                                                         |
| `html`                | `string`   | live, while the model writes it; `<script src>` may load libraries from a CDN |
| `jsFunctions`         | `string`   | helper functions, defined once the agent has checked the call                 |
| `jsExpressions`       | `string[]` | run one by one after that, for example `initializeChart()`                    |

The scripts wait for the checked call: a repaired call replaces what streamed, and the sandbox cannot take back a script it ran.

The sandbox has no access to your page: no cookies, no storage, no same-origin requests.

### Flow

```mermaid
sequenceDiagram
  participant M as Model
  participant A as BrowserModelsAgent
  participant O as OpenGenerativeUi
  participant C as CopilotKit
  M->>A: tool_call generateSandboxedUi (streamed)
  A->>O: TOOL_CALL_START, TOOL_CALL_ARGS …
  O->>C: ACTIVITY_SNAPSHOT open-generative-ui (css, html so far)
  C->>C: render in the sandboxed iframe
  A->>O: TOOL_CALL_END
  O->>C: ACTIVITY_SNAPSHOT (generating: false, scripts), TOOL_CALL_END
  C->>A: tool result "UI generated", follow-up run
```

An engine with [native tools](../engines/index.md#the-engines), such as LiteRT-LM, hands over a call once it is complete: the page then appears at once instead of while the model writes it. `OpenGenerativeUi` ends such a call a second later, because CopilotKit sizes the page only if its sandbox has started by the end.

The model writes a whole page as tool arguments, so use the largest model you offer and give it room:

- WebLLM defaults to 4096 tokens. Set `contextWindowSize: 16384` ([WebLLM](../engines/web-llm.md)).
- Small models follow a short `designSkill` better than CopilotKit's long default. See `sandboxDesignSkill` in `libs/examples/shared/src/lib/sandbox-demos.ts`.
- A [skill](./index.md#skills) can bring the code a library needs, so the model only writes a call with its data: `chart('bar', ['A', 'B'], [3, 5])`. See `exampleSkills` in `libs/examples/shared/src/lib/skills.ts`.

Try it: [Playground](/playground?platform=angular), "Draw a chart with Chart.js" or "Build a tip calculator". Examples: `apps/angular-copilotkit`, `apps/react-copilotkit`, `apps/vue-copilotkit`.
