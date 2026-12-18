---
title: Generative UI
---

# Generative UI

The model calls a tool, and the chat shows a component instead of text. All kinds work with CopilotKit and streamed output.

| Kind                  | Who writes the UI | How                                                                                 |
| --------------------- | ----------------- | ----------------------------------------------------------------------------------- |
| Tool with a component | you               | a frontend tool with a `render` (or `component`); the model fills in the arguments  |
| CopilotKit components | the model         | the model composes CopilotKit's components (Map, Chart, Table, …) as A2UI           |
| A2UI Express          | the model         | the same components, written in a compact notation instead of JSON; no tool call    |
| Open Generative UI    | the model         | the model writes HTML, CSS and JavaScript; CopilotKit runs it in a sandboxed iframe |

## Tool with a component

Register a frontend tool and give it a component. The component gets the arguments while they stream.

| Framework | API                                      | Details                                                  |
| --------- | ---------------------------------------- | -------------------------------------------------------- |
| Angular   | `registerFrontendTool({ …, component })` | [Angular](../frameworks/angular.md#streaming-tool-calls) |
| React     | `useFrontendTool({ …, render })`         | [React](../frameworks/react.md#streaming-tool-calls)     |
| Vue       | `useFrontendTool({ …, render })`         | [Vue](../frameworks/vue.md#streaming-tool-calls)         |

```tsx
import { useFrontendTool } from '@copilotkit/react-core';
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

## CopilotKit components (A2UI)

CopilotKit 2.0's generative UI: the model calls `render_ui` with A2UI (Agent-to-User Interface) messages that compose components from a catalog, and CopilotKit draws them in the chat. The standard catalog (`standardUI`) has layout, text, inputs, tables, a `Chart` and a `Map`; add your own with `createGenerativeUI`. Two steps.

### 1. Agent

```ts
import { ToolCalling } from '@soverius-ai/browser-models-tools';
import { GenerativeUi } from '@soverius-ai/browser-models-tools/copilotkit';

const generativeUi = new GenerativeUi();
const tools = new ToolCalling({
  checks: [generativeUi.check, generativeUi.sandboxCheck],
});
// … the agent with `tools`, then:
agent.use(generativeUi);
```

CopilotKit sends its catalog with every run (`forwardedProps.copilotkit.ui`). Its server runtime normally gives the model `render_ui` with a guide, and turns the calls into surfaces; an agent in the browser has no runtime, so `GenerativeUi` does it. The agent streams the call; `GenerativeUi` draws it at its end, with the arguments the agent repaired, so a broken call never shows half a surface. The tool result tells the model whether the surface rendered, and what the catalog rejected.

Small models make the same slips again and again. Gemma 4 E2B nests the props in a `"props"` object, leaves out `"version"`, the surface id or the `"root"` component, writes a typo into an optional prop (`"format": "number\""`), writes a component inside the `children` of another, or wraps one in `"component": {…}`. Asked for a whole layout, Gemma 4 E4B closes a bracket too early, so a section falls out of the root or becomes a message of its own, and uses components the catalog lacks (`Card`) and props a component lacks (`onClick` on a `Text`). `GenerativeUi` mends these before it draws: it adds what is missing (a missing root is the only top-level component, or a Column of them), moves the props onto the component, takes a nested or stray component into the list and a section nothing shows into the root, turns a missing component that holds others into a Column, flattens a list written inside `children`, keeps the first copy of a component written twice and drops a child id that names no component, and drops a prop the component lacks (`children` and `child` excepted), an action that calls a function the catalog lacks, or an optional prop whose plain value the catalog rejects. It reads `"componentId"` as the id, and only errors fail a call: A2UI's warnings do not stop a surface. It never drops a required prop, or a list or an object the component has, because those hold the model's data. A call that still does not suit the catalog fails, so `generativeUi.check` asks the model to fix it first, and names the components when the model used one the catalog lacks, as `SandboxedUiCheck` does for a generated page. Without the check, the model only learns of the failure in its next turn.

The guide also gets what CopilotKit's guide leaves out: where props go, and the fields of object props (`Map.markers items: { label: string, lat: number, lng: number, … }`). With Open Generative UI on the same page, the model has two tools that show UI, and a small one may take either. `render_ui` comes first and names its components, and `generateSandboxedUi` is told that it is not for maps or charts: a chart is data for the `Chart` component, not a page that loads a chart library. Gemma 4 E2B writes chart pages all the same, so `generativeUi.sandboxCheck` sends a page that draws a chart or a map back to the model while the catalog has a `Chart` or a `Map`; the model then reads that nothing was shown, and to call `render_ui`. It finds such a page by its library (Chart.js, D3, Leaflet, …) or its names (`id="chart"`, `class="bar-chart"`).

| Option       | Default     | Purpose                                                                                                                                    |
| ------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `guide`      | `'context'` | where the model reads the A2UI guide: in the system prompt, or `'skill'`: in `generativeUi.skill`; a function of the run picks one per run |
| `maxThreads` | `100`       | threads whose surfaces stay in memory, for later `MESSAGES_SNAPSHOT`s                                                                      |

With `transport: "markdown"` on the provider, the model writes A2UI in a ` ```a2ui ` fence instead of calling `render_ui`.

`GenerativeUi` needs `@copilotkit/shared`, `@standard_ui/a2ui` and `@standard_ui/ag-ui`: CopilotKit brings them, but with pnpm add them to the app at CopilotKit's versions.

### 2. CopilotKit

Give the provider the components. `Map` draws with MapLibre (`maplibre-gl` 5), `Chart` with Recharts (React) or Chart.js (Vue, Angular: `chart.js`). Without them a map shows a list of places and a chart a table.

```tsx
// React
import { CopilotChat, CopilotKitProvider } from '@copilotkit/react-core';
import { standardUI } from '@copilotkit/react-core/generative-ui';
import { loadMapLibre } from '@copilotkit/react-core/generative-ui/map';

const agents = { default: agent };
const generativeUI = {
  ui: standardUI.omit(['Video', 'AudioPlayer']),
  map: loadMapLibre,
};

export const chat = (
  <CopilotKitProvider
    agents__unsafe_dev_only={agents}
    generativeUI={generativeUI}
  >
    <CopilotChat />
  </CopilotKitProvider>
);
```

```ts
// Vue: main.ts registers the chart and map plugins; App.vue passes `generativeUI` with v-bind,
// because Vue reads `generative-ui` as `generativeUi`.
import { GenerativeUIChart } from '@copilotkit/vue/generative-ui/chart';
import { GenerativeUIMap } from '@copilotkit/vue/generative-ui/map';
import { createApp } from 'vue';
import App from './App.vue';

createApp(App).use(GenerativeUIChart).use(GenerativeUIMap).mount('#root');
```

```ts
// Angular, app.config.ts
import type { ApplicationConfig, EnvironmentProviders } from '@angular/core';
import { provideCopilotKit } from '@copilotkit/angular';
import {
  provideGenerativeUI,
  standardUI,
} from '@copilotkit/angular/generative-ui';
import { provideGenerativeUIChart } from '@copilotkit/angular/generative-ui/chart';
import { provideGenerativeUIMap } from '@copilotkit/angular/generative-ui/map';

// From standard-ui.ts, which you copy into the app: see below.
declare function provideStandardUi(): EnvironmentProviders;

export const appConfig: ApplicationConfig = {
  providers: [
    provideCopilotKit({ agents: { default: agent } }),
    provideGenerativeUI({ ui: standardUI }),
    provideGenerativeUIChart(),
    provideGenerativeUIMap(),
    provideStandardUi(),
  ],
};
```

CopilotKit sends the surfaces as `standard-ui` activity messages, as its server runtime does. React and Vue draw them; CopilotKit Angular 2.0 RCs draw only the older `generative-ui-surface` messages. `provideStandardUi` adds what React and Vue have: a Standard UI session that reads the surfaces of every run, and the chat renderer for them. It is about 100 lines of app code, built on CopilotKit's own parts; copy it from [`apps/angular-copilotkit/src/app/standard-ui.ts` in v0.6.0](https://github.com/Soverius-AI/browser-models/blob/v0.6.0/apps/angular-copilotkit/src/app/standard-ui.ts) until CopilotKit Angular has it. In Angular, a value the user types into a surface stays in the page: the model sees what the user clicks, as a message, but not the form's data.

### Small models

The model reads a guide with every component of the catalog. `GenerativeUi` names the layout and style props (gap, padding, border, …) once instead of on every component with all their values; for all of `standardUI` (about 70 components) the guide is still some 24,000 characters, more than Gemini Nano's whole context. Give a small model a few: `standardUI.omit([...])` keeps the rest, and a `GenerativeUISurface` can allow only some by `components`. The A2UI example keeps 20 (layout, text, a form, a table, a list, a chart, a map, an image and a link; `omittedComponents` in `libs/examples/shared`). Gemma 4 E4B draws forms, tables and cards with them; name the parts you want ("a select for the country, a slider for the age"), since "all widgets" gets a few labelled boxes.

With `guide: 'skill'` the guide is a [skill](./index.md#skills): `generativeUi.skill` gives `ToolCalling` a tool named `ui`, and the system prompt keeps one line that names the components and says to call `ui` first. The model reads the guide only before it shows UI, and every other turn has the room. The guide comes from the catalog of each run, so the skill always matches it, and a run without components has no `ui` tool. The guide ends with what to do next ("Now call render_ui…"), because a small model that has just read 9,000 characters may otherwise turn to another tool. A `render_ui` call that fails `generativeUi.check` also says to read `ui`: a small model often calls `render_ui` first and writes the messages as prose. Without `ToolCalling`, keep the default: the model would never see the guide.

As a skill it works in the first turn, but once the chat has a few turns, Gemma 4 E2B and E4B skip `ui` and answer in prose or ask for the data. So the A2UI example picks per model: the skill for Gemini Nano, whose context the browser sets, and the guide in the system prompt for the others.

```ts
import { EngineKind } from '@soverius-ai/browser-models';
import { ToolCalling } from '@soverius-ai/browser-models-tools';
import {
  GenerativeUi,
  type GuideMode,
} from '@soverius-ai/browser-models-tools/copilotkit';

const generativeUi = new GenerativeUi({
  guide: (): GuideMode =>
    agent.engine().kind === EngineKind.PromptApi ? 'skill' : 'context',
});
new ToolCalling({
  localTools: [generativeUi.skill],
  checks: [generativeUi.check],
});
```

With the guide in the system prompt, Gemma 4 E4B draws the map and the chart of the playground prompts after weather, an incident and a generated page in the same chat. The guide tells the model to fill in what the user leaves out (the coordinates of a place, sample numbers), but a prompt that names the places or the numbers works more often.

The map's default style loads its tiles from [OpenFreeMap](https://openfreemap.org): a map is the one part of the chat that goes to the network. Set your own style with `theme` on `generativeUI`.

Try it: [Playground](/playground?platform=a2ui), "Show me a map of Vienna with Stephansdom, Schönbrunn Palace and the Prater" or "Draw a bar chart of quarterly sales: Q1 120, Q2 150, Q3 135, Q4 190". Example: `apps/a2ui-copilotkit`.

## A2UI Express

[A2UI Express](https://a2ui.org/specification/proposals/express/a2ui_express/) is a notation for the same A2UI components: one named component per line, `root` last. A model writes it in `<a2ui>` tags instead of calling `render_ui` with JSON: far fewer tokens, and no brackets to balance, which is where small models slip.

```text
<a2ui>
$/clientName = ""
heading = Title("Threadline Fitting")
name_input = TextField("Client name", $/clientName)
submit_btn = Button("Review appointment", variant="primary", submit=true)
fitting_form = Form(children=[name_input, submit_btn], onSubmit=Event("review_appointment", {clientName: $/clientName}))
root = Card(children=[heading, fitting_form], gap=4)
</a2ui>
```

The grammar is the A2UI agent SDK's (`@a2ui/agent`): it writes the guide for a catalog and compiles the answer to A2UI messages. `A2uiExpress` is the rest, for an agent in the page:

```ts
import { BrowserModelsAgent } from '@soverius-ai/browser-models-agui';
import { A2uiExpress } from '@soverius-ai/browser-models-tools/a2ui-express';

const expressAgent = new BrowserModelsAgent({
  models,
  defaultModel: 'gemma',
  compaction: false,
});
expressAgent.use(
  new A2uiExpress({
    components: [
      'Card',
      'Column',
      'Row',
      'Title',
      'Text',
      'TextField',
      'Button',
      'Form',
    ],
  }),
);
```

The app side is the same as for `render_ui`: give the provider the components ([2. CopilotKit](#2-copilotkit)). A run that comes without them is a plain chat, and the model answers in prose or HTML. What a run does:

- **One turn per run.** The model gets the Express guide as its system prompt and one user turn: the request, a little of the conversation, and the Express of the last two views on the page with what the user entered in them. The conversation and the client's tools do not go to the model, so use an agent without `tools`, and `compaction: false`.
- **A new view is drawn while it is written.** `root` is the last line, so until it comes the components stand on a column.
- **A change waits until it compiled.** A block that starts with `surface("view-1", update=true)` changes that view, all at once: a view that fails an update ends, and would take what the user entered with it.
- **The compiler's errors go back to the model.** A rejected line goes back alone and the correction takes its place (three per answer); a block no single line is to blame for is written again (three attempts). A correction or an answer that repeats what was rejected ends the asking. After that the chat says what did not compile.
- **Some slips never reach the model.** A model that decodes greedily repeats them when asked: text joined to a value with `+`, which Express does not have, becomes `formatString("Name: ${/name}")`; a closing bracket the compiler calls extraneous is dropped; Python's `True`, `False` and `None` become `true`, `false` and `null`; an update of a view that is not on the page is drawn as a new view; and where the answer to an action binds to the id of a text on the page, the text is written in its place.
- **A submitted form is answered in its view.** The run that a form's `onSubmit` starts gets the submitted values, and adds a result to the view the form is in. In the chat the submit reads as the label of the form's button, with the values under it.
- **Text is text.** A reply without a block is an answer in the chat; text around a block shows with it.

| Option         | Default            | Purpose                                                                                         |
| -------------- | ------------------ | ----------------------------------------------------------------------------------------------- |
| `components`   | all of the catalog | the components the model may use, and so the ones its prompt describes                          |
| `prompt`       | the SDK's guide    | `(guide, input) => string`: the system prompt of a run; a fine-tune needs the one it learned    |
| `guidance`     | –                  | `(action) => string`: what the app wants for a submitted action, read only while it is answered |
| `maxAttempts`  | `3`                | whole answers before a run gives up                                                             |
| `maxLineFixes` | `3`                | rejected lines the model may correct in one answer                                              |
| `onProgress`   | –                  | where a run stands, with the Express as the model writes it                                     |
| `maxThreads`   | `100`              | threads whose views stay in memory                                                              |

Name the `components`: the guide describes each one, and for all of `standardUI` it is far too long for a model in the page. For 17 components it is some 6,500 tokens.

`A2uiExpress` needs `@a2ui/agent` 0.4 next to what `GenerativeUi` needs. It is imported with the first run, so it is not in the page's first bundle. The SDK imports Node's `fs` and `path` for parts a page never calls. A bundler that stops at them, such as Angular's builder, needs `"browser": { "fs": false, "path": false }` in the SDK's `package.json`; this repository adds it with a pnpm patch (`patches/@a2ui__agent@0.4.0.patch`).

### A fine-tuned model

A general model reads the guide and writes Express more or less well. [Gemma 4 E2B](https://huggingface.co/soverius-ai/gemma-4-E2B-it-A2UI-Express-ONNX) and [E4B](https://huggingface.co/soverius-ai/gemma-4-E4B-it-A2UI-Express-ONNX), fine-tuned for it, were trained on the turns `A2uiExpress` writes. Three things must match the training: the files (pin the commit), the system prompt (the repository's `system_prompt.txt`, to the letter) and the components (the 17 that prompt describes).

```ts
import { TransformersJsEngine } from '@soverius-ai/browser-models/transformers';
import { A2uiExpress } from '@soverius-ai/browser-models-tools/a2ui-express';

const repository = 'soverius-ai/gemma-4-E2B-it-A2UI-Express-ONNX';
const revision = 'a50ff5d2695da98bcd5ea44a40854602b97f22c7';

const gemmaExpress = new TransformersJsEngine(repository, {
  revision,
  templateVariables: { enable_thinking: false },
  maxOutputTokens: 8192,
  contextWindowSize: 32768,
  storage: 'opfs',
});

let trained: Promise<string> | undefined;
const express = new A2uiExpress({
  // prettier-ignore
  components: ['Card', 'Column', 'Row', 'Title', 'Text', 'Caption', 'Badge', 'Divider',
    'TextField', 'TextArea', 'Button', 'CheckBox', 'Slider', 'Select', 'Form', 'RadioGroup',
    'DateTimeInput'],
  prompt: () =>
    (trained ??= fetch(
      `https://huggingface.co/${repository}/resolve/${revision}/system_prompt.txt`,
    ).then((response) => response.text())),
});
```

The examples ship the prompt with the app instead of fetching it, so a model that is already downloaded also runs offline. They also allow `Image` and `Map`, which the fine-tunes were not trained on. A request that names one of the two gets its signature, as the guide writes it, added to the trained prompt; every other request gets the trained prompt alone, because with more in it the fine-tunes write the forms they were trained on worse.

Try it: the CopilotKit examples with `?ui=express` ([Playground](/playground?platform=react), "A2UI Express"). They have the four requests of the [Gemma 4 A2UI Express demo](https://github.com/Soverius-AI/gemma4-a2ui-express-demo), and show the Express next to the chat as the model writes it. The models download once: 3.1 GB (E2B) or 4.9 GB (E4B), and need WebGPU with `shader-f16`.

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
import { CopilotChat, CopilotKitProvider } from '@copilotkit/react-core';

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
| `jsExpressions`       | `string[]` | run one by one after that, for example `initializeCalculator()`               |

The scripts wait for the checked call: a repaired call replaces what streamed, and the sandbox cannot take back a script it ran.

CopilotKit measures the page once, when the html is complete, and fixes the frame at that height. `OpenGenerativeUi` adds CSS that lets the page scroll when a script makes it taller (a result shown on a click), and the design guidelines of the examples (`designSkill`) tell the model to show results in an element the html already has.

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

- WebLLM defaults to 4096 tokens. Set `contextWindowSize: 16384`, or `32768` with the whole standard catalog ([WebLLM](../engines/web-llm.md)).
- Small models follow a short `designSkill` better than CopilotKit's long default. See `sandboxDesignSkill` in `libs/examples/shared/src/lib/sandbox-demos.ts`.
- Draw maps and charts with the [A2UI components](#copilotkit-components-a2ui) instead: the model writes data, not code, and the page needs no library.
- A [skill](./index.md#skills) can bring the code a library needs, so the model only writes a call with its data.

Try it: [Playground](/playground?platform=angular), "Build a tip calculator". Examples: `apps/angular-copilotkit`, `apps/react-copilotkit`, `apps/vue-copilotkit`.
