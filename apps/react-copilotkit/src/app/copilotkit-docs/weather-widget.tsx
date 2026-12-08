// From the CopilotKit docs, useFrontendTool, "Tool with a custom render component":
// https://docs.copilotkit.ai/reference/hooks/useFrontendTool
// Changed: the name, description and parameters are the shared ones of every example.
import { ToolCallStatus, useFrontendTool } from "@copilotkit/react-core/v2";
import { DemoTools } from "@soverius-ai/example-shared";

export function WeatherWidget() {
  useFrontendTool(
    {
      ...DemoTools.weather,
      // The docs fetch `/api/weather`. This example has no backend, so it answers locally.
      handler: async ({ city, units }) => {
        return JSON.stringify({ city, temperature: 21, units, conditions: "Sunny" });
      },
      render: ({ args, status, result }) => {
        if (status === ToolCallStatus.InProgress) {
          return (
            <div className="animate-pulse">
              Fetching weather for {args.city}...
            </div>
          );
        }
        if (status === ToolCallStatus.Complete && result) {
          const data = JSON.parse(result);
          return (
            <div className="p-4 border rounded">
              <h3>{data.city}</h3>
              <p>
                {data.temperature}&deg; {data.units}
              </p>
              <p>{data.conditions}</p>
            </div>
          );
        }
        return null;
      },
    },
    [],
  );

  return null;
}
