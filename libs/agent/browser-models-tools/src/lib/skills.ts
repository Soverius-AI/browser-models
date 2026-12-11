import type { LocalTool, LocalToolSource, ToolPrepare } from './tools.ts';

/** Instructions the model reads when a task needs them, for example how to draw a chart. */
export interface Skill {
  /** The name of its tool: short and unique, for example "charts". */
  readonly name: string;
  /** When to read it, in one line. Until the model reads the skill, this is all it sees. */
  readonly description: string;
  /** What the model reads. */
  readonly instructions: string;
  /**
   * The code the instructions rely on, added to the calls that use it: for example a `chart()`
   * function added to a page, so the model only writes the call with its data.
   */
  readonly prepare?: readonly ToolPrepare[];
}

/**
 * Skills the model reads on demand. Each skill is a tool without arguments, named after the
 * skill: the system prompt lists only its name and description, and calling it returns the
 * instructions. A small model follows a long system prompt badly: this way the prompt stays
 * short, and the instructions arrive right where they are used.
 *
 * ```ts
 * const skills = new Skills([
 *   { name: 'charts', description: 'Read before you draw a chart.', instructions: '…' },
 * ]);
 * new ToolCalling({ localTools: [skills] });
 * ```
 */
export class Skills implements LocalToolSource {
  readonly #tools: readonly LocalTool[];

  constructor(skills: readonly Skill[]) {
    this.#tools = skills.map(skillTool);
  }

  /** A tool per skill. */
  async tools(): Promise<readonly LocalTool[]> {
    return this.#tools;
  }
}

/** The tool of a skill: no arguments, and its instructions as the result. */
export function skillTool(skill: Skill): LocalTool<Record<string, never>> {
  return {
    name: skill.name,
    description: `${skill.description} Returns the instructions: call it first, then follow them.`,
    parameters: { type: 'object', properties: {} },
    execute: async () => skill.instructions,
    ...(skill.prepare ? { prepare: skill.prepare } : {}),
  };
}
