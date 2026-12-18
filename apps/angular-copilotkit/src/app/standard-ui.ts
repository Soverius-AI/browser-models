import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  makeEnvironmentProviders,
  provideEnvironmentInitializer,
  type EnvironmentProviders,
} from '@angular/core';
import { NgComponentOutlet } from '@angular/common';
import type { AbstractAgent } from '@ag-ui/client';
import type { ActivityMessage } from '@ag-ui/core';
import {
  COPILOT_CHAT_CONFIGURATION,
  CopilotKit,
  registerRenderActivityMessage,
  type ActivityRenderer,
} from '@copilotkit/angular';
import {
  CopilotGenerativeUIChatCard,
  GENERATIVE_UI_CONFIG,
  GENERATIVE_UI_RUNTIME,
} from '@copilotkit/angular/generative-ui';
import { createStandardUISession } from '@copilotkit/core/generative-ui';
import { GENERATIVE_UI_CHAT_TARGET } from '@copilotkit/shared';
import { z } from 'zod';

const STANDARD_UI = 'standard-ui';

const contentSchema = z.looseObject({
  surfaceId: z.string(),
  status: z.string().optional(),
});
type StandardUiContent = z.infer<typeof contentSchema>;

/**
 * Draws a `standard-ui` activity in the chat: the surface the Standard UI session put into the
 * generative UI manager, in the same card as a `generative-ui-surface` activity. A port of
 * CopilotKit React's `StandardUIChatActivity`.
 */
@Component({
  selector: 'app-standard-ui-activity',
  imports: [NgComponentOutlet],
  template: `
    @if (card(); as card) {
      <ng-container *ngComponentOutlet="cardType; inputs: card" />
    }
  `,
})
export class StandardUiActivity implements ActivityRenderer<StandardUiContent> {
  readonly activityType = input.required<string>();
  readonly content = input.required<StandardUiContent>();
  readonly message = input.required<ActivityMessage>();
  readonly agent = input<AbstractAgent | undefined>();

  readonly #runtime = inject(GENERATIVE_UI_RUNTIME, { optional: true });
  readonly #chat = inject(COPILOT_CHAT_CONFIGURATION, { optional: true });
  protected readonly cardType =
    inject(GENERATIVE_UI_CONFIG, { optional: true })?.chatCard ??
    CopilotGenerativeUIChatCard;

  protected readonly card = computed(() => {
    const runtime = this.#runtime;
    const threadId = this.#chat?.threadId() ?? this.agent()?.threadId;
    if (!runtime || !threadId) return undefined;
    runtime.version();
    const { surfaceId } = this.content();
    const surface =
      runtime.manager.getSurface(threadId, surfaceId) ??
      runtime.manager.getFailedSurface(threadId, surfaceId);
    if (!surface || surface.target !== GENERATIVE_UI_CHAT_TARGET)
      return undefined;
    const rejected = [...surface.serverRejected, ...surface.clientRejected];
    return {
      surface,
      surfaceId,
      isStreaming: surface.status === 'streaming',
      error: rejected.length
        ? new Error(`${rejected.length} UI update(s) could not be shown`, {
            cause: rejected,
          })
        : undefined,
      rejected,
    };
  });
}

/**
 * Standard UI for CopilotKit Angular: what CopilotKit React and Vue do on their own. A Standard UI
 * session reads the `standard-ui` activities of every run into the generative UI manager, and the
 * chat draws them. Add it after `provideGenerativeUI`.
 */
export function provideStandardUi(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideEnvironmentInitializer(() => {
      registerRenderActivityMessage({
        activityType: STANDARD_UI,
        content: contentSchema,
        component: StandardUiActivity,
      });
      const { core } = inject(CopilotKit);
      const runtime = inject(GENERATIVE_UI_RUNTIME);
      const session = createStandardUISession({
        copilotkit: core,
        manager: runtime.manager,
        ui: runtime.ui,
      });
      const subscription = core.subscribe({
        onAgentRunStarted: ({ agent }) => session.attach(agent),
      });
      inject(DestroyRef).onDestroy(() => {
        subscription.unsubscribe();
        session.dispose();
      });
    }),
  ]);
}
