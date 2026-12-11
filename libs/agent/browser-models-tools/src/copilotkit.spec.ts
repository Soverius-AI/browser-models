import {
  AbstractAgent,
  EventType,
  type BaseEvent,
  type RunAgentInput,
} from '@ag-ui/client';
import { from, lastValueFrom, map, toArray, type Observable } from 'rxjs';
import { OpenGenerativeUi } from './copilotkit.ts';

const page = {
  initialHeight: 200,
  css: 'h1 { color: red; }',
  html: '<h1>Hello</h1><p>World</p>',
  jsFunctions: 'function init() {}',
  jsExpressions: ['init()', 'done()'],
};

/** An agent that records its input and replays a list of events. */
class Scripted extends AbstractAgent {
  seen: RunAgentInput | undefined;
  constructor(private readonly events: BaseEvent[]) {
    super();
  }
  run(input: RunAgentInput): Observable<BaseEvent> {
    this.seen = input;
    return from(this.events);
  }
}

/** A tool call whose arguments arrive in pieces of `size` characters. */
function toolCall(name: string, args: object, size: number): BaseEvent[] {
  const json = JSON.stringify(args);
  const deltas = json.match(new RegExp(`.{1,${size}}`, 'gs')) ?? [];
  return [
    {
      type: EventType.TOOL_CALL_START,
      toolCallId: 'call-1',
      toolCallName: name,
    },
    ...deltas.map((delta) => ({
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: 'call-1',
      delta,
    })),
    { type: EventType.TOOL_CALL_END, toolCallId: 'call-1' },
  ] as BaseEvent[];
}

/** The events the middleware passes on, each with the time it did, on fake timers. */
async function runTimed(
  events: BaseEvent[],
): Promise<{ event: BaseEvent; at: number }[]> {
  const input = { threadId: 't', runId: 'r', messages: [], tools: [] };
  vi.useFakeTimers({ now: 0 });
  try {
    const all = lastValueFrom(
      new OpenGenerativeUi()
        .run(input as unknown as RunAgentInput, new Scripted(events))
        .pipe(
          map((event) => ({ event, at: Date.now() })),
          toArray(),
        ),
    );
    await vi.runAllTimersAsync();
    return await all;
  } finally {
    vi.useRealTimers();
  }
}

async function run(events: BaseEvent[]): Promise<BaseEvent[]> {
  return (await runTimed(events)).map(({ event }) => event);
}

interface Activity {
  readonly type: EventType;
  readonly messageId: string;
  readonly activityType: string;
  readonly content: {
    readonly initialHeight?: number;
    readonly generating: boolean;
    readonly css?: string;
    readonly cssComplete?: boolean;
    readonly html?: string[];
    readonly htmlComplete?: boolean;
    readonly jsFunctionsComplete?: boolean;
    readonly jsExpressions?: string[];
    readonly jsExpressionsComplete?: boolean;
  };
}

function activities(events: BaseEvent[]): Activity[] {
  return events.filter(
    (event) => event.type === EventType.ACTIVITY_SNAPSHOT,
  ) as unknown as Activity[];
}

describe('OpenGenerativeUi', () => {
  it('opens the sandbox activity before the tool call and closes it with the result', async () => {
    const events = await run(toolCall('generateSandboxedUi', page, 12));
    const all = activities(events);

    expect(events[0]?.type).toBe(EventType.ACTIVITY_SNAPSHOT);
    expect(events[1]?.type).toBe(EventType.TOOL_CALL_START);
    expect(all[0]).toMatchObject({
      messageId: 'call-1-activity',
      activityType: 'open-generative-ui',
      content: { generating: true },
    });
    expect(all.at(-1)?.content).toEqual({
      initialHeight: 200,
      generating: false,
      // The page's CSS, and a rule that lets it scroll when it grows past its frame later.
      css: `${page.css}\n:root:root, body:not(:root) { overflow: auto !important; }`,
      cssComplete: true,
      html: expect.any(Array),
      htmlComplete: true,
      jsFunctions: page.jsFunctions,
      jsFunctionsComplete: true,
      jsExpressions: page.jsExpressions,
      jsExpressionsComplete: true,
    });
    expect(all.at(-1)?.content.html?.join('')).toBe(page.html);
  });

  it.each([
    [4_839_845, 800],
    [0, 40],
    [320.6, 321],
  ])(
    'keeps the initial height %s of the sandbox in bounds: %s',
    async (written, shown) => {
      const all = activities(
        await run(
          toolCall(
            'generateSandboxedUi',
            { ...page, initialHeight: written },
            12,
          ),
        ),
      );

      expect(all.at(-1)?.content.initialHeight).toBe(shown);
    },
  );

  it('reports the HTML piece by piece while the model writes it', async () => {
    const long = { ...page, html: '<p>A row of the page.</p>'.repeat(80) };
    const all = activities(
      await run(toolCall('generateSandboxedUi', long, 12)),
    );
    const writingHtml = all.filter(
      ({ content }) => content.html && !content.htmlComplete,
    );

    expect(writingHtml.length).toBeGreaterThan(1);
    // The CSS is finished before any HTML shows, and the pieces only ever grow.
    expect(writingHtml.every(({ content }) => content.cssComplete)).toBe(true);
    const lengths = writingHtml.map(
      ({ content }) => content.html?.join('').length ?? 0,
    );
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
    expect(
      long.html.startsWith(writingHtml[0]?.content.html?.join('') ?? '-'),
    ).toBe(true);
  });

  it('sends an update per visible change, not per token', async () => {
    const long = { ...page, html: '<p>A row of the page.</p>'.repeat(80) };
    const events = await run(toolCall('generateSandboxedUi', long, 4));
    const deltas = events.filter(
      ({ type }) => type === EventType.TOOL_CALL_ARGS,
    ).length;

    // 2,000 characters of HTML in pieces of 400, plus one update per parameter.
    expect(deltas).toBeGreaterThan(500);
    expect(activities(events).length).toBeLessThan(20);
  });

  it('runs the scripts only once the agent has checked the call', async () => {
    const all = activities(await run(toolCall('generateSandboxedUi', page, 5)));
    // The last two are sent at the end of the call: complete, then done.
    const streaming = all.slice(0, -2).map(({ content }) => content);

    for (const content of streaming) {
      expect(content).not.toHaveProperty('jsFunctions');
      expect(content).not.toHaveProperty('jsExpressions');
    }
    for (const { content } of all.slice(-2)) {
      expect(content).toMatchObject({
        jsFunctions: page.jsFunctions,
        jsExpressions: page.jsExpressions,
      });
    }
  });

  it('ends a call that arrives whole only once CopilotKit had time to start its sandbox', async () => {
    const events = await runTimed(
      toolCall('generateSandboxedUi', page, 10_000),
    );
    const [whole, ended] = events
      .filter(({ event }) => event.type === EventType.ACTIVITY_SNAPSHOT)
      .slice(-2);

    // The renderer starts the sandbox for the whole page, and measures it when it has ended.
    expect(whole).toMatchObject({
      at: 0,
      event: {
        content: {
          generating: true,
          htmlComplete: true,
          jsExpressionsComplete: true,
        },
      },
    });
    expect(ended).toMatchObject({
      at: 1000,
      event: { content: { generating: false } },
    });
    expect(events.at(-1)).toMatchObject({
      at: 1000,
      event: { type: EventType.TOOL_CALL_END },
    });
  });

  it('gives the model a short description of the sandbox tool', async () => {
    const tool = (name: string, description: string) => ({
      name,
      description,
      parameters: {},
    });
    const agent = new Scripted([]);
    await lastValueFrom(
      new OpenGenerativeUi()
        .run(
          {
            threadId: 't',
            runId: 'r',
            messages: [],
            tools: [
              tool(
                'generateSandboxedUi',
                'PARAMETER ORDER IS CRITICAL — generate parameters in exactly this order',
              ),
              tool('getWeather', 'Gets the weather.'),
            ],
            context: [],
            state: {},
            forwardedProps: {},
          },
          agent,
        )
        .pipe(toArray()),
    );

    const [sandbox, weather] = agent.seen?.tools ?? [];
    expect(sandbox?.description).toMatch(/^Shows a small web page you write/);
    expect(sandbox?.description).not.toContain('PARAMETER ORDER');
    expect(weather?.description).toBe('Gets the weather.');
  });

  it('leaves other tool calls and events alone', async () => {
    const events = [
      { type: EventType.RUN_STARTED, threadId: 't', runId: 'r' },
      ...toolCall('getWeather', { city: 'Vienna' }, 8),
      { type: EventType.RUN_FINISHED, threadId: 't', runId: 'r' },
    ] as BaseEvent[];

    expect(await run(events)).toEqual(events);
  });

  it('shows the repaired page when the agent corrects a streamed call', async () => {
    const [start, ...rest] = toolCall(
      'generateSandboxedUi',
      { ...page, html: '<h1>Hel' },
      400,
    );
    const end = rest.at(-1);
    const correction = {
      type: EventType.MESSAGES_SNAPSHOT,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          toolCalls: [
            {
              id: 'call-1',
              type: 'function',
              function: {
                name: 'generateSandboxedUi',
                arguments: JSON.stringify({
                  ...page,
                  css: 'h1 { color: blue; }',
                }),
              },
            },
          ],
        },
      ],
    };
    const events = await run([
      start,
      ...rest.slice(0, -1),
      correction,
      end,
    ] as BaseEvent[]);

    const last = activities(events).at(-1)?.content;
    expect(last).toMatchObject({
      generating: false,
      css: expect.stringMatching(/^h1 \{ color: blue; \}\n/),
      jsExpressions: page.jsExpressions,
    });
    expect(last?.html?.join('')).toBe(page.html);
  });

  it('does not run the script of a call the agent takes back, such as one cut off', async () => {
    // The model stopped in the middle of jsFunctions: the agent removes the call with a
    // snapshot without it, then ends it.
    const cut = JSON.stringify(page).slice(
      0,
      JSON.stringify(page).indexOf('{}'),
    );
    const deltas = cut.match(/.{1,12}/gs) ?? [];
    const events = await run([
      {
        type: EventType.TOOL_CALL_START,
        toolCallId: 'call-1',
        toolCallName: 'generateSandboxedUi',
      },
      ...deltas.map((delta) => ({
        type: EventType.TOOL_CALL_ARGS,
        toolCallId: 'call-1',
        delta,
      })),
      { type: EventType.MESSAGES_SNAPSHOT, messages: [] },
      { type: EventType.TOOL_CALL_END, toolCallId: 'call-1' },
    ] as BaseEvent[]);

    const last = activities(events).at(-1)?.content;
    expect(last).toMatchObject({ generating: false, htmlComplete: true });
    expect(last?.html?.join('')).toBe(page.html);
    expect(last).not.toHaveProperty('jsFunctions');
    expect(last).not.toHaveProperty('jsExpressions');
  });
});
