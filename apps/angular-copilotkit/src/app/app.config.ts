import {
  ApplicationConfig,
  isDevMode,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideCopilotKit } from '@copilotkit/angular';
import {
  provideGenerativeUI,
  standardUI,
} from '@copilotkit/angular/generative-ui';
import { provideGenerativeUIMap } from '@copilotkit/angular/generative-ui/map';
import {
  provideBrowserModels,
  withAgent,
  withDevtools,
} from '@soverius-ai/browser-models-angular';
import { MODEL_ACTIVITY } from '@soverius-ai/browser-models-agui';
import {
  devtoolsFromUrl,
  modelActivitySchema,
  sandboxDesignSkill,
} from '@soverius-ai/example-shared';
import { agent, express } from './agent';
import { ModelActivityView } from './model-activity';
import { provideStandardUi } from './standard-ui';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideBrowserModels(
      withAgent(agent),
      ...(isDevMode() || devtoolsFromUrl() ? [withDevtools()] : []),
    ),
    provideCopilotKit({
      agents: { default: agent },
      // Registers the `generateSandboxedUi` tool and the sandbox renderer (JetBrains websandbox).
      // Not with A2UI Express: the design rules of that tool would go into every Express turn.
      ...(!express && {
        openGenerativeUI: { designSkill: sandboxDesignSkill },
      }),
      renderActivityMessages: [
        {
          activityType: MODEL_ACTIVITY,
          content: modelActivitySchema,
          component: ModelActivityView,
        },
      ],
    }),
    // A2UI Express writes CopilotKit's standard components: it reads their catalog from the run
    // and CopilotKit draws the views, maps with MapLibre. Without Express the model would get
    // their guide with every run, which a small context has no room for.
    ...(express
      ? [
          provideGenerativeUI({ ui: standardUI }),
          provideGenerativeUIMap(),
          provideStandardUi(),
        ]
      : []),
  ],
};
