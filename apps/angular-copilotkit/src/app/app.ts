import {
  CUSTOM_ELEMENTS_SCHEMA,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { CopilotChat } from '@copilotkit/angular';
import { injectBrowserModels } from '@soverius-ai/browser-models-angular';
import { context7, contextMeter, express } from './agent';
import { registerDocsExamples } from './copilotkit-docs/register-docs-examples';
import { ModelsPanel } from './models-panel';
import { registerTripPlan } from './trip-plan';
import {
  ContextMeter,
  ExpressExample,
  modelLabel,
  statusBadge,
} from '@soverius-ai/example-shared';

@Component({
  selector: 'app-root',
  imports: [CopilotChat, ModelsPanel],
  // For the workbench of the A2UI Express example, a custom element shared by all examples.
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './app.html',
})
export class App {
  protected readonly browserModels = injectBrowserModels();
  protected readonly background = signal('');
  protected readonly todos = signal<readonly string[]>([]);
  protected readonly contextUse = signal(contextMeter.getState());

  constructor() {
    inject(DestroyRef).onDestroy(
      contextMeter.subscribe(() =>
        this.contextUse.set(contextMeter.getState()),
      ),
    );
    // An Express run offers the model no tools.
    if (express) return;
    registerDocsExamples(this.todos, this.background);
    registerTripPlan();
  }

  protected readonly context7 = context7;
  protected readonly express = express;
  protected readonly expressUrl = ExpressExample.url;
  protected readonly label = modelLabel;
  protected readonly badge = statusBadge;
  protected readonly contextText = ContextMeter.text;
  protected readonly contextBadge = ContextMeter.badge;

  protected onModelChange(event: Event): void {
    void this.browserModels.selectModel(
      (event.target as HTMLSelectElement).value,
    );
  }
}
