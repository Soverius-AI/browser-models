import {
  Middleware,
  type AbstractAgent,
  type BaseEvent,
  type RunAgentInput,
} from '@ag-ui/client';
import {
  envelopeToManifest,
  readCopilotKitUIEnvelope,
} from '@copilotkit/shared';
import { Observable } from 'rxjs';
import { ExpressCatalog, type Manifest } from './catalog.ts';
import type { A2uiExpressOptions } from './options.ts';
import { ExpressRun } from './run.ts';
import { ExpressThread } from './thread.ts';

/**
 * Generative UI in A2UI Express, for an agent that runs in the browser: the model writes a few
 * lines of a compact notation in `<a2ui>` tags, where the `render_ui` tool of `GenerativeUi`
 * takes A2UI JSON. Express takes far fewer tokens and has no brackets to balance, which is where
 * small models slip.
 *
 * ```
 * <a2ui>
 * heading = Title("Blue Tide Aquarium")
 * hours = Text(text="Open Wednesday–Sunday, 09:30–17:30")
 * root = Card(children=[heading, hours])
 * </a2ui>
 * ```
 *
 * The A2UI agent SDK (`@a2ui/agent`) has the grammar: it writes the guide for the run's catalog
 * and compiles the answer to A2UI messages. This middleware does the rest in the page:
 *
 * - It sends the model one turn per run: the request, and the Express of the views on the page.
 *   The conversation and the client's tools do not go to the model.
 * - A new view is drawn while the model writes it. A block that starts with
 *   `surface("<id>", update=true)` changes a view, once all of it compiled.
 * - A line the compiler rejects goes back to the model alone; a block no line is to blame for
 *   is written again, with the compiler's error.
 * - A submitted form starts a run that answers inside the form's view.
 *
 * ```ts
 * import { A2uiExpress } from '@soverius-ai/browser-models-tools/a2ui-express';
 *
 * const agent = new BrowserModelsAgent({ models, defaultModel: 'gemma', compaction: false });
 * agent.use(new A2uiExpress({ components: ['Card', 'Column', 'Row', 'Title', 'Text'] }));
 * // and give CopilotKit the components: `generativeUI={{ ui: standardUI }}` on the provider
 * ```
 *
 * Use it on an agent without `tools`: tool instructions in the system prompt are not Express.
 * The views of a thread stay with the middleware.
 */
export class A2uiExpress extends Middleware {
  static readonly #MAX_THREADS = 100;

  readonly #options: A2uiExpressOptions;
  readonly #threads = new Map<string, ExpressThread>();
  /** The catalog of the latest run: it rarely changes from run to run. */
  #catalog:
    | { readonly key: string; readonly ready: Promise<ExpressCatalog> }
    | undefined;

  constructor(options: A2uiExpressOptions = {}) {
    super();
    this.#options = options;
  }

  /** Asks the model for Express and adds the views to the events. */
  // Typed through the base class: the declarations name no rxjs of their own.
  run(
    input: RunAgentInput,
    next: AbstractAgent,
  ): ReturnType<Middleware['run']> {
    const envelope = readCopilotKitUIEnvelope(input.forwardedProps);
    const manifest = envelope && envelopeToManifest(envelope);
    // Without components there is nothing to write Express for: the run is a plain chat.
    if (!manifest?.hasComponents) return this.runNext(input, next);

    const thread = this.#thread(input.threadId);
    const catalog = this.#catalogOf(manifest);
    return new Observable<BaseEvent>((subscriber) => {
      const run = new ExpressRun(
        input,
        thread,
        catalog,
        this.#options,
        (inner) => this.runNext(inner, next),
      );
      const events = run.events();
      let left = false;
      (async () => {
        for await (const event of events) {
          if (left) return;
          subscriber.next(event);
        }
        subscriber.complete();
      })().catch((error: unknown) => subscriber.error(error));
      return () => {
        left = true;
        void events.return(undefined);
        run.stop();
      };
    });
  }

  #catalogOf(manifest: Manifest): Promise<ExpressCatalog> {
    const key = ExpressCatalog.key(manifest);
    if (this.#catalog?.key !== key) {
      const ready = ExpressCatalog.create(manifest, this.#options.components);
      this.#catalog = { key, ready };
      // A catalog the SDK cannot read fails every run that uses it, not the page.
      ready.catch(() => {
        if (this.#catalog?.ready === ready) this.#catalog = undefined;
      });
    }
    return this.#catalog.ready;
  }

  /** The views of a thread; past the limit the least recently used thread goes. */
  #thread(threadId: string): ExpressThread {
    const thread = this.#threads.get(threadId) ?? new ExpressThread();
    this.#threads.delete(threadId);
    this.#threads.set(threadId, thread);
    const limit = this.#options.maxThreads ?? A2uiExpress.#MAX_THREADS;
    const [oldest] = this.#threads.keys();
    if (this.#threads.size > limit && oldest !== undefined)
      this.#threads.delete(oldest);
    return thread;
  }
}
