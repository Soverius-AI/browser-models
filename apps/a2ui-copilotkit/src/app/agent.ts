import { EngineKind, ModelStore } from '@soverius-ai/browser-models';
import { BrowserModelsAgent } from '@soverius-ai/browser-models-agui';
import { ToolCalling } from '@soverius-ai/browser-models-tools';
import {
  GenerativeUi,
  type GuideMode,
} from '@soverius-ai/browser-models-tools/copilotkit';
import {
  ContextMeter,
  createExampleModels,
  modelFromUrl,
} from '@soverius-ai/example-shared';

// 1. Engines (@soverius-ai/browser-models): the models the user can pick. The list is shared by
//    the examples, see libs/examples/shared/src/lib/models.ts.
const engines = createExampleModels();

// 2. Generative UI (@soverius-ai/browser-models-tools/copilotkit): CopilotKit's A2UI components.
//    The model gets CopilotKit's `render_ui` tool and the guide to the components, and its calls
//    become the components CopilotKit draws (Map, Chart, a form, …), as CopilotKit's server
//    runtime would. This example has no other tools: the prompt holds only what A2UI needs.
//
//    Gemini Nano gets the guide as a skill (`generativeUi.skill`), read only before it shows UI:
//    the browser sets its context, too small for the guide in every prompt. The other models get
//    the guide in the system prompt, as Gemma 4 skips the skill once the chat has a few turns.
const generativeUi = new GenerativeUi({
  guide: (): GuideMode =>
    agent.engine().kind === EngineKind.PromptApi ? 'skill' : 'context',
});
const tools = new ToolCalling({
  localTools: [generativeUi.skill],
  // A `render_ui` call the catalog cannot draw goes back to the model, with what to fix.
  checks: [generativeUi.check],
});

// 3. Agent (@soverius-ai/browser-models-agui): CopilotKit talks to it like to any AG-UI agent.
export const agent = new BrowserModelsAgent({
  agentId: 'default',
  models: engines,
  defaultModel: modelFromUrl(),
  tools,
});
// The context the chat takes, for the header. Created before CopilotKit copies the agent: a copy
// keeps the listeners the agent has by then.
export const contextMeter = new ContextMeter(agent);
agent.use(generativeUi);

// 4. Model state (@soverius-ai/browser-models): availability, downloads and storage, for the
//    models panel.
export const models = new ModelStore(agent);
