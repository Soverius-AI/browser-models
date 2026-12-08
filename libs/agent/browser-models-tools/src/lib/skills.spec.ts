import { Skills } from './skills.ts';
import type { ToolPrepare } from './tools.ts';

const charts = {
  name: 'charts',
  description: 'Read before you draw a chart.',
  instructions: 'Draw on a <canvas>.',
};
const forms = {
  name: 'forms',
  description: 'Read before you build a form.',
  instructions: 'Label every input.',
};

describe('Skills', () => {
  it('offers a tool per skill that describes it, without its instructions', async () => {
    const [tool, other] = await new Skills([charts, forms]).tools();

    expect(tool).toMatchObject({
      name: 'charts',
      description:
        'Read before you draw a chart. Returns the instructions: call it first, then follow them.',
      parameters: { type: 'object', properties: {} },
    });
    expect(tool?.description).not.toContain(charts.instructions);
    expect(other?.name).toBe('forms');
  });

  it('returns the instructions when the model calls the skill', async () => {
    const [tool] = await new Skills([charts]).tools();

    expect(await tool?.execute({}, new AbortController().signal)).toBe(
      charts.instructions,
    );
  });

  it('brings the code its instructions rely on to the calls that use it', async () => {
    const prepare: ToolPrepare[] = [
      { tool: 'generateSandboxedUi', prepare: (args) => args },
    ];
    const [tool] = await new Skills([{ ...charts, prepare }]).tools();

    expect(tool?.prepare).toBe(prepare);
  });

  it('offers no tool without skills', async () => {
    expect(await new Skills([]).tools()).toEqual([]);
  });
});
