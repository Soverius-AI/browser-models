import type { A2uiRequestProcessor } from '@a2ui/agent';
import { asString, type JsonObject } from '../json.ts';
import { ExpressMender } from './mender.ts';

type Sdk = typeof import('@a2ui/agent');

/** A line of a response block that the compiler rejected. */
export interface InvalidLine {
  /** The block the line belongs to, as the response wrote it. */
  readonly block: string;
  /** Its index in the block's lines. */
  readonly index: number;
  readonly text: string;
}

/**
 * The A2UI SDK's Express guide and parser over one catalog: the system prompt for the model,
 * and the compiler of what the model writes.
 */
export class ExpressCompiler {
  /** The messages a response may compile to: it deletes no view. */
  static readonly #ALLOWED_MESSAGES = [
    'createSurface',
    'updateComponents',
    'updateDataModel',
  ];
  /**
   * The A2UI agent SDK holds the Express grammar and its parser: it is imported on first use,
   * so it is not part of the page's first bundle.
   */
  static #sdk: Promise<Sdk> | undefined;

  /** The Express guide: the grammar, and the signature of every component and function. */
  readonly prompt: string;
  readonly catalogId: string;
  /** The `version` of the A2UI messages the catalog's protocol writes. */
  readonly version: string;
  readonly #library: Sdk;
  readonly #processor: (surfaceId?: string) => A2uiRequestProcessor;
  /** For what no request's view changes: the prompt, the states and the tags. */
  readonly #base: A2uiRequestProcessor;

  private constructor(
    library: Sdk,
    schema: JsonObject,
    components: readonly string[] | undefined,
  ) {
    const {
      A2uiGenerator,
      Catalog,
      CatalogConfig,
      ComponentPruningTransformer,
      ExpressFormatFactory,
    } = library;
    this.#library = library;
    const catalog = Catalog.fromJson(schema);
    const protocol = asString(schema['protocolVersion']) ?? '1.0';
    this.catalogId = catalog.id;
    this.version = protocol === '1.0' ? protocol : `v${protocol}`;
    const generator = new A2uiGenerator([
      new CatalogConfig(
        catalog,
        components ? [new ComponentPruningTransformer([...components])] : [],
      ),
    ]);
    this.#processor = (surfaceId) =>
      generator.createProcessor(
        { [protocol]: { supportedCatalogIds: [catalog.id] } },
        new ExpressFormatFactory({
          ...(surfaceId !== undefined && { surfaceId }),
          allowedMessages: ExpressCompiler.#ALLOWED_MESSAGES,
        }),
      );
    this.#base = this.#processor();
    this.prompt = this.#base.promptSnippet;
  }

  /**
   * The compiler of a catalog, in the A2UI JSON CopilotKit exports.
   *
   * @param components The components the model may use. Default: all of the catalog.
   */
  static async create(
    schema: JsonObject,
    components?: readonly string[],
  ): Promise<ExpressCompiler> {
    ExpressCompiler.#sdk ??= import('@a2ui/agent').catch((error: unknown) => {
      ExpressCompiler.#sdk = undefined; // a retry may work, for example after being offline
      throw error;
    });
    return new ExpressCompiler(await ExpressCompiler.#sdk, schema, components);
  }

  /** What went wrong, as the model and the page are told. */
  static reason(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  /** The message that opens an empty view, as the page does before the model writes its root. */
  opening(surfaceId: string): JsonObject {
    return {
      version: this.version,
      createSurface: { surfaceId, catalogId: this.catalogId },
    };
  }

  /**
   * A complete response, checked against the views on the page: its A2UI messages and its
   * prose. Throws the SDK's error.
   *
   * @param surfaceId The id of the view a block without `surface(...)` creates.
   * @param committed The messages that built the views on the page.
   */
  parse(
    response: string,
    surfaceId: string,
    committed: readonly JsonObject[] = [],
  ): { operations: JsonObject[]; text: string } {
    const parts = this.#processor(surfaceId).parseResponse(response, {
      state: this.#state(committed),
    });
    const text = parts
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n')
      .trim();
    return { operations: ExpressCompiler.#operations(parts), text };
  }

  /**
   * A reader of a response as the model writes it, over the views on the page and the new view,
   * already open: it takes the next piece and returns the messages that are complete by then.
   * It throws once a block is rejected: a new view ends there at its root line, which would
   * create it again.
   */
  stream(
    surfaceId: string,
    committed: readonly JsonObject[] = [],
  ): (chunk: string) => JsonObject[] {
    const stream = this.#processor(surfaceId).openStream({
      state: this.#state([...committed, this.opening(surfaceId)]),
    });
    return (chunk) => ExpressCompiler.#operations(stream.feed(chunk));
  }

  /**
   * The line a compiler error is about, or undefined when no single line is: a syntax error
   * names its line, and a catalog error is the line that fails the same way on its own.
   */
  invalidLine(error: unknown): InvalidLine | undefined {
    if (!(error instanceof this.#library.A2uiCompilationError))
      return undefined;
    const lines = error.rawContent.split('\n');
    const index =
      error.line !== undefined
        ? error.line - 1
        : lines.findIndex((line) => this.#failsAlike(line, error));
    const text = lines[index];
    if (!text?.trim()) return undefined;
    return { block: error.rawContent, index, text };
  }

  /**
   * The response with a slip of notation put right that needs no second answer of the model,
   * or undefined when the error is no such slip.
   */
  mend(response: string, error: unknown): string | undefined {
    if (!(error instanceof Error)) return undefined;
    // A syntax error comes with the block it is in. Any other error is about the whole answer.
    const syntax =
      error instanceof this.#library.A2uiCompilationError ? error : undefined;
    const block = syntax?.rawContent ?? response;
    const mended = ExpressMender.mend(block, syntax ?? error);
    return mended === undefined || !response.includes(block)
      ? undefined
      : response.replace(block, () => mended);
  }

  /**
   * The response with the corrected statement in place of the rejected line, or undefined when
   * the response no longer holds its block or the correction has no statement for the line.
   */
  hotSwap(
    response: string,
    line: InvalidLine,
    correction: string,
  ): string | undefined {
    if (!response.includes(line.block)) return undefined;
    // The model may wrap its one statement in <a2ui> tags.
    const tagged = this.#base.parser
      .unwrap(correction)
      .find((part) => part.type === 'a2ui');
    let statement = (
      tagged?.type === 'a2ui' ? tagged.a2uiRaw : correction
    ).trim();
    const assigned = /^([A-Za-z_]\w*)\s*=\s*(?!=)/.exec(line.text.trim())?.[1];
    // A correction that writes more than the one statement, such as the whole block again:
    // only the statement of this line's name takes its place.
    const statements = statement.split(/\n(?=[A-Za-z_]\w*\s*=(?!=))/);
    if (statements.length > 1) {
      const own = statements.find((one) => one.split(/\s*=/)[0] === assigned);
      if (!own) return undefined;
      statement = own.trim();
    }
    // A correction that writes an assigned component as a bare call would orphan every
    // reference to its name: keep the name it was assigned to.
    if (
      assigned &&
      assigned !== 'root' &&
      /^[A-Z]\w*\(/.test(statement) &&
      !/^[A-Za-z_]\w*\s*=/.test(statement)
    )
      statement = `${assigned} = ${statement}`;
    const lines = line.block.split('\n');
    lines[line.index] = statement;
    return response.replace(line.block, () => lines.join('\n'));
  }

  /** The views the page holds, as the committed messages built them. */
  #state(committed: readonly JsonObject[]) {
    const state = this.#base.createState();
    if (committed.length) state.apply(committed);
    return state;
  }

  /** Whether a line, compiled on its own, fails with the same error. */
  #failsAlike(line: string, error: Error): boolean {
    try {
      this.#base.parser.compile(line, false);
      return false;
    } catch (lineError) {
      return lineError instanceof Error && lineError.message === error.message;
    }
  }

  /** The A2UI messages in the parts the SDK read from a response. */
  static #operations(parts: readonly { type: string }[]): JsonObject[] {
    return parts.flatMap((part) =>
      'a2ui' in part && Array.isArray(part.a2ui)
        ? (part.a2ui as JsonObject[])
        : [],
    );
  }
}
