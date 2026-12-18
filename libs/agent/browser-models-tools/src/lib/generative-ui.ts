import {
  EventType,
  Middleware,
  type AbstractAgent,
  type BaseEvent,
  type Message,
  type RunAgentInput,
  type Tool,
} from '@ag-ui/client';
import {
  A2UI_VERSION,
  GENERATIVE_UI_CHAT_TARGET,
  GENERATIVE_UI_CONTEXT_DESCRIPTION,
  GENERATIVE_UI_RENDER_TOOL,
  GENERATIVE_UI_ROOT_ID,
  envelopeToManifest,
  readCopilotKitUIEnvelope,
} from '@copilotkit/shared';
import { exportA2UICatalogFromManifest } from '@copilotkit/shared/generative-ui';
import {
  A2UI_MEDIA_TYPE,
  createA2uiAdapter,
  toA2uiCatalog,
} from '@standard_ui/a2ui';
import {
  ActivityEncoder,
  StandardUIProducer,
  renderToolDefinition,
  surfaceIdOf,
  type StandardUIProducerOptions,
} from '@standard_ui/ag-ui';
import { concatMap } from 'rxjs';
import {
  A2UI_FENCE,
  GENERATIVE_UI_SKILL,
  GenerativeUiSkill,
  generativeUiGuide,
  hasTargets,
  skillPointer,
  type Target,
} from './generative-ui-skill.ts';
import { asArray, asObject, asString, type JsonObject } from './json.ts';
import type { ToolCheck } from './tools.ts';

type ActivityMessage = Extract<Message, { role: 'activity' }>;

/** The tool of Open Generative UI (`OpenGenerativeUi`): HTML in a sandboxed iframe. */
export const SANDBOXED_UI_TOOL = 'generateSandboxedUi';
/** The most threads whose surfaces one middleware keeps. */
const MAX_THREADS = 100;

/** Options of {@link GenerativeUi}. */
export interface GenerativeUiOptions {
  /** The most threads whose surfaces stay in memory. Default 100; the oldest goes first. */
  readonly maxThreads?: number;
  /**
   * Where the model reads the A2UI guide. `'context'` (default): in the system prompt, with
   * every run. `'skill'`: in {@link GenerativeUi.skill}, a tool the model calls before it shows
   * UI; the prompt keeps one line. Give the skill to `ToolCalling`, or the model never reads it.
   *
   * A function picks it for each run, for example by the model: the skill for one with a small
   * context, the guide in the prompt for one that skips the skill once the chat grows.
   */
  readonly guide?: GuideMode | ((input: RunAgentInput) => GuideMode);
}

/** Where the model reads the A2UI guide: see {@link GenerativeUiOptions.guide}. */
export type GuideMode = 'context' | 'skill';

/**
 * CopilotKit 2.0's generative UI (A2UI) for an agent that runs in the browser: the standard
 * components (Map, Chart, Card, Table, forms, …) and your own, drawn by CopilotKit in the chat
 * or in a `GenerativeUISurface`.
 *
 * CopilotKit sends its component catalog with every run (`forwardedProps.copilotkit.ui`). Its
 * server runtime normally gives the model the `render_ui` tool with a guide, and turns the
 * calls into `standard-ui` activity messages. That runtime needs Node, so this middleware does
 * the same job in the page:
 *
 * - Tool transport (the default): the model gets `render_ui` and CopilotKit's guide. Each call
 *   shows a new surface. A call is drawn once the agent has checked it, with the repaired
 *   arguments: a call the agent withdraws draws nothing.
 * - Markdown transport (`transport: "markdown"`): the model writes A2UI in a ```` ```a2ui ````
 *   fence, and each fence shows a surface.
 *
 * The surfaces of a thread stay with the middleware, so a `MESSAGES_SNAPSHOT` keeps them.
 *
 * ```ts
 * import { GenerativeUi } from '@soverius-ai/browser-models-tools/copilotkit';
 *
 * agent.use(new GenerativeUi());
 * // and give CopilotKit the components: `generativeUI={{ ui: standardUI }}` on the provider
 * ```
 *
 * The guide grows with every component, so give a small model only the components it needs:
 * `standardUI.omit([...])`, or a `GenerativeUISurface` with `components`.
 */
export class GenerativeUi extends Middleware {
  /** The Standard UI encoder of each thread: it keeps the thread's surfaces. */
  readonly #threads = new Map<string, ActivityEncoder>();
  readonly #maxThreads: number;
  /** The catalog of the latest run, for {@link GenerativeUi.check}. */
  #repair: Repair | undefined;

  /**
   * A check of the `render_ui` calls for `ToolCalling`: the call, mended as it will be drawn,
   * must suit the catalog of the run. Otherwise the model is asked to fix it, before anything
   * is drawn: a call that fails is never drawn, and the turn ends with it.
   *
   * ```ts
   * const generativeUi = new GenerativeUi();
   * new ToolCalling({ checks: [generativeUi.check] });
   * agent.use(generativeUi);
   * ```
   */
  readonly check: ToolCheck = {
    tool: GENERATIVE_UI_RENDER_TOOL,
    check: (args) => {
      const { issues } = repairCall(
        JSON.stringify(args),
        GENERATIVE_UI_RENDER_TOOL,
        this.#repair,
      );
      if (issues.length === 0) return undefined;
      const reported = issues
        .slice(0, MAX_REPORTED_ISSUES)
        .map(({ message, path }) =>
          path?.length ? `${pathText(path)}: ${message}` : message,
        );
      // A model asked for "all widgets" guesses at names (Card, Button): tell it the names.
      if (
        this.#components &&
        issues.some(({ code }) => code === 'UNKNOWN_COMPONENT')
      )
        reported.push(
          `The components are: ${[...this.#components.components].join(', ')}.`,
        );
      // After an error, a small model apologizes rather than trying again: say what to do. With
      // the guide in a skill, a model that calls render_ui without reading it writes anything:
      // send it to the guide first.
      const again = `call ${GENERATIVE_UI_RENDER_TOOL} again with the fixed messages`;
      const next =
        this.#mode === 'skill' && this.#components
          ? `Call ${GENERATIVE_UI_SKILL} to read how to write the messages, then ${again}`
          : again.replace(/^./, (first) => first.toUpperCase());
      return `${reported.join('; ')} ${next}`;
    },
  };

  /**
   * A check of the `generateSandboxedUi` calls for `ToolCalling`: a page that draws a chart or
   * a map goes back to the model while the catalog of the run has a Chart or a Map. The
   * component draws it from the data; a small model takes the sandbox for a chart all the same,
   * and writes a page that loads a library or draws bars by hand.
   *
   * The model is asked once to fix the page; a page that still draws a chart fails, and the
   * model reads that it is to use the component, as the result of its call.
   *
   * ```ts
   * new ToolCalling({ checks: [generativeUi.check, generativeUi.sandboxCheck] });
   * ```
   */
  readonly sandboxCheck: ToolCheck = {
    tool: SANDBOXED_UI_TOOL,
    check: (args) => {
      const run = this.#components;
      if (!run) return undefined;
      const page = JSON.stringify(args);
      const drawn = COMPONENT_PAGES.find(
        ({ component, pattern }) =>
          run.components.has(component) && pattern.test(page),
      );
      if (!drawn) return undefined;
      return `nothing was shown: the app draws a ${drawn.what} with its ${drawn.component} component, not with a page. Now ${run.how}`;
    },
  };

  /** The components of the latest run, and how to show one; none without components. */
  #components:
    | { readonly components: ReadonlySet<string>; readonly how: string }
    | undefined;

  readonly #guide: NonNullable<GenerativeUiOptions['guide']>;
  /** Where the latest run put the guide. */
  #mode: GuideMode = 'context';

  /**
   * The A2UI guide as a skill, for `ToolCalling`'s `localTools`, with `guide: 'skill'`. It
   * offers its tool only in runs with components and the guide in the skill.
   */
  readonly skill = new GenerativeUiSkill();

  constructor({
    maxThreads = MAX_THREADS,
    guide = 'context',
  }: GenerativeUiOptions = {}) {
    super();
    this.#maxThreads = maxThreads;
    this.#guide = guide;
  }

  /** Gives the model the render tool or the fence guide, and adds the surfaces to the events. */
  // Typed through the base class: the declarations name no rxjs of their own.
  run(
    input: RunAgentInput,
    next: AbstractAgent,
  ): ReturnType<Middleware['run']> {
    const encoder = this.#encoder(input.threadId);
    encoder.read(input);
    this.#mode =
      typeof this.#guide === 'function' ? this.#guide(input) : this.#guide;
    const plan = planRun(input, this.#mode);
    this.#repair = plan.repair;
    this.skill.set(this.#mode === 'skill' ? plan.guide : undefined);
    this.#components = plan.repair &&
      plan.guide && {
        components: new Set(plan.repair.types.keys()),
        how: plan.guide.how,
      };
    const producer = new StandardUIProducer({ ...plan.options, encoder });
    const calls = new RenderCalls(plan, encoder);
    return this.runNext(plan.input, next).pipe(
      // In order: each event waits for the producer's answer to the one before.
      concatMap((event) => calls.handle(event, producer)),
      concatMap((events) => events),
    );
  }

  /** The encoder of a thread; past the limit the least recently used thread goes. */
  #encoder(threadId: string): ActivityEncoder {
    const encoder = this.#threads.get(threadId) ?? new ActivityEncoder();
    this.#threads.delete(threadId);
    this.#threads.set(threadId, encoder);
    if (this.#threads.size > this.#maxThreads) {
      const oldest = this.#threads.keys().next().value;
      if (oldest !== undefined) this.#threads.delete(oldest);
    }
    return encoder;
  }
}

interface RunPlan {
  readonly input: RunAgentInput;
  readonly options: Omit<StandardUIProducerOptions, 'encoder'>;
  /** The targets other than the chat, when the app has some. */
  readonly targetIds: ReadonlySet<string>;
  /** The target of each surface, by surface id (the tool call id). */
  readonly surfaceTargets: Map<string, string>;
  /** What {@link repairCall} needs to mend a call; none without components. */
  readonly repair?: Repair;
  /** The A2UI guide, and the components it covers; none without components. */
  readonly guide?: {
    readonly text: string;
    readonly components: string;
    /** What the model does once it has read the guide: the skill's last line. */
    readonly next: string;
    /** How the model shows a component instead, for {@link GenerativeUi.sandboxCheck}. */
    readonly how: string;
  };
}

/**
 * The setup of one run. Without components in the envelope the run gets no tool and no guide;
 * the producer still turns backend tool results (`{ "standard-ui": [messages] }`) into surfaces.
 */
function planRun(input: RunAgentInput, guideMode: GuideMode): RunPlan {
  const surfaceTargets = new Map<string, string>();
  const targetIds = new Set<string>();
  const envelope = readCopilotKitUIEnvelope(input.forwardedProps);
  const manifest = envelope && envelopeToManifest(envelope);
  if (!manifest?.hasComponents)
    return {
      input,
      options: {},
      targetIds,
      surfaceTargets,
    };

  const adapter = createA2uiAdapter({
    catalogs: [toA2uiCatalog(exportA2UICatalogFromManifest(manifest))],
  });
  const props = adapter['~standard-ui'];
  const catalog = { id: manifest.catalogId };
  const create = (surfaceId: string) => ({
    target: surfaceTargets.get(surfaceId) ?? GENERATIVE_UI_CHAT_TARGET,
    catalog,
    options: { syncData: 'always' as const },
  });
  const repair: Repair = {
    types: new Map(
      Object.entries(manifest.components).map(([type, { props: schema }]) => [
        type,
        {
          props: new Set(
            Object.keys(asObject(asObject(schema)?.['properties']) ?? {}),
          ),
          required: new Set(
            (asArray(asObject(schema)?.['required']) ?? []).map(String),
          ),
        },
      ]),
    ),
    validate: (messages) => {
      const result = props.validate(messages);
      // A2UI checks at once; an adapter that answers later is taken at its word. A warning
      // ("A2UI asks for identifiers") does not stop the surface: only errors fail a call.
      return result instanceof Promise
        ? []
        : (result.issues ?? []).filter(
            ({ severity }) => severity !== 'warning',
          );
    },
  };
  const components = Object.keys(manifest.components).join(', ');
  const guide = {
    text: generativeUiGuide(manifest, props.instructions?.()),
    components,
    next:
      manifest.transport === 'markdown'
        ? `Now write the UI in a \`\`\`${A2UI_FENCE} fence.`
        : `Now call ${GENERATIVE_UI_RENDER_TOOL} with the A2UI messages${
            input.tools?.some(({ name }) => name === SANDBOXED_UI_TOOL)
              ? `, not ${SANDBOXED_UI_TOOL}`
              : ''
          }.`,
    // Ends without a period: ToolCalling adds one to the error it reports.
    how: [
      guideMode === 'skill' && `call ${GENERATIVE_UI_SKILL} to read how`,
      manifest.transport === 'markdown'
        ? `write the component in a \`\`\`${A2UI_FENCE} fence`
        : `call ${GENERATIVE_UI_RENDER_TOOL} with the component and the data`,
    ]
      .filter((step) => step)
      .join(', then '),
  };
  // The system prompt: the whole guide, or the line that sends the model to the skill.
  const context = [guideMode === 'skill' ? skillPointer(manifest) : guide.text];

  if (manifest.transport === 'markdown') {
    return {
      input: withGuide(input, context),
      options: {
        adapters: [adapter],
        fences: { [A2UI_FENCE]: A2UI_MEDIA_TYPE },
        create,
      },
      targetIds,
      surfaceTargets,
      repair,
      guide,
    };
  }

  const field = props.outputSchema === undefined ? 'ui' : undefined;
  const full = renderToolDefinition({
    adapter,
    name: GENERATIVE_UI_RENDER_TOOL,
    ...(field && { field }),
  });
  // The full schema of a catalog is far too large for a model (over 200 KB for the standard
  // one). The guide describes the shape, and the producer checks every call with the adapter.
  // A model picks a tool by its description: name the components there, not only in the guide.
  let tool: Tool = {
    ...full,
    description: `${full.description} Components: ${components}.`,
    parameters: topLevelSchema(full.parameters),
  };
  // With Open Generative UI the model has two ways to show UI, and a small one takes either:
  // the components draw a real map or chart, where hand-written HTML has none to draw.
  if (input.tools?.some(({ name }) => name === SANDBOXED_UI_TOOL))
    context.push(
      `For anything these components can show, such as a map or a chart, call ${GENERATIVE_UI_RENDER_TOOL}, not ${SANDBOXED_UI_TOOL}. Call ${SANDBOXED_UI_TOOL} only for UI the components cannot build.`,
    );
  if (hasTargets(manifest)) {
    for (const { id } of manifest.targets) targetIds.add(id);
    tool = {
      ...tool,
      parameters: withTarget(tool.parameters, manifest.targets),
    };
  }
  const tools = (input.tools ?? [])
    .filter(({ name }) => name !== tool.name)
    .map((other) =>
      other.name === SANDBOXED_UI_TOOL
        ? {
            ...other,
            description: `Only for UI that ${GENERATIVE_UI_RENDER_TOOL} cannot build from its components (${components}): never for a map or a chart. ${other.description}`,
          }
        : other,
    );
  return {
    input: { ...withGuide(input, context), tools: withRenderTool(tools, tool) },
    options: {
      renderTool: {
        adapter,
        name: GENERATIVE_UI_RENDER_TOOL,
        ...(field && { field }),
      },
      create,
    },
    targetIds,
    surfaceTargets,
    repair,
    guide,
  };
}

/**
 * The page's tools with the render tool: right before `generateSandboxedUi` when the page has
 * it, as a small model takes the first of two tools that both show UI; else at the end.
 */
function withRenderTool(tools: readonly Tool[], tool: Tool): Tool[] {
  const sandbox = tools.findIndex(({ name }) => name === SANDBOXED_UI_TOOL);
  if (sandbox === -1) return [...tools, tool];
  return [...tools.slice(0, sandbox), tool, ...tools.slice(sandbox)];
}

/** The input with one generative UI guide in its context; a guide the client sent is replaced. */
function withGuide(
  input: RunAgentInput,
  parts: readonly (string | undefined)[],
): RunAgentInput {
  const context = (input.context ?? []).filter(
    ({ description }) => description !== GENERATIVE_UI_CONTEXT_DESCRIPTION,
  );
  context.push({
    description: GENERATIVE_UI_CONTEXT_DESCRIPTION,
    value: parts.filter((part) => part).join('\n\n'),
  });
  return { ...input, context };
}

/** The top level of a tool schema: names, types and descriptions; nested definitions go. */
function topLevelSchema(parameters: unknown): Record<string, unknown> {
  const schema = asObject(parameters) ?? {};
  const properties = asObject(schema['properties']) ?? {};
  const description = asString(schema['description']);
  const required = asArray(schema['required']);
  return {
    type: 'object',
    ...(description !== undefined && { description }),
    properties: Object.fromEntries(
      Object.entries(properties).map(([name, property]) => [
        name,
        topLevelProperty(property),
      ]),
    ),
    ...(required && { required }),
  };
}

function topLevelProperty(property: unknown): Record<string, unknown> {
  const value = asObject(property);
  if (!value) return {};
  const type = asString(value['type']);
  const description = asString(value['description']);
  const itemType = asString(asObject(value['items'])?.['type']);
  return {
    ...(type !== undefined && { type }),
    ...(description !== undefined && { description }),
    ...(type === 'array' && { items: itemType ? { type: itemType } : {} }),
  };
}

/** The render tool parameters with a `target` enum first. */
function withTarget(
  parameters: unknown,
  targets: readonly Target[],
): Record<string, unknown> {
  const schema = asObject(parameters) ?? { type: 'object' };
  const properties = asObject(schema['properties']) ?? {};
  const required = (asArray(schema['required']) ?? []).filter(
    (name) => name !== 'target',
  );
  return {
    ...schema,
    properties: {
      target: {
        type: 'string',
        enum: targets.map(({ id }) => id),
        description:
          'Where the UI shows. Write this property first, before the UI.',
      },
      ...properties,
    },
    required: ['target', ...required],
  };
}

/** A `render_ui` call while it streams: what the producer sees only once it is final. */
interface HeldCall {
  readonly start: BaseEvent;
  args: string;
  /** The agent took the call back: it is not drawn. */
  withdrawn: boolean;
}

/**
 * The `render_ui` calls of one run. The client gets every event of the agent as it comes; the
 * producer gets a call only at its `TOOL_CALL_END`, with the arguments the agent settled on.
 *
 * The agent streams a call's arguments before it checks them. When the repaired call does not
 * continue what was streamed, a `MESSAGES_SNAPSHOT` replaces it (or removes it) before
 * `TOOL_CALL_END`. A surface cannot take back what it drew, so it waits for the final call.
 */
class RenderCalls {
  readonly #held = new Map<string, HeldCall>();

  constructor(
    private readonly plan: RunPlan,
    private readonly encoder: ActivityEncoder,
  ) {}

  async handle(
    agentEvent: BaseEvent,
    producer: StandardUIProducer,
  ): Promise<BaseEvent[]> {
    const event =
      agentEvent.type === EventType.MESSAGES_SNAPSHOT
        ? this.#snapshot(agentEvent)
        : agentEvent;
    const { toolCallId, toolCallName, delta } = event as BaseEvent & {
      toolCallId?: string;
      toolCallName?: string;
      delta?: string;
    };

    if (
      event.type === EventType.TOOL_CALL_START &&
      toolCallId &&
      toolCallName === GENERATIVE_UI_RENDER_TOOL
    ) {
      this.#held.set(toolCallId, { start: event, args: '', withdrawn: false });
      return [event];
    }
    const call = toolCallId ? this.#held.get(toolCallId) : undefined;
    if (call && event.type === EventType.TOOL_CALL_ARGS) {
      call.args += delta ?? '';
      return [event];
    }
    if (call && toolCallId && event.type === EventType.TOOL_CALL_END) {
      this.#held.delete(toolCallId);
      if (call.withdrawn) return [event];
      return this.#draw(toolCallId, call, event, producer);
    }
    if (
      event.type === EventType.RUN_FINISHED ||
      event.type === EventType.RUN_ERROR
    )
      // A call that never ended was cut off: nothing to draw.
      this.#held.clear();
    return passThrough(event, await producer.transform(event));
  }

  /**
   * A snapshot from the agent: it corrects or removes the calls still held, and gets the
   * thread's surfaces it lacks, each right after the message that made it.
   */
  #snapshot(event: BaseEvent): BaseEvent {
    const messages = asArray(asObject(event)?.['messages']) as
      Message[] | undefined;
    if (!messages) return event;
    const calls = new Map<string, string>();
    for (const message of messages)
      if (message.role === 'assistant')
        for (const call of message.toolCalls ?? [])
          calls.set(call.id, call.function.arguments);
    for (const [id, held] of this.#held) {
      const args = calls.get(id);
      if (args === undefined) held.withdrawn = true;
      else held.args = args;
    }
    const stored = this.encoder.activityMessages() as ActivityMessage[];
    return {
      ...event,
      messages: withActivities(messages, stored),
    } as BaseEvent;
  }

  /** The final call, given to the producer as one piece: the surface and the tool result. */
  async #draw(
    toolCallId: string,
    call: HeldCall,
    end: BaseEvent,
    producer: StandardUIProducer,
  ): Promise<BaseEvent[]> {
    const { args } = repairCall(
      this.#withoutTarget(toolCallId, call.args),
      toolCallId,
      this.plan.repair,
    );
    const produced: BaseEvent[] = [];
    for (const hidden of [
      call.start,
      { type: EventType.TOOL_CALL_ARGS, toolCallId, delta: args } as BaseEvent,
    ])
      produced.push(
        ...(await producer.transform(hidden)).filter((e) => e !== hidden),
      );
    return [...produced, ...passThrough(end, await producer.transform(end))];
  }

  /** Reads the `target` of a call, for an app with targets, and leaves it out of the document. */
  #withoutTarget(toolCallId: string, args: string): string {
    if (this.plan.targetIds.size === 0) return args;
    try {
      const parsed = asObject(JSON.parse(args));
      if (!parsed) return args;
      const { target, ...rest } = parsed;
      if (typeof target === 'string' && this.plan.targetIds.has(target))
        this.plan.surfaceTargets.set(toolCallId, target);
      return JSON.stringify(rest);
    } catch {
      // Not JSON: the producer reports it as the call's issue.
      return args;
    }
  }
}

/** The catalog's view of a call, for {@link repairCall}. */
interface Repair {
  /** The props of each component type, and which of them it requires. */
  readonly types: ReadonlyMap<
    string,
    {
      readonly props: ReadonlySet<string>;
      readonly required: ReadonlySet<string>;
    }
  >;
  /** The issues of a list of A2UI messages; none when the catalog draws them. */
  readonly validate: (messages: unknown) => readonly RepairIssue[];
}

/** An issue of the catalog with a call: its message, and where it is. */
interface RepairIssue {
  readonly code?: string | undefined;
  readonly message: string;
  readonly path?: readonly unknown[] | undefined;
}

/** The most issues {@link GenerativeUi.check} tells the model at once. */
const MAX_REPORTED_ISSUES = 3;

/**
 * What a sandbox page draws that a component of the catalog draws better: by the library it
 * loads, or the name of the element it draws in (`id="chart"`, `class="bar-chart"`).
 */
const COMPONENT_PAGES = [
  {
    component: 'Chart',
    what: 'chart',
    pattern: /chart|\b(d3|echarts|plotly|apexcharts|highcharts|vega)\b/i,
  },
  {
    component: 'Map',
    what: 'map',
    pattern:
      /leaflet|maplibre|mapbox|openlayers|google\.maps|openstreetmap|\bid\s*=\s*\\?['"]?map\b/i,
  },
] as const;

/** `messages[0].createSurface.components[1].format` for an issue's path. */
function pathText(path: readonly unknown[]): string {
  return path.reduce<string>((text, step) => {
    const key = asObject(step)?.['key'] ?? step;
    return typeof key === 'number'
      ? `${text}[${key}]`
      : `${text}.${String(key)}`;
  }, 'messages');
}

/** The most times {@link repairCall} drops the props the catalog rejects, and checks again. */
const REPAIR_ROUNDS = 3;

/**
 * The call with the slips of small models mended, where the meaning is plain:
 *
 * - A message without `"version"` gets A2UI's version: there is only one.
 * - A `createSurface` without `"surfaceId"` gets the call's: the surface is the call's anyway.
 * - A child named in an object (`{ "componentId": "title" }`) is its id, and a `children`
 *   string is a list of ids.
 * - A child written inline in `children` or `child` moves into the list of components, and a
 *   component written inside `"component": {…}` comes out of it. A component written as a
 *   message of its own (a bracket closed too early) joins the components before it.
 * - A component the catalog lacks that holds others (`Card`, `Section`) becomes a Column.
 * - In `children`, a nested list is flattened; a component written twice keeps its first copy;
 *   in a new surface, a child id that names no component, or one listed before, goes.
 * - A new surface without a "root" component gets one: its only top-level component, or a
 *   Column of them. With a root, a top-level component nothing shows joins its children.
 * - Props nested in `"props": {…}` move onto their component, for components that have no
 *   prop named `props`. A prop written on the component itself wins.
 * - A prop the component lacks goes, and so does an optional prop with a plain value the
 *   catalog rejects (a typo in a value): the component draws without it. A required prop, or a
 *   list or an object the component has, stays, and the call fails with its issue.
 */
function repairCall(
  args: string,
  toolCallId: string,
  repair: Repair | undefined,
): { readonly args: string; readonly issues: readonly RepairIssue[] } {
  let parsed: JsonObject | undefined;
  try {
    parsed = asObject(JSON.parse(args));
  } catch {
    // Not JSON: the producer reports it as the call's issue.
  }
  const found = asArray(parsed?.['messages']);
  if (!parsed || !found || !repair) return { args, issues: [] };
  // A copy: dropping a prop must not touch the call as the model wrote it.
  const messages = withStrays(structuredClone(found)).map((message) =>
    mendMessage(message, toolCallId, repair),
  );
  let issues = repair.validate(messages);
  for (let round = 0; round < REPAIR_ROUNDS; round++) {
    const dropped = issues.filter((issue) =>
      dropOptionalProp(messages, issue, repair),
    );
    if (dropped.length === 0) break;
    issues = repair.validate(messages);
  }
  const mended = JSON.stringify({ ...parsed, messages });
  return {
    args: mended === JSON.stringify(parsed) ? args : mended,
    issues,
  };
}

/** One message with its version, its surface id and its components' props in place. */
function mendMessage(
  message: unknown,
  toolCallId: string,
  repair: Repair,
): unknown {
  const value = asObject(message);
  if (!value) return message;
  return Object.fromEntries(
    Object.entries({ version: A2UI_VERSION, ...value }).map(([key, body]) => {
      const operation = asObject(body);
      if (!operation) return [key, body];
      const components = asArray(operation['components']);
      return [
        key,
        {
          ...(key === 'createSurface' && { surfaceId: toolCallId }),
          ...operation,
          ...(components && {
            components: withRoot(
              key,
              hoistChildren(components).map((component) =>
                asLayout(flattenProps(component, repair), repair),
              ),
              repair,
            ),
          }),
        },
      ];
    }),
  );
}

/**
 * The components of a new surface with a root: the surface draws the component with the id
 * "root", and shows nothing without one. A single top-level component (no other names it as a
 * child) becomes the root; several go into a Column root, in their order.
 */
function withRoot(
  operation: string,
  written: readonly unknown[],
  repair: Repair,
): unknown[] {
  const ids = written.map((component) => asString(asObject(component)?.['id']));
  if (operation !== 'createSurface') return [...written];
  const components = withoutDangling(written, ids);
  const children = new Set(
    components.flatMap((component) => {
      const value = asObject(component);
      return [value?.['child'], ...(asArray(value?.['children']) ?? [])].filter(
        (child): child is string => typeof child === 'string',
      );
    }),
  );
  const top = ids.filter(
    (id): id is string => id !== undefined && !children.has(id),
  );
  if (ids.includes(GENERATIVE_UI_ROOT_ID))
    return withOrphans(components, ids, top);
  if (top.length === 1)
    return components.map((component, index) =>
      ids[index] === top[0]
        ? { ...asObject(component), id: GENERATIVE_UI_ROOT_ID }
        : component,
    );
  if (top.length > 1 && repair.types.has('Column'))
    return [
      { id: GENERATIVE_UI_ROOT_ID, component: 'Column', children: top },
      ...components,
    ];
  return [...components];
}

/**
 * The components of a new surface without child ids that name no component, or a component
 * already in the list: the renderer draws no surface with one (Gemma 4 once wrote `"children:"`
 * into a list, then the list again).
 */
function withoutDangling(
  components: readonly unknown[],
  ids: readonly (string | undefined)[],
): unknown[] {
  const known = new Set(ids);
  return components.map((component) => {
    const value = asObject(component);
    const children = asArray(value?.['children']);
    if (!value || !children) return component;
    const listed = new Set<string>();
    const kept = children.filter((child) => {
      if (typeof child !== 'string') return true;
      if (!known.has(child) || listed.has(child)) return false;
      listed.add(child);
      return true;
    });
    return kept.length === children.length
      ? component
      : { ...value, children: kept };
  });
}

/**
 * A new surface's root with the other top-level components as its last children: the surface
 * draws only what the root holds, and Gemma 4 closes the root's children too early. Only for a
 * root with a list of children that nothing else holds.
 */
function withOrphans(
  components: readonly unknown[],
  ids: readonly (string | undefined)[],
  top: readonly string[],
): unknown[] {
  const orphans = top.filter((id) => id !== GENERATIVE_UI_ROOT_ID);
  if (orphans.length === 0 || !top.includes(GENERATIVE_UI_ROOT_ID))
    return [...components];
  return components.map((component, index) => {
    const root = asObject(component);
    const children = asArray(root?.['children']);
    return ids[index] === GENERATIVE_UI_ROOT_ID && children
      ? { ...root, children: [...children, ...orphans] }
      : component;
  });
}

/**
 * The messages with a component written as a message of its own moved into the components of
 * the message before it: `[{ createSurface: { components: [root] } }, { id: "form", component:
 * "Column" }]`, from a bracket closed too early.
 */
function withStrays(messages: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  let components: unknown[] | undefined;
  for (const message of messages) {
    const value = unwrapped(message);
    if (value && typeof value['component'] === 'string' && components) {
      components.push(value);
      continue;
    }
    out.push(message);
    const operation = asObject(
      asObject(message)?.['createSurface'] ??
        asObject(message)?.['updateComponents'],
    );
    components = asArray(operation?.['components']) as unknown[] | undefined;
  }
  return out;
}

/**
 * A component the catalog lacks that holds others, as a Column of them: `Card` with
 * `"children"` or `"child"`. Its other props go as the catalog rejects them.
 */
function asLayout(component: unknown, repair: Repair): unknown {
  const value = asObject(component);
  const type = asString(value?.['component']);
  if (!value || !type || repair.types.has(type) || !repair.types.has('Column'))
    return component;
  const { child, ...rest } = value;
  const children =
    asArray(value['children']) ?? (typeof child === 'string' ? [child] : []);
  return children.length === 0
    ? component
    : { ...rest, component: 'Column', children };
}

/**
 * The components with every child written inline moved into the list: `"children": [{ "id":
 * "map", "component": "Map", … }]` becomes `"children": ["map"]` and a component "map". A child
 * without an id gets one from its parent's. Children that are ids stay as they are.
 */
function hoistChildren(components: readonly unknown[]): unknown[] {
  const list: unknown[] = [];
  const seen = new Set<string>();
  const add = (component: unknown, fallbackId: string): string | undefined => {
    const value = unwrapped(component);
    if (!value || typeof value['component'] !== 'string') return undefined;
    // Gemma 4 writes `"componentId"` for the id.
    const { componentId, ...rest } = value;
    const id = asString(value['id']) ?? asString(componentId) ?? fallbackId;
    const inline: [unknown, string][] = [];
    const refer = (child: unknown, index: number): unknown => {
      const inner = unwrapped(child);
      // Gemma 4 E4B names a child in an object: `{ "componentId": "title" }` is the id "title".
      if (inner && inner['component'] === undefined && !('path' in inner))
        return asString(inner['id']) ?? asString(inner['componentId']) ?? child;
      if (!inner || typeof inner['component'] !== 'string') return child;
      const childId =
        asString(inner['id']) ??
        asString(inner['componentId']) ??
        `${id}_${index}`;
      inline.push([child, childId]);
      return childId;
    };
    // Gemma 4 writes a component again, changed, further on: the first one stays.
    if (seen.has(id)) return id;
    seen.add(id);
    // A list in the list: `"children": [a, [b, c]]`. A list as one string: `"title, name"`.
    const written = value['children'];
    const children = (
      typeof written === 'string'
        ? written.split(/[\s,]+/).filter((id) => id)
        : asArray(written)
    )?.flat(Infinity);
    list.push({
      ...(asString(value['id']) === undefined ? rest : value),
      id,
      ...(children && { children: children.map(refer) }),
      ...(asObject(value['child']) && { child: refer(value['child'], 0) }),
    });
    for (const [child, childId] of inline) add(child, childId);
    return id;
  };
  components.forEach((component, index) => {
    if (add(component, `component_${index}`) === undefined)
      list.push(component);
  });
  return list;
}

/**
 * A component as an object, with one written inside `"component": {…}` taken out of it:
 * `{ "component": { "id": "map", "component": "Map" }, "markers": […] }` is the Map.
 */
function unwrapped(component: unknown): JsonObject | undefined {
  let value = asObject(component);
  for (;;) {
    const inner = asObject(value?.['component']);
    if (!value || !inner || typeof inner['component'] !== 'string')
      return value;
    const rest = Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== 'component'),
    );
    value = { ...rest, ...inner };
  }
}

/** A component with the props nested in `"props": {…}` on the component itself. */
function flattenProps(component: unknown, repair: Repair): unknown {
  const value = asObject(component);
  const nested = asObject(value?.['props']);
  const type = repair.types.get(asString(value?.['component']) ?? '');
  if (!value || !nested || !type || type.props.has('props')) return component;
  const own = Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== 'props'),
  );
  return { ...nested, ...own };
}

/**
 * Drops the prop an issue points at (`[message, operation, "components", index, prop]`) when
 * its component does not require it. True when it dropped one.
 */
function dropOptionalProp(
  messages: unknown[],
  issue: RepairIssue,
  repair: Repair,
): boolean {
  const keys = (issue.path ?? []).map(
    (step) => asObject(step)?.['key'] ?? step,
  );
  const [message, operation, list, index, prop] = keys;
  // An action that calls a function the catalog lacks (`"onClick": { "functionCall": { "@call":
  // "alert" } }`) can never run: its issue points into the prop.
  const call = issue.code === 'UNKNOWN_FUNCTION';
  if (
    (call ? keys.length < 5 : keys.length !== 5) ||
    list !== 'components' ||
    typeof prop !== 'string'
  )
    return false;
  const body = asObject(
    asObject(messages[Number(message)])?.[String(operation)],
  );
  const components = asArray(body?.['components']);
  const component = asObject(components?.[Number(index)]);
  const type = repair.types.get(asString(component?.['component']) ?? '');
  // Of a prop the component has, only a plain value: a list or an object holds the model's data
  // (the markers of a map), and its issue may be one item. The call fails then, and the model
  // learns why. A prop the component lacks (`onClick` on a Text) draws nothing anyway.
  const value = component?.[prop];
  const own = type?.props.has(prop) ?? true;
  if (
    !component ||
    value === undefined ||
    (own && !call && typeof value === 'object' && value !== null) ||
    prop === 'id' ||
    prop === 'component' ||
    // The layout: a call that loses it draws an empty box.
    prop === 'children' ||
    prop === 'child' ||
    type?.required.has(prop)
  )
    return false;
  delete component[prop];
  return true;
}

/** What the producer returned for an event, with the agent's own event in its place. */
function passThrough(event: BaseEvent, produced: BaseEvent[]): BaseEvent[] {
  return produced.includes(event) ? produced : [event, ...produced];
}

/** The snapshot's messages with the thread's stored surfaces they lack. */
function withActivities(
  messages: Message[],
  stored: readonly ActivityMessage[],
): Message[] {
  const known = new Set(messages.map(({ id }) => id));
  const missing = stored.filter(({ id }) => !known.has(id));
  if (missing.length === 0) return messages;
  const after = new Map<number, ActivityMessage[]>();
  for (const activity of missing) {
    const index = sourceIndex(messages, activity);
    after.set(index, [...(after.get(index) ?? []), activity]);
  }
  return [
    ...messages.flatMap((message, index) => [
      message,
      ...(after.get(index) ?? []),
    ]),
    ...(after.get(-1) ?? []),
  ];
}

/** The index of the message that made a surface: its tool call, its result, or its id; or -1. */
function sourceIndex(messages: Message[], activity: ActivityMessage): number {
  const toolCallId = asString(
    asObject(asObject(activity.content)?.['attribution'])?.['toolCallId'],
  );
  if (toolCallId !== undefined) {
    const caller = messages.findIndex(
      (message) =>
        message.role === 'assistant' &&
        (message.toolCalls ?? []).some(({ id }) => id === toolCallId),
    );
    if (caller !== -1) return caller;
    const result = messages.findIndex(
      (message) => message.role === 'tool' && message.toolCallId === toolCallId,
    );
    if (result !== -1) return result;
  }
  const surfaceId = surfaceIdOf(activity.id);
  return messages.findIndex(({ id }) => id === surfaceId);
}
