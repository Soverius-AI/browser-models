import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CopilotChat } from '@copilotkit/angular';
import { injectBrowserModels } from '@soverius-ai/browser-models-angular';
import { context7, contextMeter } from './agent';
import { registerDocsExamples } from './copilotkit-docs/register-docs-examples';
import { ModelsPanel } from './models-panel';
import { registerTripPlan } from './trip-plan';
import {
  ContextMeter,
  modelLabel,
  statusBadge,
} from '@soverius-ai/example-shared';

@Component({
  selector: 'app-root',
  imports: [CopilotChat, ModelsPanel],
  templateUrl: './app.html',
})
export class App {
  protected readonly browserModels = injectBrowserModels();
  protected readonly background = signal('');
  protected readonly todos = signal<readonly string[]>([]);
  protected readonly contextUse = signal(contextMeter.getState());

  constructor() {
    registerDocsExamples(this.todos, this.background);
    registerTripPlan();
    inject(DestroyRef).onDestroy(
      contextMeter.subscribe(() =>
        this.contextUse.set(contextMeter.getState()),
      ),
    );
  }

  protected readonly context7 = context7;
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
