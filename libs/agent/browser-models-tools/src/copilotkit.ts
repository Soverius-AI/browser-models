/**
 * `@soverius-ai/browser-models-tools/copilotkit`: CopilotKit's generative UI for an agent in the page:
 * the A2UI components (`GenerativeUi`) and Open Generative UI (`OpenGenerativeUi`).
 *
 * @module copilotkit
 */
import {
  EventType,
  Middleware,
  type AbstractAgent,
  type BaseEvent,
  type RunAgentInput,
} from '@ag-ui/client';
import { concat, concatMap, delay, of, type ObservableInput } from 'rxjs';
import { asArray, asObject, asString } from './lib/json.ts';
import { closeJson } from './lib/partial-json.ts';

import { SANDBOXED_UI_TOOL } from './lib/generative-ui.ts';

export {
  GenerativeUi,
  type GenerativeUiOptions,
  type GuideMode,
} from './lib/generative-ui.ts';
export { GenerativeUiSkill } from './lib/generative-ui-skill.ts';
export { SandboxedUiCheck } from './lib/sandboxed-ui-check.ts';

/** The tool CopilotKit registers when `openGenerativeUI` is set, and the activity it renders. */
const TOOL_NAME = SANDBOXED_UI_TOOL;
const ACTIVITY_TYPE = 'open-generative-ui';
/**
 * The heights the sandbox may start at. CopilotKit keeps the iframe at the model's
 * `initialHeight` until the page is done, and for good when the call never ends; a page with a
 * `100vh` element even measures that tall. A small model writes any number there: Gemma 4 E2B
 * once wrote one that made the iframe 4.8 million pixels tall.
 */
const MIN_INITIAL_HEIGHT = 40;
const MAX_INITIAL_HEIGHT = 800;
/** How much more HTML is worth an update while the call streams. */
const HTML_STEP = 400;
/**
 * How long CopilotKit may take to start its sandbox once the HTML is complete. It measures the
 * page's height once, when generation ends, and only if the sandbox exists by then.
 */
const SANDBOX_START_MS = 1000;

/** The tool calls in a `MESSAGES_SNAPSHOT`, as far as this module reads them. */
function correctedCalls(
  event: unknown,
): { readonly id: string; readonly arguments: string }[] {
  return (asArray(asObject(event)?.['messages']) ?? [])
    .flatMap((message) => asArray(asObject(message)?.['toolCalls']) ?? [])
    .flatMap((toolCall) => {
      const call = asObject(toolCall);
      const id = asString(call?.['id']);
      const args = asString(asObject(call?.['function'])?.['arguments']);
      return id !== undefined && args !== undefined
        ? [{ id, arguments: args }]
        : [];
    });
}

/**
 * Lets the page scroll when it grows past its frame. CopilotKit sizes the frame once, when the
 * page is written, and hides its scrollbars: what the page shows later, such as the result of a
 * calculator, would be cut off. Its rule is `html, body { overflow: hidden !important }`; these
 * selectors weigh more.
 */
const SCROLL_WHEN_TALLER =
  ':root:root, body:not(:root) { overflow: auto !important; }';

/** What the model has written of the tool's arguments so far. A wrong type counts as not written. */
function sandboxArguments(written: Record<string, unknown>) {
  const { initialHeight } = written;
  const expressions = asArray(written['jsExpressions']);
  return {
    initialHeight:
      typeof initialHeight === 'number' && Number.isFinite(initialHeight)
        ? Math.min(
            Math.max(Math.round(initialHeight), MIN_INITIAL_HEIGHT),
            MAX_INITIAL_HEIGHT,
          )
        : undefined,
    css: asString(written['css']),
    html: asString(written['html']),
    jsFunctions: asString(written['jsFunctions']),
    jsExpressions: expressions?.every((item) => typeof item === 'string')
      ? expressions
      : undefined,
  };
}

/**
 * CopilotKit's Open Generative UI for an agent that runs in the browser.
 *
 * The model calls `generateSandboxedUi` with CSS, HTML and JavaScript. CopilotKit shows that in a
 * sandboxed iframe (JetBrains websandbox) from `open-generative-ui` activity messages. Its
 * server runtime normally writes those messages; that code needs Node, so this middleware does
 * the same job in the page: while the tool call streams, it reports what has arrived. The
 * scripts run only once the agent has checked the call, so a broken or repaired script never
 * runs twice.
 *
 * ```ts
 * import { OpenGenerativeUi } from '@soverius-ai/browser-models-tools/copilotkit';
 *
 * agent.use(new OpenGenerativeUi());
 * // and switch the feature on in CopilotKit: `openGenerativeUI: {}` on the provider
 * ```
 */
export class OpenGenerativeUi extends Middleware {
  /**
   * What the model reads of `generateSandboxedUi`. CopilotKit's own description is some 3,000
   * characters of rules for large models; a small one takes "generate parameters in exactly this
   * order" for an order to write the arguments into its reply, and calls no tool. The design
   * rules come with CopilotKit's `designSkill`.
   */
  static readonly #description =
    'Shows a small web page you write, in a sandboxed frame: a calculator, a form or a small app the user asks you to build. Arguments, in this order: initialHeight in pixels, css, html, jsFunctions (the functions the page needs) and jsExpressions (calls of those functions; the first one sets the page up, for example ["init()"]). The scripts run once the html is on the page. The page cannot use storage, cookies or requests to this site.';

  /** Passes the agent's events on and adds the `open-generative-ui` activity messages. */
  // Typed through the base class: the declarations name no rxjs of their own.
  run(
    input: RunAgentInput,
    next: AbstractAgent,
  ): ReturnType<Middleware['run']> {
    const calls = new SandboxCalls();
    const tools = input.tools.map((tool) =>
      tool.name === TOOL_NAME
        ? { ...tool, description: OpenGenerativeUi.#description }
        : tool,
    );
    return this.runNext({ ...input, tools }, next).pipe(
      concatMap((event) => calls.handle(event)),
    );
  }
}

/** The sandbox tool calls of one run, and the activity updates for them. */
class SandboxCalls {
  readonly #calls = new Map<string, SandboxCall>();
  /** The calls in the snapshot the agent just sent; undefined after any other event. */
  #snapshotCalls: ReadonlySet<string> | undefined;

  /** The event, with an activity update next to it when it belongs to a sandbox tool call. */
  handle(event: BaseEvent): ObservableInput<BaseEvent> {
    const snapshotCalls = this.#snapshotCalls;
    this.#snapshotCalls = undefined;
    const { type, toolCallId, toolCallName, delta } = event as BaseEvent & {
      toolCallId?: string;
      toolCallName?: string;
      delta?: string;
    };
    if (type === EventType.MESSAGES_SNAPSHOT) {
      const corrected = correctedCalls(event);
      this.#snapshotCalls = new Set(corrected.map(({ id }) => id));
      // The agent corrects a streamed call this way after repairing it: show the corrected page.
      const updates = corrected.flatMap(({ id, arguments: json }) => {
        const open = this.#calls.get(id);
        open?.replace(json);
        return open ? [open.activity('generating')] : [];
      });
      return [event, ...updates];
    }
    if (!toolCallId) return [event];

    if (type === EventType.TOOL_CALL_START && toolCallName === TOOL_NAME) {
      const call = new SandboxCall(toolCallId);
      this.#calls.set(toolCallId, call);
      // The activity goes first, so the sandbox sits above the tool call in the chat.
      return [call.activity('generating'), event];
    }
    const call = this.#calls.get(toolCallId);
    if (!call) return [event];
    if (type === EventType.TOOL_CALL_ARGS) {
      call.write(delta ?? '');
      const update = call.progress();
      return update ? [event, update] : [event];
    }
    if (type === EventType.TOOL_CALL_END) {
      this.#calls.delete(toolCallId);
      // The agent takes a call back (cut off, or not repairable) with a snapshot without it,
      // then ends it. Its script is incomplete: it must not run.
      const withdrawn =
        snapshotCalls !== undefined && !snapshotCalls.has(toolCallId);
      return concat(call.end(withdrawn ? 'withdrawn' : 'done'), [event]);
    }
    return [event];
  }
}

/** The arguments of one `generateSandboxedUi` call while they stream in. */
class SandboxCall {
  readonly #messageId: string;
  #json = '';
  #written: Record<string, unknown> = {};
  /** The HTML in the pieces it arrived in: the renderer appends each new piece. */
  readonly #html: string[] = [];
  #htmlLength = 0;
  /** What the last update showed, to send the next one only when something visible changed. */
  #shown = { keys: 0, html: 0 };
  /** When an update first showed the HTML complete, which starts CopilotKit's sandbox. */
  #htmlCompleteAt: number | undefined;

  constructor(toolCallId: string) {
    this.#messageId = `${toolCallId}-activity`;
  }

  write(delta: string): void {
    this.#json += delta;
  }

  /**
   * An update while the call streams, or undefined when nothing visible changed: a parameter
   * started or finished, or {@link HTML_STEP} more characters of HTML.
   * Every update carries the whole page so far, and the client checks and stores each one, so
   * one per token would grow with the square of the page.
   */
  progress(): BaseEvent | undefined {
    const written = this.#read();
    const args = sandboxArguments(written);
    const now = {
      keys: Object.keys(written).length,
      html: args.html?.length ?? 0,
    };
    const shown = this.#shown;
    if (now.keys === shown.keys && now.html - shown.html < HTML_STEP)
      return undefined;
    this.#shown = now;
    return this.activity('generating');
  }

  /** Replaces what was streamed with the complete, repaired arguments. */
  replace(json: string): void {
    this.#json = json;
    const html = sandboxArguments(this.#read()).html ?? '';
    // The pieces shown so far only stay when the repaired HTML continues them.
    if (!html.startsWith(this.#html.join(''))) {
      this.#html.length = 0;
      this.#htmlLength = 0;
    }
  }

  /**
   * The updates that end the call. A call that arrives whole, as from an engine with native
   * tools, would end before CopilotKit's sandbox exists, and the page would stay at its initial
   * height: the whole page is shown as still generating until the sandbox had time to start.
   */
  end(state: 'done' | 'withdrawn'): ObservableInput<BaseEvent> {
    const ended = this.activity(state);
    const wait =
      (this.#htmlCompleteAt ?? -Infinity) + SANDBOX_START_MS - Date.now();
    if (wait <= 0) return [ended];
    return concat([this.activity(state, true)], of(ended).pipe(delay(wait)));
  }

  /**
   * The activity message with everything that has arrived. `done`: the call is complete.
   * `withdrawn`: the agent took the call back; the page stays as far as it got, its script
   * does not run. `generating`: what the renderer is told; it measures the page when that ends.
   */
  activity(
    state: 'generating' | 'done' | 'withdrawn',
    generating = state === 'generating',
  ): BaseEvent {
    const done = state !== 'generating';
    // Scripts run once the agent has checked the call: what streams may still be repaired, and
    // the sandbox cannot take back a script it ran.
    const scripts = state === 'done';
    const written = this.#read();
    const args = sandboxArguments(written);
    // The model writes the parameters in order: all but the last one are finished.
    const keys = Object.keys(written);
    const finished = (key: string) =>
      keys.includes(key) && (done || key !== keys.at(-1));

    const html = args.html ?? '';
    if (html.length > this.#htmlLength) {
      this.#html.push(html.slice(this.#htmlLength));
      this.#htmlLength = html.length;
    }
    if (this.#html.length > 0 && finished('html'))
      this.#htmlCompleteAt ??= Date.now();

    return {
      type: EventType.ACTIVITY_SNAPSHOT,
      messageId: this.#messageId,
      activityType: ACTIVITY_TYPE,
      content: {
        initialHeight: args.initialHeight,
        generating,
        ...(finished('css') && {
          css: `${args.css ?? ''}\n${SCROLL_WHEN_TALLER}`,
          cssComplete: true,
        }),
        ...(this.#html.length > 0 && { html: [...this.#html] }),
        ...(finished('html') && { htmlComplete: true }),
        ...(scripts &&
          keys.includes('jsFunctions') && {
            jsFunctions: args.jsFunctions,
            jsFunctionsComplete: true,
          }),
        ...(scripts &&
          keys.includes('jsExpressions') && {
            jsExpressions: args.jsExpressions ?? [],
            jsExpressionsComplete: true,
          }),
      },
    } as BaseEvent;
  }

  /**
   * The arguments object so far. The JSON is cut off mid-way while the call streams; when a cut
   * cannot be read, the last readable state stays.
   */
  #read(): Record<string, unknown> {
    try {
      const written = asObject(JSON.parse(closeJson(this.#json).json || '{}'));
      if (written) this.#written = written;
    } catch {
      // Keep what was readable before.
    }
    return this.#written;
  }
}
