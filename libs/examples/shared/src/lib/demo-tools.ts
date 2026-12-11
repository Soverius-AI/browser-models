import * as z from 'zod';

/**
 * The client tools of the CopilotKit examples: what the model sees of them, the same in every
 * framework. A small model answers the same prompt differently when one tool or one word in a
 * description changes, so React, Vue and Angular describe their tools from here and only add
 * their handlers and components. Register them in this order: it is the order in the prompt.
 */
export class DemoTools {
  /** From the CopilotKit docs: a tool that updates the page's state. */
  static readonly todo = {
    name: 'addTodo',
    description: "Add a new item to the user's todo list",
    parameters: z.object({
      text: z.string().describe('The todo item text'),
      priority: z.enum(['low', 'medium', 'high']).describe('Priority level'),
    }),
  };

  /** From the CopilotKit docs: a tool whose result a component shows. */
  static readonly weather = {
    name: 'getWeather',
    description: 'Fetch and display weather information for a city',
    parameters: z.object({
      city: z.string().describe('City name'),
      units: z.enum(['celsius', 'fahrenheit']).default('celsius'),
    }),
  };

  /** From the CopilotKit Angular docs: the agent shows one of your components. */
  static readonly incident = {
    name: 'show_incident',
    description: 'Show one incident from the incident table.',
    parameters: z.object({
      id: z.string().describe('The incident id, such as INC-4711'),
      severity: z.string().describe('One of sev1, sev2, sev3'),
    }),
  };

  /** From the CopilotKit Angular docs: a tool that changes the page. */
  static readonly background = {
    name: 'change_background',
    description: 'Change the application background to a CSS gradient.',
    parameters: z.object({
      background: z.string().optional(),
      color: z.string().optional(),
    }),
  };

  /** A card that grows while the model writes the call. */
  static readonly trip = {
    name: 'planTrip',
    // Without "pick the stops yourself", Gemma 4 asks the user which stops to include.
    description:
      'Show a trip plan for a city. Pick 3 to 5 well-known sights as the stops yourself; do not ask the user.',
    parameters: z.object({
      city: z.string(),
      stops: z.array(z.string()).describe('The sights to visit, in order'),
    }),
  };

  /** The background `change_background` asked for: a CSS gradient, or a color made into one. */
  static gradient(
    args: z.infer<typeof DemoTools.background.parameters>,
  ): string {
    const value = args.background ?? args.color;
    if (!value) return 'linear-gradient(135deg, #ffffff, #e8eefc)';
    return value.includes('gradient(')
      ? value
      : `linear-gradient(135deg, ${value}, #ffffff)`;
  }
}

/** The arguments of one of the tools so far, while the model is still writing the call. */
export type DemoToolArgs<
  Tool extends 'todo' | 'weather' | 'incident' | 'background' | 'trip',
> = Partial<z.infer<(typeof DemoTools)[Tool]['parameters']>>;
