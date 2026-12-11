// From the CopilotKit Angular docs, "Let the agent display one of your components":
// https://docs.copilotkit.ai/angular/guides/frontend-tools-generative-ui
import { Component, computed, input } from "@angular/core";
import { AngularToolCall, ToolRenderer } from "@copilotkit/angular";
import { incidentBars, incidentLook } from "@soverius-ai/example-shared";

type IncidentArgs = { id: string; severity: string };

@Component({
  selector: "app-incident-card",
  standalone: true,
  // Not in the docs: the card's look. The docs show the id and severity as plain text.
  template: `
    @let call = toolCall();
    @if (call.status === "in-progress") {
      <!-- The docs show "Loading incident…". The id so far is added to show the arguments streaming. -->
      <p class="my-2 animate-pulse text-sm opacity-70">Loading incident {{ call.args.id }}…</p>
    } @else {
      @let shown = look();
      <article class="card card-border my-2 w-full max-w-sm bg-base-100 shadow-sm">
        <div class="card-body gap-3 p-4">
          <div class="flex items-center gap-3">
            <span class="grid size-11 shrink-0 place-items-center rounded-full text-xl {{ shown.accent }}" aria-hidden="true">{{ shown.icon }}</span>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-medium uppercase tracking-wide opacity-60">Incident</div>
              <strong class="block truncate font-mono text-base">{{ call.args.id }}</strong>
            </div>
            <span class="{{ shown.badge }} shrink-0 px-2.5 font-semibold uppercase">{{ call.args.severity }}</span>
          </div>
          <div class="flex gap-1 {{ shown.accent }} bg-transparent" aria-hidden="true">
            @for (bar of bars(); track $index) {
              <span [class]="bar"></span>
            }
          </div>
          <div class="text-sm"><strong>{{ shown.label }}.</strong><span class="opacity-75"> {{ shown.note }}</span></div>
        </div>
      </article>
    }
  `,
})
export class IncidentCardComponent implements ToolRenderer<IncidentArgs> {
  readonly toolCall = input.required<AngularToolCall<IncidentArgs>>();
  protected readonly look = computed(() => incidentLook(this.toolCall().args.severity));
  protected readonly bars = computed(() => incidentBars(this.look()));
}
