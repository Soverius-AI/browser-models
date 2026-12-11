import { ToolCallStatus, useFrontendTool } from '@copilotkit/react-core';
import {
  DemoTools,
  incidentBars,
  incidentLook,
} from '@soverius-ai/example-shared';

/**
 * Registers `show_incident`, the generative UI example of the CopilotKit Angular docs, so that
 * every example offers the same tools. While the model writes the call, the card shows the id
 * so far.
 */
export function IncidentCard() {
  useFrontendTool(
    {
      ...DemoTools.incident,
      handler: async ({ id, severity }) => `Showing ${id} (${severity})`,
      render: ({ args, status }) => {
        if (status === ToolCallStatus.InProgress)
          return (
            <p
              data-testid="incident"
              className="my-2 animate-pulse text-sm opacity-70"
            >
              Loading incident {args.id}…
            </p>
          );
        const look = incidentLook(args.severity);
        return (
          <article
            data-testid="incident"
            className="card card-border my-2 w-full max-w-sm bg-base-100 shadow-sm"
          >
            <div className="card-body gap-3 p-4">
              <div className="flex items-center gap-3">
                <span
                  className={`grid size-11 shrink-0 place-items-center rounded-full text-xl ${look.accent}`}
                  aria-hidden="true"
                >
                  {look.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium uppercase tracking-wide opacity-60">
                    Incident
                  </div>
                  <strong className="block truncate font-mono text-base">
                    {args.id}
                  </strong>
                </div>
                <span
                  className={`${look.badge} shrink-0 px-2.5 font-semibold uppercase`}
                >
                  {args.severity}
                </span>
              </div>
              <div
                className={`flex gap-1 bg-transparent ${look.accent}`}
                aria-hidden="true"
              >
                {incidentBars(look).map((bar, index) => (
                  <span key={index} className={bar} />
                ))}
              </div>
              <div className="text-sm">
                <strong>{look.label}.</strong>{' '}
                <span className="opacity-75">{look.note}</span>
              </div>
            </div>
          </article>
        );
      },
    },
    [],
  );

  return null;
}
