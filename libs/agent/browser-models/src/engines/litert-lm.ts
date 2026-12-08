import { untilAborted } from '../lib/abort.ts';
import { AsyncQueue } from '../lib/async-queue.ts';
import {
  EngineKind,
  type Availability,
  type Engine,
  type EnginePart,
  type GenerateRequest,
  type LoadOptions,
} from '../lib/engine.ts';
import {
  importLiteRtLm,
  liteRtLmCache,
  startLiteRtLm,
  type LiteRtLmRuntime,
  type LiteRtLmRuntimeOptions,
} from './litert-lm-runtime.ts';
import {
  fromWorkerError,
  type FromLiteRtLmWorker,
  type ToLiteRtLmWorker,
} from './litert-lm-worker.ts';
import { SharedLoad, type Progress } from './shared-load.ts';

export type { LiteRtLmRuntimeOptions } from './litert-lm-runtime.ts';

export interface LiteRtLmOptions extends LiteRtLmRuntimeOptions {
  /**
   * Where the model runs. Default: a Web Worker of this package, so the page stays responsive.
   * `false` runs it on the main thread. A function creates your own worker, whose file calls
   * `startLiteRtLmWorker()` from `@soverius-ai/browser-models/litert-lm/worker`. The worker is
   * created once per load; `unload()` and `delete()` terminate it.
   */
  readonly worker?: false | (() => Worker);
}

/**
 * Engine for LiteRT-LM, Google's runtime for Gemma models on WebGPU, for example
 * "hf://litert-community/gemma-4-E2B-it-litert-lm" or the URL of a `.litertlm` file. LiteRT-LM
 * keeps no files, so this engine downloads the model once into the Origin Private File System
 * and loads it from there. The LiteRT-LM library is loaded on first use, so it is not part of
 * your initial bundle.
 */
export class LiteRtLmEngine implements Engine {
  readonly id: string;
  readonly kind = EngineKind.LiteRtLm;
  readonly supportsConstraint = false;
  /** LiteRT-LM declares tools with the chat template in the model file. */
  readonly supportsTools = true;
  readonly #model: string;
  readonly #options: LiteRtLmOptions;
  readonly #cache = liteRtLmCache();
  readonly #engine: SharedLoad<LiteRtLmRuntime>;
  /** Settles when the last load has finished, also one that unload() gave up on. */
  #lastLoad: Promise<unknown> = Promise.resolve();
  #deleting = false;
  /** The context size the model was built with, known after `load()`. */
  #builtContextWindowSize: number | undefined;

  constructor(model: string, options: LiteRtLmOptions = {}) {
    this.id = `litert-lm:${model}`;
    this.#model = model;
    this.#options = options;
    this.#engine = new SharedLoad(
      (onProgress, signal) => {
        const loading = this.#start(onProgress, signal);
        this.#lastLoad = loading.catch(() => undefined);
        return loading;
      },
      (runtime) => runtime.free(),
    );
  }

  /** The `contextWindowSize` option, or what the model was built with (known after `load()`). */
  get contextWindowSize(): number | undefined {
    return (
      this.#options.contextWindowSize ??
      this.#options.engineSettings?.mainExecutorSettings?.maxNumTokens ??
      this.#builtContextWindowSize
    );
  }

  /** `unavailable` without WebGPU (unless on the CPU backend); `available` once the file is stored. */
  async availability(): Promise<Availability> {
    if (!('gpu' in navigator) && !(await this.#onCpu())) return 'unavailable';
    if (this.#engine.state === 'loading' || this.#deleting)
      return 'downloading';
    if (this.#engine.state === 'ready') return 'available';
    return (await this.#cache.file(this.#model)) ? 'available' : 'downloadable';
  }

  async load(options?: LoadOptions): Promise<void> {
    await this.#engine.get(options);
  }

  async unload(): Promise<void> {
    await this.#engine.reset();
  }

  async delete(): Promise<void> {
    this.#deleting = true;
    try {
      await this.unload();
      // LiteRT-LM cannot stop creating an engine: let it finish before its file goes.
      await this.#lastLoad;
      await this.#cache.delete(this.#model);
    } finally {
      this.#deleting = false;
    }
  }

  async *generate(request: GenerateRequest): AsyncGenerator<EnginePart> {
    const { signal } = request;
    const runtime = await this.#engine.get(signal ? { signal } : {});
    yield* runtime.generate(request);
  }

  async #start(
    onProgress: Progress,
    signal: AbortSignal,
  ): Promise<LiteRtLmRuntime> {
    const { worker = packageWorker, ...options } = this.#options;
    const runtime =
      worker === false
        ? await startLiteRtLm(this.#model, options, onProgress, signal)
        : await startInWorker(
            worker(),
            this.#model,
            options,
            onProgress,
            signal,
          );
    this.#builtContextWindowSize = runtime.contextWindowSize;
    return runtime;
  }

  /** Whether the engine settings ask for the CPU backend, which runs without WebGPU. */
  async #onCpu(): Promise<boolean> {
    const backend = this.#options.engineSettings?.backend;
    if (backend === undefined) return false;
    const { Backend } = await importLiteRtLm();
    return backend === Backend.CPU;
  }
}

/**
 * The worker of this package. `new Worker(new URL(…, import.meta.url))` in one expression is
 * the form Vite, webpack, esbuild (Angular) and Parcel find and bundle as a worker.
 */
function packageWorker(): Worker {
  return new Worker(new URL('./litert-lm-default.worker.js', import.meta.url), {
    type: 'module',
  });
}

/** A reply streaming from the worker. `end` resolves once the worker has finished it. */
interface WorkerReply {
  readonly parts: AsyncQueue<EnginePart>;
  readonly end: () => void;
}

/**
 * Loads the model in `worker`, which runs `startLiteRtLmWorker()`. Terminating the worker is
 * what frees the model: on unload, and when `signal` aborts the load.
 */
async function startInWorker(
  worker: Worker,
  model: string,
  options: LiteRtLmRuntimeOptions,
  onProgress: Progress,
  signal: AbortSignal,
): Promise<LiteRtLmRuntime> {
  const replies = new Map<number, WorkerReply>();
  let nextId = 0;
  const post = (message: ToLiteRtLmWorker) => worker.postMessage(message);
  /** Ends a reply, with `error` if it failed. */
  const settle = (id: number, error?: Error) => {
    const reply = replies.get(id);
    if (error) reply?.parts.fail(error);
    else reply?.parts.close();
    reply?.end();
  };
  const loaded = new Promise<number>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<FromLiteRtLmWorker>) => {
      switch (data.type) {
        case 'progress':
          onProgress(data.fraction);
          break;
        case 'loaded':
          resolve(data.contextWindowSize);
          break;
        case 'part':
          replies.get(data.id)?.parts.push(data.part);
          break;
        case 'done':
          settle(data.id);
          break;
        case 'failed':
          if (data.id === undefined) reject(fromWorkerError(data.error));
          else settle(data.id, fromWorkerError(data.error));
      }
    };
    // The worker threw outside a message, or its file did not load (an error without message).
    worker.onerror = (event) => {
      event.preventDefault();
      const reason = event.message || 'its file could not be loaded';
      reject(new Error(`The LiteRT-LM worker failed: ${reason}`));
    };
  });
  const terminate = () => {
    worker.terminate();
    for (const id of replies.keys())
      settle(id, new DOMException('The model was unloaded.', 'AbortError'));
  };
  signal.addEventListener('abort', terminate);
  let contextWindowSize: number;
  try {
    post({ type: 'load', model, options });
    contextWindowSize = await untilAborted(loaded, signal);
  } catch (error) {
    terminate(); // a failed load must not leave a worker behind
    throw error;
  } finally {
    signal.removeEventListener('abort', terminate);
  }

  return {
    contextWindowSize,
    async *generate({ messages, tools, signal }) {
      signal?.throwIfAborted();
      const id = nextId++;
      // Only what the model reads: a tool of the agent has functions, and no message can.
      const specs = (tools ?? []).map(({ name, description, parameters }) => ({
        name,
        description,
        ...(parameters ? { parameters } : {}),
      }));
      // Posted first: a message that cannot be sent throws here, before a reply waits for it.
      post({ type: 'generate', id, messages, tools: specs });
      const parts = new AsyncQueue<EnginePart>();
      let end!: () => void;
      const ended = new Promise<void>((resolve) => (end = resolve));
      replies.set(id, { parts, end });
      const stop = () => post({ type: 'abort', id });
      signal?.addEventListener('abort', stop);
      let finished = false;
      try {
        for await (const part of parts) {
          // A part the worker sent before it got the abort is not the caller's any more.
          signal?.throwIfAborted();
          yield part;
        }
        finished = true;
      } catch (error) {
        signal?.throwIfAborted();
        throw error;
      } finally {
        signal?.removeEventListener('abort', stop);
        // The caller stopped reading early: stop the reply, and wait until the worker has.
        if (!finished) {
          stop();
          await ended;
        }
        replies.delete(id);
      }
    },
    free: async () => terminate(),
  };
}
