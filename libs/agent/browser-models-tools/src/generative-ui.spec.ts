import {
  AbstractAgent,
  EventType,
  type BaseEvent,
  type Message,
  type RunAgentInput,
} from '@ag-ui/client';
import {
  GenerativeUISurfaceManager,
  buildGenerativeUIEnvelope,
  createGenerativeUIDispatcher,
  envelopeOptionsFor,
} from '@copilotkit/core/generative-ui';
import { createGenerativeUI } from '@copilotkit/shared/generative-ui';
import { from, lastValueFrom, toArray, type Observable } from 'rxjs';
import { z } from 'zod';
import { GenerativeUi, type GenerativeUiOptions } from './copilotkit.ts';

// The client's side, as CopilotKit builds it: a catalog with one component, and the envelope
// every run carries in `forwardedProps.copilotkit.ui`.
const map = {
  component: () => null,
  description: 'A map with markers.',
  props: z.object({
    markers: z
      .array(z.object({ label: z.string(), lat: z.number(), lng: z.number() }))
      .optional(),
    zoom: z.number().optional(),
  }),
};

const places = createGenerativeUI({
  id: 'test/places@1',
  components: { Map: map },
});

// The same with a layout component, for calls that nest components.
const layout = createGenerativeUI({
  id: 'test/layout@1',
  components: {
    Map: map,
    Column: {
      component: () => null,
      description: 'Shows its children one below the other.',
      props: z.object({ children: z.array(z.string()) }),
    },
  },
});

type Transport = 'tool' | 'markdown';

function envelope(
  transport: Transport = 'tool',
  catalog: typeof places = places,
): unknown {
  const runtime = {
    ui: catalog,
    manager: new GenerativeUISurfaceManager(catalog, {}),
    dispatcher: createGenerativeUIDispatcher({
      // The catalog declares no functions.
      getDeclared: () => new Map(),
    }),
  };
  return buildGenerativeUIEnvelope(
    runtime,
    't',
    envelopeOptionsFor({ transport }),
  );
}

function input(
  forwardedProps: unknown,
  messages: Message[] = [],
): RunAgentInput {
  return {
    threadId: 't',
    runId: 'r',
    messages,
    tools: [
      {
        name: 'setBackground',
        description: 'Sets the background.',
        parameters: {},
      },
    ],
    context: [],
    state: {},
    forwardedProps,
  };
}

const withUi = (transport?: Transport, catalog?: typeof places) => ({
  copilotkit: { ui: envelope(transport, catalog) },
});

/** An agent that records its input and replays a list of events. */
class Scripted extends AbstractAgent {
  seen: RunAgentInput | undefined;
  constructor(private readonly events: BaseEvent[]) {
    super();
  }
  run(runInput: RunAgentInput): Observable<BaseEvent> {
    this.seen = runInput;
    return from(this.events);
  }
}

async function run(
  middleware: GenerativeUi,
  runInput: RunAgentInput,
  events: BaseEvent[],
): Promise<{ events: BaseEvent[]; seen: RunAgentInput | undefined }> {
  const agent = new Scripted(events);
  const out = await lastValueFrom(
    middleware.run(runInput, agent).pipe(toArray()),
  );
  return { events: out, seen: agent.seen };
}

const vienna = {
  messages: [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: 'test/places@1',
        components: [
          {
            id: 'root',
            component: 'Map',
            markers: [{ label: 'Vienna', lat: 48.2, lng: 16.37 }],
          },
        ],
      },
    },
  ],
};

const started = { type: EventType.RUN_STARTED, threadId: 't', runId: 'r' };
const finished = { type: EventType.RUN_FINISHED, threadId: 't', runId: 'r' };

/** A `render_ui` call whose arguments stream in two pieces. */
function renderCall(args: string, id = 'c1'): BaseEvent[] {
  return [
    {
      type: EventType.TOOL_CALL_START,
      toolCallId: id,
      toolCallName: 'render_ui',
    },
    {
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: id,
      delta: args.slice(0, 30),
    },
    { type: EventType.TOOL_CALL_ARGS, toolCallId: id, delta: args.slice(30) },
  ] as BaseEvent[];
}

const end = (id = 'c1') =>
  ({ type: EventType.TOOL_CALL_END, toolCallId: id }) as BaseEvent;

/** A snapshot that holds the call with these arguments. */
function snapshot(args: string | undefined, id = 'c1'): BaseEvent {
  const messages: Message[] = [
    { id: 'u1', role: 'user', content: 'Show Vienna' },
  ];
  if (args !== undefined)
    messages.push({
      id: 'a1',
      role: 'assistant',
      toolCalls: [
        {
          id,
          type: 'function',
          function: { name: 'render_ui', arguments: args },
        },
      ],
    });
  return { type: EventType.MESSAGES_SNAPSHOT, messages } as BaseEvent;
}

type Activity = BaseEvent & {
  messageId: string;
  activityType: string;
  content?: Record<string, unknown>;
  patch?: { path: string; value: unknown }[];
};

const activities = (events: BaseEvent[]) =>
  events.filter(
    (event): event is Activity =>
      event.type === EventType.ACTIVITY_SNAPSHOT ||
      event.type === EventType.ACTIVITY_DELTA,
  );

/** The tool results the middleware added, parsed. */
const results = (events: BaseEvent[]) =>
  events
    .filter((event) => event.type === EventType.TOOL_CALL_RESULT)
    .map((event) =>
      JSON.parse((event as BaseEvent & { content: string }).content),
    );

/** The marker labels the surface's document holds. */
function drawnMarkers(events: BaseEvent[], id = 'root'): unknown {
  const components = activities(events)
    .flatMap(({ patch }) => patch ?? [])
    .find(({ path }) => path === '/document/components')?.value as
    Record<string, { props: { markers?: { label: string }[] } }> | undefined;
  return components?.[id]?.props.markers?.map(({ label }) => label);
}

describe('GenerativeUi', () => {
  it('leaves a run without generative UI as it is', async () => {
    const runInput = input(undefined);
    const events = [
      started,
      ...renderCall(JSON.stringify(vienna)),
      end(),
      finished,
    ] as BaseEvent[];
    const { events: out, seen } = await run(
      new GenerativeUi(),
      runInput,
      events,
    );

    expect(seen).toBe(runInput);
    expect(out).toEqual(events);
  });

  it('gives the model render_ui and the guide, next to the tools of the page', async () => {
    const { seen } = await run(new GenerativeUi(), input(withUi()), [
      started,
      finished,
    ] as BaseEvent[]);

    expect(seen?.tools.map(({ name }) => name)).toEqual([
      'setBackground',
      'render_ui',
    ]);
    // Only the top level: the full schema of a catalog is too large for a model.
    expect(seen?.tools[1]?.parameters).toEqual({
      type: 'object',
      description: expect.stringContaining('test/places@1'),
      properties: { messages: { type: 'array', items: {} } },
      required: ['messages'],
    });
    const guide = seen?.context.at(-1)?.value ?? '';
    expect(guide).toContain('A2UI');
    expect(guide).toContain('Map(');
    // CopilotKit's guide writes `markers?: object[]`; the model needs the fields.
    expect(guide).toContain(
      '- Map.markers items: { label: string, lat: number, lng: number }',
    );
  });

  it('names the style props once, not on every component', async () => {
    const box = {
      component: () => null,
      description: 'A flex container.',
      props: z.object({
        children: z.array(z.string()).optional(),
        direction: z.enum(['col', 'row']).optional(),
        gap: z.number().optional(),
        borderColor: z.enum(['default', 'subtle', 'strong']).optional(),
      }),
    };
    const styled = createGenerativeUI({
      id: 'test/styled@1',
      components: { Map: map, Box: box, Row: box },
    });
    const { seen } = await run(
      new GenerativeUi(),
      input(withUi('tool', styled)),
      [started, finished] as BaseEvent[],
    );

    const guide = seen?.context.at(-1)?.value ?? '';
    expect(guide).toContain(
      '### Components\nLayout components also take optional style props: gap, borderColor.',
    );
    expect(guide).toContain(
      '- Box(children?: string[], direction?: "col" | "row"). A flex container.',
    );
    expect(guide).not.toContain('"subtle"');
  });

  it('points the model to render_ui over generateSandboxedUi when the page offers both', async () => {
    const sandbox = {
      name: 'generateSandboxedUi',
      description: 'Generate sandboxed UI.',
      parameters: {},
    };
    const seenWith = async (runInput: RunAgentInput) =>
      (
        await run(new GenerativeUi(), runInput, [
          started,
          finished,
        ] as BaseEvent[])
      ).seen;
    const both = input(withUi());
    const seen = await seenWith({ ...both, tools: [...both.tools, sandbox] });
    const description = (name: string) =>
      seen?.tools.find((tool) => tool.name === name)?.description;

    // The first of two tools that show UI is the one a small model takes.
    expect(seen?.tools.map(({ name }) => name)).toEqual([
      'setBackground',
      'render_ui',
      'generateSandboxedUi',
    ]);
    // A model picks a tool by its description.
    expect(description('render_ui')).toMatch(/Components: Map\.$/);
    expect(description('generateSandboxedUi')).toMatch(
      /^Only for UI that render_ui cannot build .*never for a map or a chart\. Generate sandboxed UI\.$/,
    );
    expect(seen?.context.at(-1)?.value).toMatch(
      /call render_ui, not generateSandboxedUi/,
    );
    // Without the sandbox tool the guide does not name it.
    expect((await seenWith(both))?.context.at(-1)?.value).not.toContain(
      'generateSandboxedUi',
    );
  });

  it('draws a render_ui call as a surface, with its result, once the call ends', async () => {
    const events = [
      started,
      ...renderCall(JSON.stringify(vienna)),
      end(),
      finished,
    ] as BaseEvent[];
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi()),
      events,
    );

    // The client gets every event of the agent, in order.
    expect(out.filter((event) => events.includes(event))).toEqual(events);
    // Nothing is drawn while the call streams: the agent may still repair it.
    const endIndex = out.indexOf(events[4] as BaseEvent);
    const firstActivity = out.findIndex(
      (event) => activities([event]).length > 0,
    );
    expect(firstActivity).toBeGreaterThan(out.indexOf(events[3] as BaseEvent));

    expect(activities(out)[0]).toMatchObject({
      type: EventType.ACTIVITY_SNAPSHOT,
      activityType: 'standard-ui',
      content: {
        surfaceId: 'c1',
        target: 'chat',
        catalog: { id: 'test/places@1' },
      },
    });
    expect(drawnMarkers(out)).toEqual(['Vienna']);
    expect(results(out)).toEqual([
      { surfaceId: 'c1', status: 'rendered', applied: 1, issues: [] },
    ]);
    expect(
      out.findIndex((event) => event.type === EventType.TOOL_CALL_RESULT),
    ).toBeGreaterThan(endIndex);
  });

  it('draws the repaired call when the agent replaces what streamed', async () => {
    const broken = JSON.stringify(vienna).replace('"Vienna"', '"Vienna');
    const repaired = JSON.stringify(vienna).replace('Vienna', 'Wien');
    const events = [
      started,
      ...renderCall(broken),
      snapshot(repaired),
      end(),
      finished,
    ] as BaseEvent[];
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi()),
      events,
    );

    expect(drawnMarkers(out)).toEqual(['Wien']);
    expect(results(out)).toMatchObject([{ status: 'rendered' }]);
  });

  it('draws a call whose props a model nested in a "props" object, without a version', async () => {
    // Both slips are Gemma 4 E2B's, in the Angular example.
    const nested = {
      messages: [
        {
          createSurface: {
            surfaceId: 's',
            catalogId: 'test/places@1',
            components: [
              {
                id: 'root',
                component: 'Map',
                props: {
                  markers: [{ label: 'Vienna', lat: 48.2, lng: 16.37 }],
                },
              },
            ],
          },
        },
      ],
    };
    const { events: out } = await run(new GenerativeUi(), input(withUi()), [
      started,
      ...renderCall(JSON.stringify(nested)),
      end(),
      finished,
    ] as BaseEvent[]);

    expect(drawnMarkers(out)).toEqual(['Vienna']);
    expect(results(out)).toMatchObject([{ status: 'rendered' }]);
  });

  it('draws a call without a surface id, and without an optional prop the catalog rejects', async () => {
    const call = {
      messages: [
        {
          version: '1.0',
          createSurface: {
            catalogId: 'test/places@1',
            components: [
              {
                id: 'root',
                component: 'Map',
                zoom: 'close',
                markers: [{ label: 'Vienna', lat: 48.2, lng: 16.37 }],
              },
            ],
          },
        },
      ],
    };
    const { events: out } = await run(new GenerativeUi(), input(withUi()), [
      started,
      ...renderCall(JSON.stringify(call)),
      end(),
      finished,
    ] as BaseEvent[]);

    expect(drawnMarkers(out)).toEqual(['Vienna']);
    expect(results(out)).toMatchObject([{ status: 'rendered' }]);
  });

  it('keeps a list prop with an issue: the call fails rather than lose the markers', async () => {
    const call = JSON.stringify(vienna).replace(',"lng":16.37', '');
    const { events: out } = await run(new GenerativeUi(), input(withUi()), [
      started,
      ...renderCall(call),
      end(),
      finished,
    ] as BaseEvent[]);

    expect(drawnMarkers(out)).toBeUndefined();
    expect(results(out)).toMatchObject([{ status: 'failed' }]);
    expect(results(out)[0].issues).toMatchObject([
      { path: [0, 'createSurface', 'components', 0, 'markers'] },
    ]);
  });

  it('moves a component written inside "children" into the list', async () => {
    // Gemma 4 E4B writes the Map inside the Column, not by its id.
    const [map] = vienna.messages[0]?.createSurface.components ?? [];
    const call = JSON.stringify({
      messages: [
        {
          createSurface: {
            catalogId: 'test/layout@1',
            components: [
              {
                id: 'root',
                component: 'Column',
                children: [{ ...map, id: 'map' }],
              },
            ],
          },
        },
      ],
    });
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi('tool', layout)),
      [started, ...renderCall(call), end(), finished] as BaseEvent[],
    );

    expect(drawnMarkers(out, 'map')).toEqual(['Vienna']);
  });

  it('takes a component out of "component": {…}', async () => {
    // Gemma 4 E4B, late in a chat.
    const markers = vienna.messages[0]?.createSurface.components[0]?.markers;
    const call = JSON.stringify({
      messages: [
        {
          createSurface: {
            catalogId: 'test/layout@1',
            components: [
              {
                component: { id: 'root', component: 'Column' },
                children: [
                  { component: { id: 'map', component: 'Map' }, markers },
                ],
              },
            ],
          },
        },
      ],
    });
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi('tool', layout)),
      [started, ...renderCall(call), end(), finished] as BaseEvent[],
    );

    expect(drawnMarkers(out, 'map')).toEqual(['Vienna']);
  });

  it('draws a layout whose brackets close too early, with components and props the catalog lacks', async () => {
    // Gemma 4 E4B, asked for "a layout with all widgets": the root's children close before the
    // last section, the form becomes a message of its own, both use a Card, and a component
    // has an "onClick".
    const markers = vienna.messages[0]?.createSurface.components[0]?.markers;
    const call = JSON.stringify({
      messages: [
        {
          createSurface: {
            catalogId: 'test/layout@1',
            components: [
              { id: 'root', component: 'Column', children: ['intro'] },
              { id: 'intro', component: 'Card', child: 'map' },
              { id: 'map', component: 'Map', markers },
              { id: 'section', component: 'Column', children: ['form'] },
            ],
          },
        },
        { id: 'form', component: 'Card', title: 'Form', children: ['map2'] },
        // A prop the Map lacks, with an object value.
        {
          id: 'map2',
          component: 'Map',
          markers,
          onClick: { event: { name: 'click' } },
        },
      ],
    });
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi('tool', layout)),
      [started, ...renderCall(call), end(), finished] as BaseEvent[],
    );

    expect(results(out)).toMatchObject([{ status: 'rendered' }]);
    expect(
      activities(out)
        .flatMap(({ patch }) => patch ?? [])
        .find(({ path }) => path === '/document/components')?.value,
    ).toMatchObject({
      root: { props: { children: ['intro', 'section'] } },
      intro: { type: 'Column', props: { children: ['map'] } },
      form: { type: 'Column', props: { children: ['map2'] } },
      map2: { type: 'Map' },
    });
  });

  it('reads "componentId" as the id', async () => {
    // Gemma 4 E4B with the whole standard catalog: "componentId", and children without ids.
    const markers = vienna.messages[0]?.createSurface.components[0]?.markers;
    const call = JSON.stringify({
      messages: [
        {
          createSurface: {
            catalogId: 'test/layout@1',
            components: [
              {
                componentId: 'root',
                component: 'Column',
                children: [{ component: 'Map', markers }],
              },
            ],
          },
        },
      ],
    });
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi('tool', layout)),
      [started, ...renderCall(call), end(), finished] as BaseEvent[],
    );

    expect(results(out)).toMatchObject([{ status: 'rendered' }]);
    expect(drawnMarkers(out, 'root_0')).toEqual(['Vienna']);
  });

  it('reads a child named in an object, or a list written as a string, as ids', async () => {
    // Gemma 4 E4B, asked for a sign-up card: "children" of `{ "componentId": … }` objects.
    const markers = vienna.messages[0]?.createSurface.components[0]?.markers;
    const map = (id: string) => ({ id, component: 'Map', markers });
    const call = JSON.stringify({
      messages: [
        {
          createSurface: {
            catalogId: 'test/layout@1',
            components: [
              {
                id: 'root',
                component: 'Column',
                children: [{ componentId: 'a' }, { id: 'side' }],
              },
              { id: 'side', component: 'Column', children: 'b, c' },
              map('a'),
              map('b'),
              map('c'),
            ],
          },
        },
      ],
    });
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi('tool', layout)),
      [started, ...renderCall(call), end(), finished] as BaseEvent[],
    );

    expect(results(out)).toMatchObject([{ status: 'rendered' }]);
    expect(
      activities(out)
        .flatMap(({ patch }) => patch ?? [])
        .find(({ path }) => path === '/document/components')?.value,
    ).toMatchObject({
      root: { props: { children: ['a', 'side'] } },
      side: { props: { children: ['b', 'c'] } },
    });
  });

  it('draws a layout that a model wrote again inside itself', async () => {
    // Gemma 4 E4B, late in a long call: '"children:",' and then the list once more, changed.
    const markers = vienna.messages[0]?.createSurface.components[0]?.markers;
    const map = { id: 'map', component: 'Map', markers };
    const graz = [{ label: 'Graz', lat: 47.07, lng: 15.44 }];
    const call = JSON.stringify({
      messages: [
        {
          createSurface: {
            catalogId: 'test/layout@1',
            components: [
              {
                id: 'root',
                component: 'Column',
                children: [map, 'children:', [{ ...map, markers: graz }]],
              },
            ],
          },
        },
      ],
    });
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi('tool', layout)),
      [started, ...renderCall(call), end(), finished] as BaseEvent[],
    );

    expect(results(out)).toMatchObject([{ status: 'rendered' }]);
    expect(drawnMarkers(out, 'map')).toEqual(['Vienna']);
    expect(
      activities(out)
        .flatMap(({ patch }) => patch ?? [])
        .find(({ path }) => path === '/document/components')?.value,
    ).toMatchObject({ root: { props: { children: ['map'] } } });
  });

  it('makes the only top-level component of a new surface its root', async () => {
    // Gemma 4 E2B names its components "map1", "title1": the surface draws only "root".
    const call = JSON.stringify(vienna).replace('"id":"root"', '"id":"map1"');
    const { events: out } = await run(new GenerativeUi(), input(withUi()), [
      started,
      ...renderCall(call),
      end(),
      finished,
    ] as BaseEvent[]);

    expect(drawnMarkers(out)).toEqual(['Vienna']);
  });

  it('draws nothing for a call the agent withdraws', async () => {
    const cut = JSON.stringify(vienna).slice(0, 50);
    const events = [
      started,
      ...renderCall(cut),
      snapshot(undefined),
      end(),
      finished,
    ] as BaseEvent[];
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi()),
      events,
    );

    expect(activities(out)).toEqual([]);
    expect(results(out)).toEqual([]);
  });

  it('keeps the surfaces of a thread in the snapshots of later runs', async () => {
    const middleware = new GenerativeUi();
    const args = JSON.stringify(vienna);
    await run(middleware, input(withUi()), [
      started,
      ...renderCall(args),
      end(),
      finished,
    ] as BaseEvent[]);

    // The next run's snapshot does not know the surface; the middleware puts it back in place.
    const { events: out } = await run(middleware, input(withUi()), [
      started,
      snapshot(args),
      finished,
    ] as BaseEvent[]);
    const messages = (
      out.find(
        (event) => event.type === EventType.MESSAGES_SNAPSHOT,
      ) as BaseEvent & { messages: Message[] }
    ).messages;

    expect(messages.map(({ id, role }) => [id, role])).toEqual([
      ['u1', 'user'],
      ['a1', 'assistant'],
      ['standard-ui:c1', 'activity'],
    ]);
  });

  it('tells the model why a call that uses a component the catalog lacks failed', async () => {
    const unknown = JSON.stringify(vienna).replace('"Map"', '"Globe"');
    const events = [
      started,
      ...renderCall(unknown),
      end(),
      finished,
    ] as BaseEvent[];
    const { events: out } = await run(
      new GenerativeUi(),
      input(withUi()),
      events,
    );

    expect(drawnMarkers(out)).toBeUndefined();
    expect(results(out)).toMatchObject([{ surfaceId: 'c1', status: 'failed' }]);
    expect(JSON.stringify(results(out)[0].issues)).toContain('Globe');
  });

  describe("with guide: 'skill'", () => {
    it('keeps one line in the prompt, and gives the whole guide to the skill', async () => {
      const middleware = new GenerativeUi({ guide: 'skill' });
      const { seen } = await run(middleware, input(withUi()), [
        started,
        finished,
      ] as BaseEvent[]);
      const [skill, ...others] = await middleware.skill.tools();

      const prompt = seen?.context.at(-1)?.value ?? '';
      expect(prompt).toBe(
        'You can show UI built from these components: Map. To show one, first call ui to read how, then call render_ui.',
      );
      expect(others).toEqual([]);
      expect(skill?.name).toBe('ui');
      expect(skill?.description).toMatch(
        /^Read before you show UI with the components Map\./,
      );
      const guide = String(
        await skill?.execute({}, new AbortController().signal),
      );
      expect(guide).toContain('Map(');
      expect(guide).toContain(
        '- Map.markers items: { label: string, lat: number, lng: number }',
      );
      expect(guide).toContain('Call render_ui to show UI to the user.');
    });

    it('offers no skill in a run without components', async () => {
      const middleware = new GenerativeUi({ guide: 'skill' });
      await run(middleware, input(withUi()), [
        started,
        finished,
      ] as BaseEvent[]);
      await run(middleware, input(undefined), [
        started,
        finished,
      ] as BaseEvent[]);

      expect(await middleware.skill.tools()).toEqual([]);
    });
  });

  it('picks where the guide goes for each run', async () => {
    const middleware = new GenerativeUi({
      guide: ({ forwardedProps }) =>
        forwardedProps.small ? 'skill' : 'context',
    });
    const prompt = async (small: boolean) => {
      const { seen } = await run(middleware, input({ ...withUi(), small }), [
        started,
        finished,
      ] as BaseEvent[]);
      return seen?.context.at(-1)?.value ?? '';
    };

    expect(await prompt(true)).toMatch(/^You can show UI .* first call ui/);
    expect(await middleware.skill.tools()).toHaveLength(1);
    expect(await prompt(false)).toContain('Map(');
    expect(await middleware.skill.tools()).toEqual([]);
  });

  it('offers no skill with the guide in the prompt', async () => {
    const middleware = new GenerativeUi();
    await run(middleware, input(withUi()), [started, finished] as BaseEvent[]);

    expect(await middleware.skill.tools()).toEqual([]);
  });

  describe('sandboxCheck', () => {
    // Pages as Gemma 4 E2B writes them, when it takes the sandbox for a map or a chart.
    const mapPage = {
      html: "<script src='https://unpkg.com/leaflet'></script><div id='map'></div>",
    };
    const chartPage = {
      html: "<div id='chart'><div class='bar' style='height: 120px'>Q1</div></div>",
    };

    it.each([
      [
        withUi(),
        'context',
        'nothing was shown: the app draws a map with its Map component, not with a page. Now call render_ui with the component and the data',
      ],
      [
        withUi(),
        'skill',
        'nothing was shown: the app draws a map with its Map component, not with a page. Now call ui to read how, then call render_ui with the component and the data',
      ],
      [
        withUi('markdown'),
        'context',
        'nothing was shown: the app draws a map with its Map component, not with a page. Now write the component in a ```a2ui fence',
      ],
    ] as const)(
      'sends a map page to the Map component, with the way the run shows UI (%#)',
      async (props, guide, message) => {
        const middleware = new GenerativeUi({ guide });
        await run(middleware, input(props), [started, finished] as BaseEvent[]);

        expect(middleware.sandboxCheck.check(mapPage)).toBe(message);
      },
    );

    it('lets a page through that no component of the run draws', async () => {
      const middleware = new GenerativeUi();
      await run(middleware, input(withUi()), [
        started,
        finished,
      ] as BaseEvent[]);

      expect(
        middleware.sandboxCheck.check({ html: "<input id='bill'>" }),
      ).toBeUndefined();
      // The catalog has a Map, no Chart.
      expect(middleware.sandboxCheck.check(chartPage)).toBeUndefined();

      await run(middleware, input(undefined), [
        started,
        finished,
      ] as BaseEvent[]);
      expect(middleware.sandboxCheck.check(mapPage)).toBeUndefined();
    });
  });

  describe('check', () => {
    /** The check of a middleware that has seen a run with the test catalog. */
    async function checkOf(
      options: GenerativeUiOptions = {},
    ): Promise<GenerativeUi['check']> {
      const middleware = new GenerativeUi(options);
      await run(middleware, input(withUi()), [
        started,
        finished,
      ] as BaseEvent[]);
      return middleware.check;
    }

    it('asks the model to fix a call the catalog cannot draw, with where and why', async () => {
      const check = await checkOf();
      const unknown = JSON.parse(
        JSON.stringify(vienna).replace('"Map"', '"Globe"'),
      ) as Record<string, unknown>;

      expect(check.tool).toBe('render_ui');
      expect(check.check(unknown)).toMatch(
        /^messages\[0\]\.createSurface\.components\[0\].*Globe.*The components are: Map\./,
      );
    });

    it('sends the model to the skill, with the guide in it', async () => {
      // Gemma 4 E2B, calling render_ui without reading the skill.
      const prose = { messages: ['Title: Quarterly Sales'] };

      expect((await checkOf({ guide: 'skill' })).check(prose)).toBe(
        'messages[0]: An A2UI message is an object. Call ui to read how to write the messages, then call render_ui again with the fixed messages',
      );
      expect((await checkOf()).check(prose)).toBe(
        'messages[0]: An A2UI message is an object. Call render_ui again with the fixed messages',
      );
    });

    it('passes a call the middleware mends: no version, props nested in "props"', async () => {
      const check = await checkOf();
      const nested = {
        messages: [
          {
            createSurface: {
              catalogId: 'test/places@1',
              components: [
                {
                  id: 'root',
                  component: 'Map',
                  props: {
                    markers: [{ label: 'Vienna', lat: 48.2, lng: 16.37 }],
                  },
                },
              ],
            },
          },
        ],
      };

      expect(check.check(nested)).toBeUndefined();
    });
  });

  it('reads A2UI from an a2ui fence in the markdown transport', async () => {
    const fence = '```a2ui\n' + JSON.stringify(vienna.messages) + '\n```';
    const text = (delta: string) => ({
      type: EventType.TEXT_MESSAGE_CONTENT,
      messageId: 'm1',
      delta,
    });
    const events = [
      started,
      {
        type: EventType.TEXT_MESSAGE_START,
        messageId: 'm1',
        role: 'assistant',
      },
      text('Here is Vienna:\n'),
      text(fence.slice(0, 40)),
      text(fence.slice(40)),
      { type: EventType.TEXT_MESSAGE_END, messageId: 'm1' },
      finished,
    ] as BaseEvent[];
    const { events: out, seen } = await run(
      new GenerativeUi(),
      input(withUi('markdown')),
      events,
    );

    expect(seen?.tools.map(({ name }) => name)).toEqual(['setBackground']);
    expect(seen?.context.at(-1)?.value).toContain('```a2ui');
    expect(drawnMarkers(out)).toEqual(['Vienna']);
  });
});
