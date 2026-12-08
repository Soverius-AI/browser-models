import { useFrontendTool } from '@copilotkit/react-core/v2';
import { DemoTools } from '@soverius-ai/example-shared';

/**
 * Registers `change_background`, the frontend tool example of the CopilotKit Angular docs, so
 * that every example offers the same tools.
 */
export function BackgroundTool({
  onChange,
}: {
  readonly onChange: (background: string) => void;
}) {
  useFrontendTool(
    {
      ...DemoTools.background,
      handler: async (args) => {
        const background = DemoTools.gradient(args);
        onChange(background);
        return { background };
      },
    },
    [onChange],
  );

  return null;
}
