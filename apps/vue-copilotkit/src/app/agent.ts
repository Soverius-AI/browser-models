import { ModelStore } from '@soverius-ai/browser-models';
import { BrowserModelsAgent } from '@soverius-ai/browser-models-agui';
import { ToolCalling } from '@soverius-ai/browser-models-tools';
import {
  OpenGenerativeUi,
  SandboxedUiCheck,
} from '@soverius-ai/browser-models-tools/copilotkit';
import { WebMcpTools } from '@soverius-ai/browser-models-tools/webmcp';
import {
  Context7Tools,
  createExampleModels,
  exampleSkills,
  currentTime,
  modelFromUrl,
} from '@soverius-ai/example-shared';

// 1. Engines (@soverius-ai/browser-models): the models the user can pick. The list is shared by
//    the examples, see libs/examples/shared/src/lib/models.ts.
const engines = createExampleModels();

// 2. Tool calling (@soverius-ai/browser-models-tools): a tool of the agent, the page's WebMCP
//    tools, Context7 over MCP (off unless the page is opened with `?mcp=context7`), and skills
//    the model reads when a task needs them. The tools CopilotKit registers in the page come
//    with every run by themselves.
export const context7 = new Context7Tools();
const tools = new ToolCalling({
  localTools: [currentTime, new WebMcpTools(), context7, exampleSkills],
  // A generated page whose script looks for elements the page lacks goes back to the model.
  checks: [new SandboxedUiCheck()],
});

// 3. Agent (@soverius-ai/browser-models-agui): CopilotKit talks to it like to any AG-UI agent.
export const agent = new BrowserModelsAgent({
  agentId: 'default',
  models: engines,
  defaultModel: modelFromUrl(),
  tools,
});
// Open Generative UI: reports the streamed `generateSandboxedUi` tool call as the activity
// messages CopilotKit renders in a sandboxed iframe.
agent.use(new OpenGenerativeUi());

// 4. Model state (@soverius-ai/browser-models): availability, downloads and storage, for the
//    models panel.
export const models = new ModelStore(agent);
