/**
 * `@soverius-ai/browser-models/transformers`: ONNX models from the Hugging Face Hub on transformers.js. Needs `@huggingface/transformers`.
 *
 * @module transformers
 */
import {
  TransformersJsRuntime,
  type TransformersJsRuntimeOptions,
} from './engines/transformers.ts';
import { TransformersJsWorker } from './engines/transformers-worker-client.ts';
import {
  EngineKind,
  type Availability,
  type Engine,
  type EnginePart,
  type GenerateRequest,
  type LoadOptions,
} from './lib/engine.ts';

/** The options of `TransformersJsEngine`: what reaches transformers.js, and where it runs. */
export interface TransformersJsOptions extends TransformersJsRuntimeOptions {
  /**
   * Run model loading and inference in a dedicated Web Worker. Default false: on the main
   * thread, where the page does not respond while a model loads.
   */
  readonly worker?: boolean;
}

/** Engine for transformers.js ONNX models from the Hugging Face Hub. */
export class TransformersJsEngine implements Engine {
  readonly id: string;
  readonly kind = EngineKind.TransformersJs;
  readonly supportsConstraint = false;
  readonly contextWindowSize: number | undefined;
  readonly #runtime: TransformersJsRuntime | TransformersJsWorker;

  constructor(
    modelId: string,
    { worker, ...options }: TransformersJsOptions = {},
  ) {
    this.id = `transformers:${modelId}`;
    this.contextWindowSize = options.contextWindowSize;
    this.#runtime = worker
      ? new TransformersJsWorker(
          modelId,
          options,
          () =>
            new Worker(
              new URL('./transformers-default.worker.js', import.meta.url),
              {
                type: 'module',
              },
            ),
        )
      : new TransformersJsRuntime(modelId, options);
  }

  availability(): Promise<Availability> {
    return this.#runtime.availability();
  }

  load(options?: LoadOptions): Promise<void> {
    return this.#runtime.load(options);
  }

  unload(): Promise<void> {
    return this.#runtime.unload();
  }

  delete(): Promise<void> {
    return this.#runtime.delete();
  }

  generate(request: GenerateRequest): AsyncGenerator<EnginePart> {
    return this.#runtime.generate(request);
  }
}
