// From the CopilotKit docs, useFrontendTool, "Basic tool that updates UI state":
// https://docs.copilotkit.ai/reference/hooks/useFrontendTool
// Changed: the name, description and parameters are the shared ones of every example.
import { useState } from "react";
import { useFrontendTool } from "@copilotkit/react-core/v2";
import { DemoTools } from "@soverius-ai/example-shared";

export function TodoManager() {
  const [todos, setTodos] = useState<string[]>([]);

  useFrontendTool(
    {
      ...DemoTools.todo,
      handler: async ({ text, priority }) => {
        setTodos((prev) => [...prev, text]);
        return `Added "${text}" with ${priority} priority`;
      },
    },
    [],
  );

  return (
    <ul>
      {todos.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ul>
  );
}
