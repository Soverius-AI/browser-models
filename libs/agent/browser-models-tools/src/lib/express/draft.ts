import { GENERATIVE_UI_CHAT_TARGET } from '@copilotkit/shared';
import { SurfaceStream } from '@standard_ui/ag-ui';
import type { JsonObject } from '../json.ts';
import type { ExpressCatalog } from './catalog.ts';
import { A2uiOperations, ViewComponents } from './operations.ts';

/**
 * A new view while the model writes it: a surface that is drawn again as components arrive,
 * and ends as the view once the whole answer compiled. Its methods return Standard UI messages.
 */
export class Draft {
  readonly surfaceId: string;
  readonly #catalog: ExpressCatalog;
  readonly #stream: SurfaceStream;
  /** The components of the current attempt. */
  #components = new ViewComponents();
  #opened = false;

  /** @param replace The view ended before, without rendering: this one takes its place. */
  constructor(surfaceId: string, catalog: ExpressCatalog, replace = false) {
    this.surfaceId = surfaceId;
    this.#catalog = catalog;
    this.#stream = new SurfaceStream({
      adapter: catalog.adapter,
      surfaceId,
      replace,
      create: {
        target: GENERATIVE_UI_CHAT_TARGET,
        catalog: { id: catalog.compiler.catalogId },
        // The page sends back what the user enters, with every run.
        options: { syncData: 'always' },
      },
    });
  }

  /** A new attempt writes the view again from its first line. */
  restart(): void {
    this.#components = new ViewComponents();
  }

  /** Draws what the model wrote since the last call. */
  preview(operations: readonly JsonObject[]): unknown[] {
    this.#components.add(operations);
    return this.#push([...operations, ...this.#provisionalRoot()]);
  }

  /** The whole view, as the answer compiled. */
  async commit(operations: readonly JsonObject[]): Promise<unknown[]> {
    const messages = this.#push(operations.flatMap(A2uiOperations.asUpdates));
    const end = await this.#stream.end();
    if (end.status !== 'rendered')
      throw new Error(end.issues.map(({ message }) => message).join('; '));
    return [...messages, ...end.messages];
  }

  /** Takes the view back: nothing compiled. */
  cancel(): unknown[] {
    return this.#stream.cancel().messages as unknown[];
  }

  #push(operations: readonly JsonObject[]): unknown[] {
    const lines = this.#opened
      ? operations
      : [this.#catalog.compiler.opening(this.surfaceId), ...operations];
    this.#opened = true;
    return this.#stream.push(A2uiOperations.lines(lines)) as unknown[];
  }

  /**
   * Until the model writes its root, which is its last line: a Column of the components no
   * other one holds yet, so that each shows as soon as it is written.
   */
  #provisionalRoot(): JsonObject[] {
    if (!this.#catalog.hasColumn || this.#components.has('root')) return [];
    const children = this.#components.loose();
    if (children.length === 0) return [];
    return [
      {
        version: this.#catalog.compiler.version,
        updateComponents: {
          surfaceId: this.surfaceId,
          components: [{ id: 'root', component: 'Column', children }],
        },
      },
    ];
  }
}
