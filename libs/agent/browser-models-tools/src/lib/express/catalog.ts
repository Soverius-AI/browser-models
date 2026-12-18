import type { envelopeToManifest } from '@copilotkit/shared';
import { exportA2UICatalogFromManifest } from '@copilotkit/shared/generative-ui';
import { createA2uiAdapter, toA2uiCatalog } from '@standard_ui/a2ui';
import type { JsonObject } from '../json.ts';
import { ExpressCompiler } from './compiler.ts';
import { A2uiOperations } from './operations.ts';

/** The components of a run, as CopilotKit's envelope lists them. */
export type Manifest = NonNullable<ReturnType<typeof envelopeToManifest>>;

/** One catalog of components, ready for Express: its compiler, and its Standard UI adapter. */
export class ExpressCatalog {
  readonly compiler: ExpressCompiler;
  readonly adapter: ReturnType<typeof createA2uiAdapter>;
  /** Whether a preview can stand on a Column until the model writes its root. */
  readonly hasColumn: boolean;

  private constructor(
    compiler: ExpressCompiler,
    adapter: ReturnType<typeof createA2uiAdapter>,
    hasColumn: boolean,
  ) {
    this.compiler = compiler;
    this.adapter = adapter;
    this.hasColumn = hasColumn;
  }

  /** What tells one catalog from another: its id and its components. */
  static key(manifest: Manifest): string {
    return `${manifest.catalogId}\n${Object.keys(manifest.components).join()}`;
  }

  /** @param components The components the model may use. Default: all of the catalog. */
  static async create(
    manifest: Manifest,
    components?: readonly string[],
  ): Promise<ExpressCatalog> {
    const schema = exportA2UICatalogFromManifest(manifest) as JsonObject;
    return new ExpressCatalog(
      await ExpressCompiler.create(schema, components),
      createA2uiAdapter({ catalogs: [toA2uiCatalog(schema)] }),
      Object.hasOwn(manifest.components, 'Column') &&
        (components?.includes('Column') ?? true),
    );
  }

  /** The messages that change a view: the view, open, and each message as an update of it. */
  updates(surfaceId: string, operations: readonly JsonObject[]): JsonObject[] {
    return [
      this.compiler.opening(surfaceId),
      ...operations.flatMap(A2uiOperations.asUpdates),
    ];
  }

  /** What keeps messages from becoming a Standard UI document; nothing when they convert. */
  issues(surfaceId: string, operations: readonly JsonObject[]): string[] {
    const props = this.adapter['~standard-ui'];
    const options = { libraryOptions: { surfaceId } };
    try {
      const parser = props.parser(options);
      parser.push(A2uiOperations.lines(this.updates(surfaceId, operations)));
      const parsed = parser.end();
      const converted =
        parsed.issues === undefined
          ? props.toCore(parsed.value, options)
          : parsed;
      return (converted.issues ?? [])
        .filter(
          ({ severity }) => severity === undefined || severity === 'error',
        )
        .map(({ message }) => message);
    } catch (error) {
      return [ExpressCompiler.reason(error)];
    }
  }
}
