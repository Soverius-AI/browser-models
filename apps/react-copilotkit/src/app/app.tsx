import { CopilotChat, CopilotKitProvider } from '@copilotkit/react-core';
import { standardUI } from '@copilotkit/react-core/generative-ui';
import { loadMapLibre } from '@copilotkit/react-core/generative-ui/map';
import { useDevtools, useModelStore } from '@soverius-ai/browser-models-react';
import {
  ContextMeter,
  devtoolsFromUrl,
  ExpressExample,
  ExpressWorkbench,
  modelLabel,
  sandboxDesignSkill,
  statusBadge,
} from '@soverius-ai/example-shared';
import { createElement, useState, useSyncExternalStore } from 'react';
import { agent, context7, contextMeter, express, models } from './agent';
import { BackgroundTool } from './background-tool';
import { TodoManager } from './copilotkit-docs/todo-manager';
import { WeatherWidget } from './copilotkit-docs/weather-widget';
import { IncidentCard } from './incident-card';
import { modelActivityRenderer } from './model-activity';
import { ModelsPanel } from './models-panel';
import { TripPlan } from './trip-plan';

// Created once: CopilotKit sets its renderers up again whenever these change.
const agents = { default: agent };
// A2UI Express writes CopilotKit's standard components: it reads their catalog from the run and
// CopilotKit draws the views; MapLibre loads in its own chunk the first time a map shows.
// Without Express the page has the `generateSandboxedUi` tool and its sandbox renderer
// (JetBrains websandbox). Each side leaves the other out: its guide would go into every run.
const ui = express
  ? { generativeUI: { ui: standardUI, map: loadMapLibre } }
  : { openGenerativeUI: { designSkill: sandboxDesignSkill } };
const activityRenderers = [modelActivityRenderer];

export function App() {
  const state = useModelStore(models);
  const contextUse = useSyncExternalStore(
    contextMeter.subscribe,
    contextMeter.getState,
  );
  const [background, setBackground] = useState('');
  useDevtools(agent, import.meta.env.DEV || devtoolsFromUrl());

  return (
    // `agents__unsafe_dev_only` is CopilotKit React's prop for agents that run in the page.
    // (`selfManagedAgents` does the same but logs a license warning.)
    <CopilotKitProvider
      agents__unsafe_dev_only={agents}
      {...ui}
      renderActivityMessages={activityRenderers}
    >
      <main className="flex h-full flex-col sm:flex-row" style={{ background }}>
        {/* Next to the Express workbench on a wide page. On a narrow one the workbench comes
            between the header and the chat. */}
        <div className="contents sm:flex sm:min-h-0 sm:min-w-0 sm:flex-1 sm:flex-col">
          <header className="border-b border-base-300 bg-base-100">
            <nav className="navbar min-h-14 flex-wrap gap-2 px-4">
              <a
                className="flex items-center gap-2 font-semibold"
                href="https://soverius.ai"
                target="_blank"
                rel="noreferrer"
              >
                <img
                  src={`${import.meta.env.BASE_URL}favicon.svg`}
                  alt="Soverius AI"
                  className="size-7"
                />
                <h1 className="text-base font-semibold">browser-models</h1>
              </a>
              <span className="badge badge-soft badge-primary">React</span>
              {/* The same example with its tools or with A2UI Express: each has its
                own agent (agent.ts), so the page loads again. */}
              <div className="join" role="group" aria-label="Generative UI">
                <a
                  className={`btn join-item btn-sm ${express ? '' : 'btn-active'}`}
                  href={ExpressExample.url(false)}
                  aria-current={!express}
                >
                  Tools
                </a>
                <a
                  className={`btn join-item btn-sm ${express ? 'btn-active' : ''}`}
                  href={ExpressExample.url(true)}
                  aria-current={express}
                >
                  A2UI Express
                </a>
              </div>
              {context7.enabled && (
                <span className="badge badge-soft badge-accent">
                  MCP · Context7
                </span>
              )}

              <div className="ml-auto flex flex-wrap items-center gap-2">
                <select
                  className="select select-sm w-72"
                  aria-label="Model"
                  value={state.selectedModel}
                  onChange={(event) =>
                    void models.selectModel(event.target.value)
                  }
                >
                  {models.modelIds.map((id) => (
                    <option key={id} value={id}>
                      {modelLabel(id)}
                    </option>
                  ))}
                </select>

                <span
                  data-testid="model"
                  className={`badge badge-soft h-auto ${statusBadge(state.availability)}`}
                >
                  {models.agent.engine(state.selectedModel).id} ·{' '}
                  {state.availability}
                </span>
                <span
                  data-testid="context"
                  className={`badge badge-soft ${ContextMeter.badge(contextUse)}`}
                >
                  {ContextMeter.text(contextUse)}
                </span>

                {state.availability === 'downloadable' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void models.download()}
                  >
                    Download the model
                  </button>
                )}
                {state.availability === 'downloading' && (
                  <progress
                    className="progress progress-primary w-28"
                    value={state.progress ?? 0}
                  />
                )}
              </div>
            </nav>

            <div className="flex flex-col gap-2 px-4 pb-3">
              {state.availability === 'unavailable' && (
                <p
                  role="alert"
                  className="alert alert-warning alert-soft py-2 text-sm"
                >
                  This model cannot run in this browser (no Prompt API or no
                  WebGPU). Pick another one.
                </p>
              )}
              {state.error && (
                <p
                  role="alert"
                  className="alert alert-error alert-soft py-2 text-sm"
                >
                  {state.error}
                </p>
              )}
              <ModelsPanel />
              {/* The same tools in every example, in this order: it is the order in the prompt.
                An Express run offers the model no tools. */}
              {!express && (
                <>
                  <TodoManager />
                  <WeatherWidget />
                  <IncidentCard />
                  <BackgroundTool onChange={setBackground} />
                  <TripPlan />
                </>
              )}
            </div>
          </header>

          <div className="order-last min-h-0 min-w-0 flex-1">
            {state.availability === 'available' && <CopilotChat />}
          </div>
        </div>
        {express &&
          createElement(ExpressWorkbench.TAG, {
            className:
              'shrink-0 border-b border-base-300 bg-base-200/70 sm:w-1/2 sm:overflow-hidden sm:border-b-0 sm:border-l',
          })}
      </main>
    </CopilotKitProvider>
  );
}

export default App;
