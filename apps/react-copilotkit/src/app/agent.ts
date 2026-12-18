import { ModelStore } from '@soverius-ai/browser-models';
import { BrowserModelsAgent } from '@soverius-ai/browser-models-agui';
import { ToolCalling } from '@soverius-ai/browser-models-tools';
import {
  GenerativeUi,
  OpenGenerativeUi,
  SandboxedUiCheck,
} from '@soverius-ai/browser-models-tools/copilotkit';
import { WebMcpTools } from '@soverius-ai/browser-models-tools/webmcp';
import {
  Context7Tools,
  createExampleModels,
  currentTime,
  ExpressExample,
  modelFromUrl,
  type ExampleEngines,
} from '@soverius-ai/example-shared';

// 1. Engines (@soverius-ai/browser-models): the models the user can pick. The list is shared by
//    the examples, see libs/examples/shared/src/lib/models.ts.
const engines = createExampleModels();

// 2. Tool calling (@soverius-ai/browser-models-tools): a tool of the agent, the page's WebMCP
//    tools and Context7 over MCP (off unless the page is opened with `?mcp=context7`). The tools
//    CopilotKit registers in the page come with every run by themselves.
export const context7 = new Context7Tools();
// Generative UI (see below). Its guide stays in the system prompt: as a skill (`guide: 'skill'`),
// Gemma 4 skips it once the chat has a few turns. Its check sends a `render_ui` call the
// catalog cannot draw back to the model, like `SandboxedUiCheck` does for a generated page.
const generativeUi = new GenerativeUi();
const tools = new ToolCalling({
  localTools: [currentTime, new WebMcpTools(), context7],
  // A generated page whose script looks for elements the page lacks goes back to the model, and
  // so does one that draws a chart or a map: the Chart and Map components draw those.
  checks: [
    new SandboxedUiCheck(),
    generativeUi.check,
    generativeUi.sandboxCheck,
  ],
});

// 3. Agent (@soverius-ai/browser-models-agui): CopilotKit talks to it like to any AG-UI agent.
//    With `?ui=express` the example runs in A2UI Express instead, with the agent and the
//    models of libs/examples/shared/src/lib/express.ts.
export const express = ExpressExample.enabled;
export const agent = express
  ? ExpressExample.createAgent()
  : new BrowserModelsAgent<ExampleEngines>({
      agentId: 'default',
      models: engines,
      defaultModel: modelFromUrl(),
      tools,
    }).use(
      // Open Generative UI: reports the streamed `generateSandboxedUi` tool call as the
      // activity messages CopilotKit renders in a sandboxed iframe.
      new OpenGenerativeUi(),
      // Generative UI: gives the model CopilotKit's `render_ui` tool and turns its calls into the
      // components CopilotKit draws (Map, Chart, …), as CopilotKit's server runtime would.
      generativeUi,
    );

// 4. Model state (@soverius-ai/browser-models): availability, downloads and storage, for the
//    models panel.
export const models = new ModelStore(agent);
