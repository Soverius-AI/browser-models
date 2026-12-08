import type { WritableSignal } from '@angular/core';
import { registerFrontendTool } from '@copilotkit/angular';
import { DemoTools } from '@soverius-ai/example-shared';
import { IncidentCardComponent } from './incident-card.component';
import { WeatherCardComponent } from './weather-card.component';

/**
 * Registers the CopilotKit docs examples. Their names, descriptions and parameters are the ones
 * every example offers (`@soverius-ai/example-shared`), so the model gets the same prompt in each
 * framework. Call it in an injection context, for example a component constructor.
 */
export function registerDocsExamples(
  todos: WritableSignal<readonly string[]>,
  background: WritableSignal<string>,
): void {
  // A browser tool that updates the page's state.
  registerFrontendTool({
    ...DemoTools.todo,
    handler: async ({ text, priority }) => {
      todos.update((list) => [...list, text]);
      return `Added "${text}" with ${priority} priority`;
    },
  });

  // A browser tool whose result is rendered by a component.
  registerFrontendTool({
    ...DemoTools.weather,
    component: WeatherCardComponent,
    // The docs fetch `/api/weather`. This example has no backend, so it answers locally.
    handler: async ({ city }) => `Sunny and 21 °C in ${city}`,
  });

  // Generative UI: the agent shows a component. The docs use `registerComponent`, which wraps
  // the description in text of its own; a frontend tool keeps the prompt the same everywhere.
  registerFrontendTool({
    ...DemoTools.incident,
    component: IncidentCardComponent,
    handler: async ({ id, severity }) => `Showing ${id} (${severity})`,
  });

  // A browser tool that changes the page.
  registerFrontendTool({
    ...DemoTools.background,
    handler: async (args) => {
      const next = DemoTools.gradient(args);
      background.set(next);
      return { background: next };
    },
  });
}
