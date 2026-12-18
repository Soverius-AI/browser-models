import type { BaseEvent, RunAgentInput } from '@ag-ui/client';
import { ActivityEncoder, SurfaceStream } from '@standard_ui/ag-ui';
import { asObject, type JsonObject } from '../json.ts';
import type { ExpressCatalog } from './catalog.ts';
import { Draft } from './draft.ts';
import { A2uiOperations } from './operations.ts';
import { Prose } from './prose.ts';
import type { ViewSource } from './turns.ts';

/** A view on the page, and what it was built from. */
export interface View {
  /** The A2UI messages that built it, in order. */
  readonly operations: JsonObject[];
  /** Its Express, for the next request that changes it. */
  source: string;
  /** The requests behind it, so that an answer knows facts no submitted value holds. */
  request: string;
}

/** An action of a view, as the page sends it with the run that answers it. */
export type SubmittedAction = NonNullable<
  NonNullable<ReturnType<ActivityEncoder['read']>['envelope']>['action']
>;

/** The views of one thread: what the page holds of them, and how a run changes them. */
export class ExpressThread {
  /** How much of a view's Express and of the requests behind it the model reads again. */
  static readonly #SOURCE_LIMIT = 6000;
  static readonly #REQUEST_LIMIT = 800;

  /** The Standard UI encoder: it keeps the surfaces as the page holds them. */
  readonly #encoder = new ActivityEncoder();
  readonly #views = new Map<string, View>();
  /** Every id a view was given, also one that never rendered: no id is used twice. */
  readonly #taken = new Set<string>();
  /** The views that ended without rendering: one drawn again replaces what is left of it. */
  readonly #ended = new Set<string>();
  /** A view a run left half written, for example when the user stopped it. */
  #draft: Draft | undefined;

  /**
   * Folds what the user entered into the views. Returns the action the run answers, if one of
   * these views sent it.
   */
  read(input: RunAgentInput): SubmittedAction | undefined {
    const action = this.#encoder.read(input).envelope?.action;
    return action && this.#views.has(action.surfaceId) ? action : undefined;
  }

  view(surfaceId: string): View | undefined {
    return this.#views.get(surfaceId);
  }

  /** The latest views, as a request that may change them reads them. */
  recent(count: number): ViewSource[] {
    return [...this.#views].slice(-count).map(([id, view]) => ({
      id,
      source: view.source,
      values: this.values(id),
    }));
  }

  /** The short id of the next new view: one past the highest `view-N` ever given. */
  nextViewId(): string {
    let highest = 0;
    for (const id of this.#taken) {
      const match = /^view-(\d+)$/.exec(id);
      if (match) highest = Math.max(highest, Number(match[1]));
    }
    return `view-${highest + 1}`;
  }

  /** What a view's inputs hold now: its defaults, and over them what the user entered. */
  values(surfaceId: string): Record<string, unknown> {
    const content = this.#encoder.content(surfaceId);
    return {
      ...asObject(asObject(content?.document)?.['data']),
      ...content?.data,
    };
  }

  /** The messages that built every view on the page. */
  committed(): JsonObject[] {
    return [...this.#views.values()].flatMap((view) => view.operations);
  }

  /** A new attempt writes its view again from the first line. */
  restartDraft(): void {
    this.#draft?.restart();
  }

  /**
   * Draws what the model wrote of a new view so far. The view opens with its first component,
   * and its id is spent from then on.
   */
  preview(
    surfaceId: string,
    catalog: ExpressCatalog,
    operations: readonly JsonObject[],
  ): BaseEvent[] {
    this.#taken.add(surfaceId);
    this.#draft ??= new Draft(surfaceId, catalog, this.#ended.has(surfaceId));
    return this.#encode(this.#draft.preview(operations));
  }

  /** Takes back a view that was being written: its draft never compiled. */
  withdraw(): BaseEvent[] {
    const draft = this.#draft;
    if (!draft) return [];
    this.#draft = undefined;
    this.#ended.add(draft.surfaceId);
    return this.#encode(draft.cancel());
  }

  /**
   * Puts a compiled answer on the page: a new view ends its preview, a view on the page gets
   * the answer's components over its own. Nothing is drawn unless all of it converts.
   *
   * @param reply The answer as the model wrote it.
   * @param userRequest What the user asked for, or nothing when the answer is to an action.
   */
  async *commit(
    catalog: ExpressCatalog,
    operations: readonly JsonObject[],
    reply: string,
    userRequest: string,
  ): AsyncGenerator<BaseEvent> {
    const groups = new Map(
      [...A2uiOperations.bySurface(operations)].map(([surfaceId, own]) => [
        surfaceId,
        A2uiOperations.withSubmitMessages(
          own,
          this.#views.get(surfaceId)?.operations,
        ),
      ]),
    );
    // The SDK accepted the messages; Standard UI must too, before a live view changes: a
    // view that fails an update ends, and takes what the user entered with it.
    for (const [surfaceId, own] of groups) {
      const issues = catalog.issues(surfaceId, own);
      if (issues.length) throw new Error(issues.join('; '));
      if (this.#views.has(surfaceId) && !this.#liveDocument(surfaceId))
        throw new Error(`The view ${surfaceId} is no longer on the page.`);
    }

    if (this.#draft && !groups.has(this.#draft.surfaceId))
      yield* this.withdraw();
    const express = Prose.express(reply);
    for (const [surfaceId, own] of groups) {
      this.#taken.add(surfaceId);
      const view = this.#views.get(surfaceId);
      if (view) {
        yield* this.#change(catalog, surfaceId, own);
        view.operations.push(...own);
        view.source = `${view.source}\n${express}`
          .trim()
          .slice(-ExpressThread.#SOURCE_LIMIT);
        // An action's answer does not change what the view was asked for.
        if (userRequest)
          view.request = `${view.request}\nThen: ${userRequest}`
            .trim()
            .slice(-ExpressThread.#REQUEST_LIMIT);
      } else {
        yield* await this.#create(catalog, surfaceId, own);
        this.#views.set(surfaceId, {
          operations: [...own],
          source: express.slice(-ExpressThread.#SOURCE_LIMIT),
          request: userRequest.slice(-ExpressThread.#REQUEST_LIMIT),
        });
      }
    }
  }

  /** A new view: its preview, or a view that had none, ends as the compiled view. */
  async #create(
    catalog: ExpressCatalog,
    surfaceId: string,
    operations: readonly JsonObject[],
  ): Promise<BaseEvent[]> {
    const draft =
      this.#draft?.surfaceId === surfaceId
        ? this.#draft
        : new Draft(surfaceId, catalog, this.#ended.has(surfaceId));
    if (draft === this.#draft) this.#draft = undefined;
    // A view that fails here has ended: an attempt that draws it again replaces it.
    this.#ended.add(surfaceId);
    const events = this.#encode(await draft.commit(operations));
    this.#ended.delete(surfaceId);
    return events;
  }

  /** A view on the page gets the answer's components over its own. */
  async *#change(
    catalog: ExpressCatalog,
    surfaceId: string,
    operations: readonly JsonObject[],
  ): AsyncGenerator<BaseEvent> {
    const edit = new SurfaceStream({
      adapter: catalog.adapter,
      surfaceId,
      base: this.#liveDocument(surfaceId) ?? {},
    });
    const messages = edit.push(
      A2uiOperations.lines(catalog.updates(surfaceId, operations)),
    );
    const end = await edit.end();
    yield* this.#encode([...messages, ...end.messages]);
    if (end.status !== 'rendered')
      throw new Error(end.issues.map(({ message }) => message).join('; '));
  }

  /** The document of a view the page can still change, or undefined when it has ended. */
  #liveDocument(surfaceId: string): Record<string, unknown> | undefined {
    const content = this.#encoder.content(surfaceId);
    return content?.status === 'ready'
      ? (asObject(content.document) ?? {})
      : undefined;
  }

  /** Standard UI messages as the AG-UI events of this thread's surfaces. */
  #encode(messages: readonly unknown[]): BaseEvent[] {
    return messages.flatMap((message) => {
      const { event } = this.#encoder.encode(message);
      return event ? [event as BaseEvent] : [];
    });
  }
}
