import { ToolCallStatus, useFrontendTool } from '@copilotkit/react-core/v2';
import { DemoTools } from '@soverius-ai/example-shared';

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
      render: ({ args, status }) =>
        status === ToolCallStatus.InProgress ? (
          <p data-testid="incident">Loading incident {args.id}…</p>
        ) : (
          <article data-testid="incident">
            <strong>{args.id}</strong> <span>{args.severity}</span>
          </article>
        ),
    },
    [],
  );

  return null;
}
