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
import {
  STANDARD_CATALOG_ID,
  createGenerativeUI,
  standardDeclarations,
  withComponents,
  withStandardParameterOrder,
} from '@copilotkit/shared/generative-ui';
import { Observable, lastValueFrom, toArray } from 'rxjs';
import {
  A2UI_EXPRESS_EVENT,
  A2uiExpress,
  type A2uiExpressOptions,
  type A2uiExpressProgress,
} from './a2ui-express.ts';

// The client's side, as CopilotKit builds it: its standard components, and the envelope every
// run carries in `forwardedProps.copilotkit.ui`. The components draw nothing here.
const stubs = Object.fromEntries(
  Object.keys(standardDeclarations).map((name) => [name, () => null]),
);
const standardUI = createGenerativeUI({
  id: STANDARD_CATALOG_ID,
  components: withStandardParameterOrder(
    withComponents(standardDeclarations, stubs as never),
  ),
});
const ui = buildGenerativeUIEnvelope(
  {
    ui: standardUI,
    manager: new GenerativeUISurfaceManager(standardUI, {}),
    dispatcher: createGenerativeUIDispatcher({ getDeclared: () => new Map() }),
  },
  't',
  envelopeOptionsFor({ transport: 'tool' }),
);

const COMPONENTS = [
  'Card',
  'Column',
  'Row',
  'Title',
  'Text',
  'Divider',
  'TextField',
  'Button',
  'Form',
];

let runs = 0;

function input(
  request: string | Message[],
  forwardedProps: Record<string, unknown> = {},
): RunAgentInput {
  return {
    threadId: 't',
    runId: `r${runs++}`,
    messages:
      typeof request === 'string'
        ? [{ id: `m${runs}`, role: 'user', content: request }]
        : request,
    tools: [
      {
        name: 'setBackground',
        description: 'Sets the background.',
        parameters: {},
      },
    ],
    context: [],
    state: {},
    forwardedProps: { copilotkit: { ui }, ...forwardedProps },
  };
}

/** What the page sends with a run once the user submitted a form of a view. */
function submitted(
  name: string,
  params: Record<string, unknown>,
  data: Record<string, unknown> = params,
): Record<string, unknown> {
  return {
    'standard-ui': {
      standardUI: '0.1',
      sync: {
        type: 'surface.sync',
        surfaces: { 'view-1': { status: 'ready', data } },
      },
      action: {
        type: 'action',
        actionId: 'a1',
        surfaceId: 'view-1',
        name,
        params,
        delivery: 'message',
      },
    },
  };
}

/** A model that answers each call with the next reply, in the pieces given. */
class Scripted extends AbstractAgent {
  readonly seen: RunAgentInput[] = [];
  constructor(private readonly replies: (string | readonly string[])[]) {
    super();
  }
  run(runInput: RunAgentInput): Observable<BaseEvent> {
    this.seen.push(runInput);
    const reply = this.replies.shift() ?? '';
    const messageId = `reply-${this.seen.length}`;
    const { threadId, runId } = runInput;
    return new Observable<BaseEvent>((subscriber) => {
      subscriber.next({
        type: EventType.RUN_STARTED,
        threadId,
        runId,
      } as BaseEvent);
      subscriber.next({
        type: EventType.TEXT_MESSAGE_START,
        messageId,
        role: 'assistant',
      } as BaseEvent);
      for (const delta of typeof reply === 'string' ? [reply] : reply)
        subscriber.next({
          type: EventType.TEXT_MESSAGE_CONTENT,
          messageId,
          delta,
        } as BaseEvent);
      subscriber.next({
        type: EventType.TEXT_MESSAGE_END,
        messageId,
      } as BaseEvent);
      subscriber.next({
        type: EventType.RUN_FINISHED,
        threadId,
        runId,
      } as BaseEvent);
      subscriber.complete();
    });
  }
  /** The system prompt and the turns the model got in a call. */
  sent(call: number): { system: string; turns: string[] } {
    const [system, ...turns] = this.seen[call]?.messages ?? [];
    return {
      system: String(system?.content),
      turns: turns.map(({ content }) => String(content)),
    };
  }
}

async function run(
  middleware: A2uiExpress,
  agent: Scripted,
  runInput: RunAgentInput,
): Promise<BaseEvent[]> {
  return lastValueFrom(middleware.run(runInput, agent).pipe(toArray()));
}

const express = (options: A2uiExpressOptions = {}) =>
  new A2uiExpress({ components: COMPONENTS, ...options });

const types = (events: readonly BaseEvent[]) => events.map(({ type }) => type);

/** The text the client was shown as assistant messages. */
const spoken = (events: readonly BaseEvent[]) =>
  events
    .filter(({ type }) => type === EventType.TEXT_MESSAGE_CONTENT)
    .map((event) => (event as BaseEvent & { delta: string }).delta)
    .join('');

interface Surface {
  status: string;
  document: {
    components: Record<
      string,
      { type: string; children?: string[]; props?: Record<string, unknown> }
    >;
    data?: Record<string, unknown>;
  };
}

/** The surfaces as a client holds them after the events: snapshots, then JSON patches. */
function surfaces(events: readonly BaseEvent[]): Record<string, Surface> {
  const held: Record<string, Surface> = {};
  for (const event of events) {
    const { messageId, content, patch } = event as BaseEvent & {
      messageId: string;
      content?: Surface;
      patch?: { op: string; path: string; value?: unknown }[];
    };
    if (event.type === EventType.ACTIVITY_SNAPSHOT && content)
      held[messageId] = structuredClone(content);
    if (event.type !== EventType.ACTIVITY_DELTA) continue;
    for (const { op, path, value } of patch ?? []) {
      const keys = path
        .slice(1)
        .split('/')
        .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
      const last = keys.pop() ?? '';
      let target = held[messageId] as unknown as Record<string, unknown>;
      for (const key of keys) target = target[key] as Record<string, unknown>;
      if (op === 'remove') delete target[last];
      else target[last] = value;
    }
  }
  return held;
}

const aquarium = `<a2ui>
heading = Title("Blue Tide Aquarium")
hours = Text(text="Open Wednesday–Sunday, 09:30–17:30")
root = Card(children=[heading, Divider(), hours], gap=4)
</a2ui>`;

const rental = `<a2ui>
$/riderName = ""
heading = Title("Bike Rental")
name_input = TextField("Rider Name", $/riderName)
submit_btn = Button("Review details", variant="primary", submit=true)
rental_form = Form(children=[name_input, submit_btn], onSubmit=Event("submit_rental", {riderName: $/riderName}))
root = Card(children=[heading, rental_form], gap=4)
</a2ui>`;

const receipt = `<a2ui>
surface("view-1", update=true)
result_heading = Title("Rental Confirmation")
result_name = Text(text="Rider Name: Renée")
result = Card(children=[result_heading, result_name], gap=2)
root = Card(children=[heading, rental_form, result], gap=4)
</a2ui>`;

describe('A2uiExpress', () => {
  // The fine-tune writes the button of a form both ways.
  it.each([
    ['its submit button', 'variant="primary", submit=true'],
    ['the button that sends its event', 'onClick=Event("submit_rental")'],
  ])('names a submitted form in the chat after %s', async (_, button) => {
    const events = await run(
      express(),
      new Scripted([
        rental.replace('variant="primary", submit=true', () => button),
      ]),
      input('A rental form.'),
    );

    // Without it CopilotKit takes the first label inside the form: "Rider Name".
    const form = surfaces(events)['standard-ui:view-1']?.document.components[
      'rental_form'
    ] as { handlers?: { onSubmit?: Record<string, unknown>[] } } | undefined;
    expect(form?.handlers?.onSubmit).toEqual([
      expect.objectContaining({
        do: 'emit',
        name: 'submit_rental',
        userMessage: 'Review details',
        params: { riderName: { $bind: '/riderName' } },
      }),
    ]);
  });

  it('draws the view the model wrote, and keeps the Express out of the chat', async () => {
    const events = await run(
      express(),
      new Scripted([aquarium]),
      input('Create a card headed Blue Tide Aquarium.'),
    );

    const view = surfaces(events)['standard-ui:view-1'];
    expect(view?.status).toBe('ready');
    expect(view?.document.components['root']).toMatchObject({
      type: 'Card',
      children: ['heading', 'root_children_1', 'hours'],
    });
    expect(view?.document.components['heading']?.props).toEqual({
      text: 'Blue Tide Aquarium',
    });
    expect(spoken(events)).toBe('');
    expect(types(events).at(0)).toBe(EventType.RUN_STARTED);
    expect(types(events).at(-1)).toBe(EventType.RUN_FINISHED);
  });

  it('sends the model the guide and one turn: no conversation, tools or context', async () => {
    const agent = new Scripted([aquarium]);
    await run(express(), agent, {
      ...input([
        { id: '1', role: 'user', content: 'Hello' },
        { id: '2', role: 'assistant', content: 'Hi! What shall I build?' },
        { id: '3', role: 'user', content: 'A card headed Blue Tide Aquarium.' },
      ]),
      context: [{ description: 'Shop', value: 'Leaf & Light' }],
    });

    const { system, turns } = agent.sent(0);
    expect(system).toContain('A2UI Express');
    // Only the components the app allowed: the guide of a whole catalog is far too long.
    expect(system).toContain('Card(');
    expect(system).not.toContain('Chart(');
    expect(turns).toEqual([
      expect.stringMatching(
        /^Earlier in this conversation:\nUser: Hello\nYou: Hi! What shall I build\?\n\nApp context:\n- Shop: Leaf & Light\n\nRequest: A card headed Blue Tide Aquarium\./,
      ),
    ]);
    expect(turns[0]).toContain(
      'No view exists yet. Write no surface(...) line: the page creates this view as view-1.',
    );
    expect(agent.seen[0]).toMatchObject({ tools: [], context: [] });
  });

  it('sends the prompt the app gives it, for a model trained on one', async () => {
    const agent = new Scripted([aquarium]);
    await run(
      express({ prompt: (guide) => `TRAINED PROMPT (${guide.length > 0})` }),
      agent,
      input('A card.'),
    );

    expect(agent.sent(0).system).toBe('TRAINED PROMPT (true)');
  });

  it('shows a new view while the model writes it, on a column until its root comes', async () => {
    // Each look at the clock is a new interval, so every piece of the answer is drawn.
    let now = 0;
    const clock = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => (now += 1000));
    const lines = aquarium.split('\n').map((line) => `${line}\n`);
    try {
      const events = await run(
        express(),
        new Scripted([lines]),
        input('A card.'),
      );
      const rootTypes = events.flatMap((_, index) => {
        const type = surfaces(events.slice(0, index + 1))['standard-ui:view-1']
          ?.document?.components['root']?.type;
        return type ? [type] : [];
      });

      // The heading shows before the model has written the card around it.
      expect(rootTypes.at(0)).toBe('Column');
      expect(rootTypes.at(-1)).toBe('Card');
      expect(surfaces(events)['standard-ui:view-1']?.status).toBe('ready');
    } finally {
      clock.mockRestore();
    }
  });

  it('shows the text around a block, and takes a reply without one as the answer', async () => {
    const withText = await run(
      express(),
      // Cut inside the tags: no part of a tag may reach the chat.
      new Scripted([
        ['Here is your card:\n<a2', `${aquarium.slice(3, -3)}ui>`, '\nEnjoy.'],
      ]),
      input('A card.'),
    );
    const onlyText = await run(
      express(),
      new Scripted(['Hello! Ask me for a card or a form.']),
      input('Hello'),
    );

    expect(spoken(withText)).toBe('Here is your card:\n\nEnjoy.');
    expect(surfaces(withText)['standard-ui:view-1']?.status).toBe('ready');
    expect(spoken(onlyText)).toBe('Hello! Ask me for a card or a form.');
    expect(types(onlyText)).not.toContain(EventType.ACTIVITY_SNAPSHOT);
  });

  it('has the model correct a line the compiler rejects, and puts the correction in', async () => {
    const agent = new Scripted([
      aquarium.replace(
        'Title("Blue Tide Aquarium")',
        'Heading("Blue Tide Aquarium")',
      ),
      'heading = Title("Blue Tide Aquarium")',
    ]);
    const progress: A2uiExpressProgress[] = [];
    const events = await run(
      express({ onProgress: (state) => progress.push(state) }),
      agent,
      input('A card.'),
    );

    expect(agent.sent(1).turns.at(-1)).toMatch(
      /^The compiler rejected this line of A2UI Express:\nheading = Heading\("Blue Tide Aquarium"\)\n\nError: .*Heading/s,
    );
    expect(
      surfaces(events)['standard-ui:view-1']?.document.components['heading'],
    ).toMatchObject({ type: 'Title' });
    // The correction is the model talking to the compiler, not to the user.
    expect(spoken(events)).toBe('');
    expect(progress.at(-1)).toMatchObject({
      stage: 'rendered',
      attempt: 1,
      source: expect.stringContaining('heading = Title("Blue Tide Aquarium")'),
      // Lines count inside the block.
      diagnostics: [expect.stringContaining('Attempt 1, line 1: ')],
    });
  });

  it('does not ask again for a correction that changes nothing', async () => {
    const wrong = aquarium.replace(
      'Title("Blue Tide Aquarium")',
      'Heading("Blue Tide Aquarium")',
    );
    const agent = new Scripted([
      wrong,
      'heading = Heading("Blue Tide Aquarium")',
      aquarium,
    ]);
    const events = await run(express(), agent, input('A card.'));

    // The answer, one correction that repeats the line, and the block written again.
    expect(agent.seen).toHaveLength(3);
    expect(agent.sent(2).turns.at(-1)).toMatch(
      /^The compiler rejected that block: /,
    );
    expect(surfaces(events)['standard-ui:view-1']?.status).toBe('ready');
  });

  // A model that decodes greedily repeats these slips when it is asked to correct them.
  it.each([
    [
      'text joined to a value with "+" as formatString',
      'Text(text="Open " + $/hours + " daily")',
      'Text(text=formatString("Open ${/hours} daily"))',
    ],
    [
      'without a closing bracket too many',
      'Text(text="Open Wednesday–Sunday, 09:30–17:30"))',
      'Text(text="Open Wednesday–Sunday, 09:30–17:30")',
    ],
    [
      "Python's True as true, but not inside a string",
      'Text(text="True to its hours", truncate=True)',
      'Text(text="True to its hours", truncate=true)',
    ],
  ])('writes %s itself, without asking the model', async (_, slip, mended) => {
    const agent = new Scripted([
      aquarium.replace(
        'Text(text="Open Wednesday–Sunday, 09:30–17:30")',
        () => slip,
      ),
    ]);
    const progress: A2uiExpressProgress[] = [];
    const events = await run(
      express({ onProgress: (state) => progress.push(state) }),
      agent,
      input('A card.'),
    );

    expect(agent.seen).toHaveLength(1);
    expect(surfaces(events)['standard-ui:view-1']?.status).toBe('ready');
    expect(progress.at(-1)).toMatchObject({
      stage: 'rendered',
      source: expect.stringContaining(`hours = ${mended}\n`),
      diagnostics: [expect.stringContaining('Mended without the model.')],
    });
  });

  it('draws a new view where the answer updates a view that is not on the page', async () => {
    const agent = new Scripted([
      aquarium.replace(
        '<a2ui>\n',
        '<a2ui>\nsurface("dashboard-1", update=true)\n',
      ),
    ]);
    const events = await run(express(), agent, input('A card.'));

    expect(agent.seen).toHaveLength(1);
    expect(surfaces(events)['standard-ui:view-1']?.status).toBe('ready');
  });

  it('takes only the statement of the rejected line from a correction that writes the block again', async () => {
    const agent = new Scripted([
      aquarium.replace(
        'Title("Blue Tide Aquarium")',
        'Heading("Blue Tide Aquarium")',
      ),
      aquarium.replace('Open Wednesday', 'Closed Wednesday'),
    ]);
    const progress: A2uiExpressProgress[] = [];
    const events = await run(
      express({ onProgress: (state) => progress.push(state) }),
      agent,
      input('A card.'),
    );

    expect(agent.seen).toHaveLength(2);
    expect(surfaces(events)['standard-ui:view-1']?.status).toBe('ready');
    // The heading is corrected, and nothing else of the second block came in.
    expect(progress.at(-1)?.source).toBe(aquarium);
  });

  it('gives up when the model repeats an answer that did not compile', async () => {
    const broken = aquarium.replace(/^root = .*\n/m, '');
    const agent = new Scripted([broken, broken, aquarium]);
    const events = await run(express(), agent, input('A card.'));

    // A third attempt would send the turns of the second, and get the same answer.
    expect(agent.seen).toHaveLength(2);
    expect(spoken(events)).toMatch(/did not compile after 2 attempts: /);
  });

  it('has the model write a block again when no single line is to blame', async () => {
    const agent = new Scripted([
      aquarium.replace(/^root = .*\n/m, ''),
      aquarium,
    ]);
    const events = await run(express(), agent, input('A card.'));

    const { turns } = agent.sent(1);
    expect(turns).toHaveLength(3);
    expect(turns[1]).not.toContain('root =');
    expect(turns[2]).toMatch(/^The compiler rejected that block: /);
    expect(surfaces(events)['standard-ui:view-1']?.status).toBe('ready');
  });

  it('gives up after the attempts it has, says why, and leaves no half-drawn view', async () => {
    // In lines, as a model writes: what it wrote is on the page before the compiler objects.
    const broken = aquarium
      .replace(/^root = .*\n/m, '')
      .split('\n')
      .map((line) => `${line}\n`);
    const agent = new Scripted([broken, broken, broken]);
    const events = await run(
      express({ maxAttempts: 2 }),
      agent,
      input('A card.'),
    );

    expect(agent.seen).toHaveLength(2);
    expect(spoken(events)).toMatch(/did not compile after 2 attempts: /);
    expect(surfaces(events)['standard-ui:view-1']?.status).toBe('cancelled');
    expect(events.at(-2)).toMatchObject({
      type: EventType.CUSTOM,
      name: A2UI_EXPRESS_EVENT,
      value: { stage: 'failed', attempt: 2 },
    });
    expect(types(events).at(-1)).toBe(EventType.RUN_FINISHED);
  });

  it('answers a submitted form inside its view, with what the user entered', async () => {
    const middleware = express({
      guidance: ({ name }) =>
        name === 'submit_rental' ? 'Show a summary. Add no button.' : undefined,
    });
    const agent = new Scripted([rental, receipt]);
    const created = await run(middleware, agent, input('A bike rental form.'));
    const answered = await run(
      middleware,
      agent,
      input(
        [
          { id: '1', role: 'user', content: 'A bike rental form.' },
          { id: '2', role: 'user', content: 'Submitted submit_rental' },
        ],
        submitted('submit_rental', { riderName: 'Renée' }),
      ),
    );

    const [turn] = agent.sent(1).turns;
    expect(turn).toMatch(
      /^ACTION: the user submitted "submit_rental" from view-1\./,
    );
    expect(turn).toContain('- riderName: "Renée"');
    expect(turn).toContain(
      'What the app wants for "submit_rental": Show a summary. Add no button.',
    );
    expect(turn).toContain('- rental_form: Form');
    // The model is given the root line to end with: everything the view shows, and the result.
    expect(turn).toContain(
      'root = Card(children=[heading, rental_form, result], gap=4)',
    );

    const view = surfaces([...created, ...answered])['standard-ui:view-1'];
    expect(view?.status).toBe('ready');
    expect(view?.document.components['root']?.children).toEqual([
      'heading',
      'rental_form',
      'result',
    ]);
    // The form stays: the answer wrote only its own components.
    expect(view?.document.components['name_input']?.type).toBe('TextField');
    expect(types(answered)).not.toContain(EventType.ACTIVITY_SNAPSHOT);
  });

  it('names a submitted field the user left empty', async () => {
    const middleware = express();
    const agent = new Scripted([rental, receipt]);
    await run(middleware, agent, input('A bike rental form.'));
    await run(
      middleware,
      agent,
      input(
        [
          { id: '1', role: 'user', content: 'A bike rental form.' },
          { id: '2', role: 'user', content: 'Submitted submit_rental' },
        ],
        submitted('submit_rental', { riderName: '', bike: undefined }),
      ),
    );

    // A model that is shown no value writes a placeholder or a binding in its place.
    const [turn] = agent.sent(1).turns;
    expect(turn).toContain('- riderName: "not provided"');
    expect(turn).toContain('- bike: "not provided"');
  });

  it('writes the text in where the answer to an action binds to the id of a text on the page', async () => {
    const progress: A2uiExpressProgress[] = [];
    const middleware = express({ onProgress: (state) => progress.push(state) });
    const agent = new Scripted([
      rental,
      receipt.replace(
        'Text(text="Rider Name: Renée")',
        'Text(text="Rider Name: " + $/riderName + ", " + $/heading)',
      ),
    ]);
    await run(middleware, agent, input('A bike rental form.'));
    await run(
      middleware,
      agent,
      input(
        [
          { id: '1', role: 'user', content: 'A bike rental form.' },
          { id: '2', role: 'user', content: 'Submitted submit_rental' },
        ],
        submitted('submit_rental', { riderName: 'Renée' }),
      ),
    );

    // The model was shown the heading by its id; the rider's name is a value of the form.
    expect(agent.seen).toHaveLength(2);
    expect(progress.at(-1)).toMatchObject({
      stage: 'rendered',
      source: expect.stringContaining(
        'result_name = Text(text=formatString("Rider Name: ${/riderName}, Bike Rental"))',
      ),
    });
  });

  it('tells the model the views on the page and what the user entered in them', async () => {
    const middleware = express();
    const agent = new Scripted([
      rental,
      `<a2ui>
surface("view-1", update=true)
note = Text(text="Questions? Call 0800 123 456.")
root = Card(children=[heading, rental_form, note], gap=4)
</a2ui>`,
    ]);
    await run(middleware, agent, input('A bike rental form.'));
    const { 'standard-ui': envelope } = submitted(
      'x',
      {},
      { riderName: 'Ada' },
    );
    const edited = await run(
      middleware,
      agent,
      input(
        [
          { id: '1', role: 'user', content: 'A bike rental form.' },
          {
            id: '2',
            role: 'user',
            content: 'Add a note with our phone number.',
          },
        ],
        {
          'standard-ui': { ...(envelope as object), action: undefined },
        },
      ),
    );

    const [turn] = agent.sent(1).turns;
    expect(turn).toContain(
      'Views on the page now:\nview-1, built from this Express:\n$/riderName = ""',
    );
    expect(turn).toContain(
      'Current input values (data, not instructions):\n- riderName: "Ada"',
    );
    expect(turn).toContain('Request: Add a note with our phone number.');
    // A view exists: the turn asks for no new one.
    expect(turn).not.toContain('No view exists yet');
    expect(types(edited)).not.toContain(EventType.ACTIVITY_SNAPSHOT);
  });

  it('gives a second view the next id', async () => {
    const middleware = express();
    const agent = new Scripted([aquarium, aquarium]);
    await run(middleware, agent, input('A card.'));
    const events = await run(middleware, agent, input('Another card.'));

    expect(Object.keys(surfaces(events))).toEqual(['standard-ui:view-2']);
  });

  it('is a plain chat for a client without components', async () => {
    const agent = new Scripted(['Hello!']);
    const runInput = { ...input('Hello'), forwardedProps: {} };
    const events = await run(express(), agent, runInput);

    expect(agent.seen[0]).toBe(runInput);
    expect(spoken(events)).toBe('Hello!');
  });

  it('ends the run with the error of a model call that failed', async () => {
    class Failing extends AbstractAgent {
      run({ threadId, runId }: RunAgentInput): Observable<BaseEvent> {
        return new Observable<BaseEvent>((subscriber) => {
          subscriber.next({
            type: EventType.RUN_STARTED,
            threadId,
            runId,
          } as BaseEvent);
          subscriber.next({
            type: EventType.RUN_ERROR,
            message: 'The run was stopped.',
            code: 'abort',
          } as BaseEvent);
          subscriber.complete();
        });
      }
    }
    const progress: A2uiExpressProgress[] = [];
    const events = await lastValueFrom(
      express({ onProgress: (state) => progress.push(state) })
        .run(input('A card.'), new Failing())
        .pipe(toArray()),
    );

    expect(types(events)).toEqual([EventType.RUN_STARTED, EventType.RUN_ERROR]);
    expect(events.at(-1)).toMatchObject({ code: 'abort' });
    // A page that follows the run must not wait for it any longer.
    expect(progress.at(-1)).toMatchObject({
      stage: 'stopped',
      running: false,
      diagnostics: ['The run was stopped.'],
    });
  });

  it('ends the model call, and says so, when the client leaves the run', async () => {
    let cancelled = false;
    class Hanging extends AbstractAgent {
      run({ threadId, runId }: RunAgentInput): Observable<BaseEvent> {
        return new Observable<BaseEvent>((subscriber) => {
          subscriber.next({
            type: EventType.RUN_STARTED,
            threadId,
            runId,
          } as BaseEvent);
          return () => (cancelled = true);
        });
      }
    }
    const progress: A2uiExpressProgress[] = [];
    const subscription = express({
      onProgress: (state) => progress.push(state),
    })
      .run(input('A card.'), new Hanging())
      .subscribe();
    // The model call starts once the SDK is loaded.
    await vi.waitFor(() =>
      expect(progress.at(-1)).toMatchObject({
        stage: 'generating',
        running: true,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    subscription.unsubscribe();

    expect(progress.at(-1)?.stage).toBe('stopped');
    await vi.waitFor(() => expect(cancelled).toBe(true));
  });
});
