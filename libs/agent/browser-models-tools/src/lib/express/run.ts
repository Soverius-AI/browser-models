import { EventType, type BaseEvent, type RunAgentInput } from '@ag-ui/client';
import { GENERATIVE_UI_CONTEXT_DESCRIPTION } from '@copilotkit/shared';
import type { Observable } from 'rxjs';
import { asArray, asObject, asString, type JsonObject } from '../json.ts';
import type { ExpressCatalog } from './catalog.ts';
import { ExpressCompiler } from './compiler.ts';
import { ExpressMender } from './mender.ts';
import { ExpressModel, RunFailed } from './model.ts';
import { A2uiOperations, ViewComponents } from './operations.ts';
import type { A2uiExpressOptions } from './options.ts';
import {
  A2UI_EXPRESS_EVENT,
  RunProgress,
  type A2uiExpressProgress,
} from './progress.ts';
import type { ExpressThread, SubmittedAction } from './thread.ts';
import { ExpressTurns, type ContextEntry, type Turn } from './turns.ts';

/** One run: the turn for the model, its attempts, and the views that come of them. */
export class ExpressRun {
  /** How often a view that is still being written is drawn again, at most. */
  static readonly #PREVIEW_INTERVAL_MS = 120;
  /** A line repair goes on from the conversation that made the answer, up to this size. */
  static readonly #REPAIR_HISTORY_LIMIT = 28_000;
  /** What an answer shows for a submitted field the user left empty. */
  static readonly #EMPTY_VALUE = 'not provided';

  readonly #input: RunAgentInput;
  readonly #thread: ExpressThread;
  readonly #catalog: Promise<ExpressCatalog>;
  readonly #options: A2uiExpressOptions;
  readonly #model: ExpressModel;
  readonly #progress: RunProgress;
  /** The answer of the current attempt: as the model wrote it, then with its corrected lines. */
  #answer = '';
  /** The texts of the view an action is answered in, by the id of their component. */
  #texts: ReadonlyMap<string, string> = new Map();

  constructor(
    input: RunAgentInput,
    thread: ExpressThread,
    catalog: Promise<ExpressCatalog>,
    options: A2uiExpressOptions,
    infer: (input: RunAgentInput) => Observable<BaseEvent>,
  ) {
    this.#input = input;
    this.#thread = thread;
    this.#catalog = catalog;
    this.#options = options;
    this.#model = new ExpressModel(input, infer);
    this.#progress = new RunProgress(input, options.onProgress);
  }

  /** The client left: the model call ends, and no event goes out any more. */
  stop(): void {
    this.#progress.end('The run was stopped.');
    this.#model.stop();
  }

  async *events(): AsyncGenerator<BaseEvent> {
    const { threadId, runId } = this.#input;
    // One run for the client, however many model calls it takes.
    yield { type: EventType.RUN_STARTED, threadId, runId } as BaseEvent;
    try {
      yield* this.#run();
      yield { type: EventType.RUN_FINISHED, threadId, runId } as BaseEvent;
    } catch (error) {
      // Nobody reads the events of a run the client left: its half-written view stays with
      // the thread, and the next run takes it back.
      if (this.#model.stopped) return;
      const failure =
        error instanceof RunFailed
          ? error.event
          : ({
              type: EventType.RUN_ERROR,
              message: ExpressCompiler.reason(error),
            } as BaseEvent);
      this.#progress.end(
        asString(asObject(failure)?.['message']) ?? 'The model call failed.',
      );
      yield* this.#thread.withdraw();
      yield failure;
    }
  }

  async *#run(): AsyncGenerator<BaseEvent> {
    const thread = this.#thread;
    const action = thread.read(this.#input);
    yield* thread.withdraw();
    const catalog = await this.#catalog;

    const newSurfaceId = thread.nextViewId();
    const surfaceId = action?.surfaceId ?? newSurfaceId;
    const context = (this.#input.context ?? []).filter(
      ({ description }) => description !== GENERATIVE_UI_CONTEXT_DESCRIPTION,
    );
    const userRequest = action ? '' : this.#userRequest();
    const request = action
      ? this.#actionRequest(action, context)
      : this.#creationRequest(userRequest, context, newSurfaceId);
    const guide = catalog.compiler.prompt;
    const system = (await this.#options.prompt?.(guide, this.#input)) ?? guide;
    const maxAttempts = this.#options.maxAttempts ?? 3;

    /** What the compiler said of the attempt before, and the answer it said it of. */
    let rejected: { diagnostic: string; answer: string } | undefined;
    for (let attempt = 1; ; attempt++) {
      this.#progress.report(
        { stage: 'generating', attempt, surfaceId, request, source: '' },
        true,
      );
      const turns: Turn[] = [
        { role: 'user', content: request },
        ...(rejected
          ? [
              {
                role: 'assistant' as const,
                content: rejected.answer.slice(0, 12_000) || '(no reply)',
              },
              {
                role: 'user' as const,
                content: ExpressTurns.repair(rejected.diagnostic),
              },
            ]
          : []),
      ];
      // Only the first answer may speak: a repair's prose is about the repair.
      yield* this.#write(catalog, system, turns, newSurfaceId, attempt === 1);
      try {
        const parsed = yield* this.#compile(
          catalog,
          system,
          turns,
          newSurfaceId,
          attempt,
        );
        if (parsed.operations.length) {
          yield* thread.commit(
            catalog,
            parsed.operations,
            this.#answer,
            userRequest,
          );
          yield this.#finished('rendered');
          return;
        }
        // Prose may answer a message, never an action.
        if (parsed.text && !action && !rejected) {
          yield* thread.withdraw();
          yield this.#finished('answered');
          return;
        }
        throw new Error('The reply has no <a2ui> block.');
      } catch (error) {
        if (error instanceof RunFailed) throw error;
        const diagnostic = ExpressCompiler.reason(error);
        // The same answer again: another attempt would send the same turns and get it back.
        const repeated = rejected?.answer === this.#answer;
        rejected = { diagnostic, answer: this.#answer };
        this.#progress.note(`Attempt ${attempt}: ${diagnostic}`);
        if (attempt >= maxAttempts || repeated) {
          yield* thread.withdraw();
          yield* this.#say(
            `The model's answer did not compile after ${attempt} ${attempt === 1 ? 'attempt' : 'attempts'}: ${diagnostic}`,
          );
          yield this.#finished('failed');
          return;
        }
      }
    }
  }

  /** The conversation so far, as text turns. */
  #conversation(): Turn[] {
    return this.#input.messages.flatMap((message): Turn[] => {
      if (message.role !== 'user' && message.role !== 'assistant') return [];
      const { content } = message;
      // Content may come in parts.
      const text =
        typeof content === 'string'
          ? content
          : (asArray(content) ?? [])
              .map((part) => asString(asObject(part)?.['text']) ?? '')
              .join('');
      return text ? [{ role: message.role, content: text }] : [];
    });
  }

  /** What the user asked for last. */
  #userRequest(): string {
    const asked = this.#conversation().filter(({ role }) => role === 'user');
    return asked.at(-1)?.content.slice(-3000) ?? '';
  }

  /**
   * The turn for a new view or a change: the request, a little of the conversation before it,
   * and the last two views on the page.
   */
  #creationRequest(
    request: string,
    context: readonly ContextEntry[],
    newSurfaceId: string,
  ): string {
    const turns = this.#conversation();
    const lastUser = turns.map(({ role }) => role).lastIndexOf('user');
    return ExpressTurns.creation({
      request,
      earlier: turns
        .slice(0, Math.max(lastUser, 0))
        .slice(-4)
        .map((turn) => ({ ...turn, content: turn.content.slice(0, 400) })),
      context,
      views: this.#thread.recent(2),
      newSurfaceId,
    });
  }

  /** The turn that answers a submitted action inside its view. */
  #actionRequest(
    action: SubmittedAction,
    context: readonly ContextEntry[],
  ): string {
    const { name, surfaceId, params } = action;
    const view = this.#thread.view(surfaceId);
    const components = new ViewComponents(view?.operations);
    const types = components.types();
    // A new name for the outcome, so that it never replaces a component.
    let resultName = 'result';
    for (
      let n = 2;
      Object.keys(types).some(
        (id) => id === resultName || id.startsWith(`${resultName}_`),
      );
      n++
    )
      resultName = `result_${n}`;
    const origin = view?.request ?? '';
    const display = components.display();
    // An id that is also a value of the form means the value.
    const values = this.#thread.values(surfaceId);
    this.#texts = new Map(
      display
        .filter(({ id }) => !(id in values))
        .map(({ id, text, label }) => [id, text ?? label ?? '']),
    );
    // What the event sent; an event that sends nothing means the whole form.
    const submitted =
      params && Object.keys(params).length > 0
        ? params
        : (action.data ?? this.#thread.values(surfaceId));
    return ExpressTurns.action({
      name,
      surfaceId,
      // A field left empty says so. A model that finds no value to show for a field writes a
      // placeholder, a binding or another field's value in its place.
      values: Object.fromEntries(
        Object.entries(submitted).map(([key, value]) => [
          key,
          value === undefined || value === null || value === ''
            ? ExpressRun.#EMPTY_VALUE
            : value,
        ]),
      ),
      origin,
      display,
      guidance: this.#options.guidance?.({ name, surfaceId, origin }),
      context,
      existingTypes: types,
      // Only names the model wrote itself, not the ids of inline components.
      keep: components
        .rootChildren()
        .filter((id) => new RegExp(`^${id} =`, 'm').test(view?.source ?? '')),
      rootLine: components.rootLineWith(resultName),
      resultName,
    });
  }

  /**
   * One answer of the model to its end. A new view is drawn while it streams, as far as the
   * SDK reads it: once the SDK rejects a block its reader ends, and what was drawn stays until
   * the whole answer is checked.
   */
  async *#write(
    catalog: ExpressCatalog,
    system: string,
    turns: readonly Turn[],
    newSurfaceId: string,
    prose: boolean,
  ): AsyncGenerator<BaseEvent> {
    const thread = this.#thread;
    let read: ((chunk: string) => JsonObject[]) | undefined =
      catalog.compiler.stream(newSurfaceId, thread.committed());
    thread.restartDraft();
    const pending: JsonObject[] = [];
    let drawn = 0;
    const draw = (): BaseEvent[] => {
      if (pending.length === 0) return [];
      drawn = performance.now();
      return thread.preview(newSurfaceId, catalog, pending.splice(0));
    };
    this.#answer = yield* this.#model.write(system, turns, {
      prose,
      onChunk: (chunk, text) => {
        this.#progress.report({ source: text });
        try {
          for (const operation of read?.(chunk) ?? [])
            // A change to a view on the page waits until the whole answer compiled.
            if (A2uiOperations.surfaceId(operation) === newSurfaceId)
              pending.push(operation);
        } catch {
          read = undefined;
        }
        // Every token would draw the view again: draw at most once per interval.
        return performance.now() - drawn >= ExpressRun.#PREVIEW_INTERVAL_MS
          ? draw()
          : [];
      },
    });
    yield* draw();
    this.#progress.report({ source: this.#answer }, true);
  }

  /**
   * Checks the answer as a whole. A slip of notation the run can mend, it mends. Any other line
   * the compiler rejects goes back to the model alone, the correction takes its place, and the
   * answer is checked again.
   *
   * @param turns The turns that made the answer.
   */
  async *#compile(
    catalog: ExpressCatalog,
    system: string,
    turns: readonly Turn[],
    newSurfaceId: string,
    attempt: number,
  ): AsyncGenerator<BaseEvent, { operations: JsonObject[]; text: string }> {
    const { compiler } = catalog;
    const repairs: Turn[] = [
      ...turns,
      { role: 'assistant', content: this.#answer },
    ];
    const cited = ExpressMender.withTexts(this.#answer, this.#texts);
    if (cited !== undefined)
      this.#mend(
        cited,
        `Attempt ${attempt}: A binding names a text of the view, where no value is. The text was written in its place.`,
      );
    let fixes = 0;
    for (;;) {
      try {
        return compiler.parse(
          this.#answer,
          newSurfaceId,
          this.#thread.committed(),
        );
      } catch (error) {
        const diagnostic = ExpressCompiler.reason(error);
        const mended = compiler.mend(this.#answer, error);
        if (mended !== undefined) {
          this.#mend(
            mended,
            `Attempt ${attempt}: ${diagnostic} Mended without the model.`,
          );
          continue;
        }
        const line =
          fixes++ < (this.#options.maxLineFixes ?? 3)
            ? compiler.invalidLine(error)
            : undefined;
        if (!line) throw error;
        const turn: Turn = {
          role: 'user',
          content: ExpressTurns.lineRepair({ line: line.text, diagnostic }),
        };
        repairs.push(turn);
        this.#progress.report({ stage: 'repairing' }, true);
        // The correction goes on from the conversation that made the answer, so an engine that
        // keeps a conversation's cache reads only the small turn. One too large for that
        // sends the turn alone.
        const size = repairs.reduce(
          (sum, { content }) => sum + content.length,
          0,
        );
        const correction = yield* this.#model.write(
          system,
          size > ExpressRun.#REPAIR_HISTORY_LIMIT ? [turn] : repairs,
          { prose: false },
        );
        repairs.push({ role: 'assistant', content: correction });
        this.#progress.note(
          `Attempt ${attempt}, line ${line.index + 1}: ${diagnostic} Corrected: ${correction.trim()}`,
        );
        const swapped = compiler.hotSwap(this.#answer, line, correction);
        // The same line again: asking once more would get it a third time.
        if (swapped === undefined || swapped === this.#answer) throw error;
        this.#answer = swapped;
        this.#progress.report({ source: swapped }, true);
      }
    }
  }

  /** Goes on with a mended answer in place of the model's, and notes why. */
  #mend(answer: string, note: string): void {
    this.#progress.note(note);
    this.#answer = answer;
    this.#progress.report({ source: answer }, true);
  }

  /** A short message of the assistant, whole. */
  *#say(text: string): Generator<BaseEvent> {
    const messageId = crypto.randomUUID();
    yield {
      type: EventType.TEXT_MESSAGE_START,
      messageId,
      role: 'assistant',
    } as BaseEvent;
    yield {
      type: EventType.TEXT_MESSAGE_CONTENT,
      messageId,
      delta: text,
    } as BaseEvent;
    yield { type: EventType.TEXT_MESSAGE_END, messageId } as BaseEvent;
  }

  /** The end of a run: the last progress, also as a custom event. */
  #finished(stage: A2uiExpressProgress['stage']): BaseEvent {
    return {
      type: EventType.CUSTOM,
      name: A2UI_EXPRESS_EVENT,
      value: this.#progress.report({ stage }, true),
    } as BaseEvent;
  }
}
