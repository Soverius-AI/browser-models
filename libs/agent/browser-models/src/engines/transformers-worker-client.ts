import { AsyncQueue } from '../lib/async-queue.ts';
import type {
  Availability,
  EnginePart,
  GenerateRequest,
  LoadOptions,
} from '../lib/engine.ts';
import type { TransformersJsRuntimeOptions } from './transformers.ts';
import type {
  FromTransformersWorker,
  ToTransformersWorker,
  TransformersOperation,
  TransformersResult,
} from './transformers-worker.ts';

interface PendingRequest {
  readonly operation: TransformersOperation['type'];
  readonly results: AsyncQueue<TransformersResult>;
  /** Called once the worker has finished the request, or is gone. */
  readonly settle: () => void;
  /** The caller gave the request up: the worker was told to stop, and may still run it. */
  abandoned: boolean;
}

/** The page's connection to one transformers.js runtime in a worker. */
export class TransformersJsWorker {
  readonly #requests = new Map<number, PendingRequest>();
  #worker: Worker | undefined;
  #nextId = 0;
  #loaded = false;

  constructor(
    private readonly modelId: string,
    private readonly options: TransformersJsRuntimeOptions,
    private readonly createWorker: () => Worker,
  ) {}

  async availability(): Promise<Availability> {
    // Answered here where the page knows it: a worker answers nothing while it loads a model.
    if (this.#loaded) return 'available';
    const busy = [...this.#requests.values()].some(
      ({ operation }) => operation !== 'availability',
    );
    if (busy) return 'downloading';
    let availability: Availability = 'unavailable';
    for await (const result of this.#request({ type: 'availability' })) {
      if (result.type === 'availability') availability = result.value;
    }
    return availability;
  }

  async load({ signal, onProgress }: LoadOptions = {}): Promise<void> {
    for await (const result of this.#request({ type: 'load' }, signal)) {
      if (result.type === 'progress') onProgress?.(result.fraction);
    }
  }

  async unload(): Promise<void> {
    this.#terminate(new DOMException('The model was unloaded.', 'AbortError'));
  }

  async delete(): Promise<void> {
    this.#loaded = false;
    // A delete has no intermediate results.
    await this.#request({ type: 'delete' }).next();
  }

  async *generate({
    messages,
    signal,
  }: GenerateRequest): AsyncGenerator<EnginePart> {
    for await (const result of this.#request(
      { type: 'generate', messages },
      signal,
    )) {
      if (result.type === 'part') yield result.part;
    }
  }

  async *#request(
    operation: TransformersOperation,
    signal?: AbortSignal,
  ): AsyncGenerator<TransformersResult> {
    signal?.throwIfAborted();
    const worker = (this.#worker ??= this.#start());
    const id = this.#nextId++;
    this.#post(worker, { type: 'request', id, operation });
    const results = new AsyncQueue<TransformersResult>();
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => (settle = resolve));
    this.#requests.set(id, {
      operation: operation.type,
      results,
      settle,
      abandoned: false,
    });
    const abort = () => {
      results.fail(signal?.reason);
      this.#abandon(worker, id);
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      for await (const result of results) {
        signal?.throwIfAborted();
        yield result;
      }
      signal?.throwIfAborted();
    } finally {
      signal?.removeEventListener('abort', abort);
      // A reply the caller gave up is over once the worker has stopped writing it: the next
      // request must not start while the model still runs this one.
      if (this.#abandon(worker, id)) await settled;
    }
  }

  /**
   * Tells the worker to stop a request it has not finished. A load nobody waits for any more
   * ends with its worker. Returns whether the worker is still writing the request's reply.
   */
  #abandon(worker: Worker, id: number): boolean {
    const request = this.#requests.get(id);
    if (!request) return false;
    if (!request.abandoned) {
      request.abandoned = true;
      this.#post(worker, { type: 'cancel', id });
    }
    const { operation } = request;
    const waitedFor = [...this.#requests.values()].some(
      ({ abandoned }) => !abandoned,
    );
    if (
      (operation === 'load' || operation === 'generate') &&
      !this.#loaded &&
      !waitedFor
    ) {
      this.#terminate(
        new DOMException('The model load was canceled.', 'AbortError'),
      );
      return false;
    }
    return operation === 'generate' && this.#loaded;
  }

  #start(): Worker {
    const worker = this.createWorker();
    worker.onmessage = ({ data }: MessageEvent<FromTransformersWorker>) => {
      const request = this.#requests.get(data.id);
      if (!request) return;
      switch (data.type) {
        case 'loaded':
          this.#loaded = true;
          break;
        case 'done':
          if (request.operation === 'delete') this.#loaded = false;
          this.#requests.delete(data.id);
          request.results.close();
          request.settle();
          break;
        case 'error':
          this.#requests.delete(data.id);
          request.results.fail(
            data.name === 'AbortError'
              ? new DOMException(data.message, data.name)
              : Object.assign(new Error(data.message), { name: data.name }),
          );
          request.settle();
          break;
        default:
          if (!request.abandoned) request.results.push(data);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (this.#worker === worker) {
        this.#terminate(
          new Error(
            `The transformers.js worker failed: ${event.message || 'its file could not be loaded'}`,
          ),
        );
      }
    };
    worker.onmessageerror = () => {
      if (this.#worker === worker)
        this.#terminate(
          new Error('Could not read the transformers.js worker response.'),
        );
    };
    try {
      this.#post(worker, {
        type: 'configure',
        modelId: this.modelId,
        options: this.options,
      });
      return worker;
    } catch (error) {
      worker.terminate();
      throw error;
    }
  }

  #post(worker: Worker, message: ToTransformersWorker): void {
    worker.postMessage(message);
  }

  #terminate(error: Error): void {
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#loaded = false;
    for (const request of this.#requests.values()) {
      request.results.fail(error);
      request.settle();
    }
    this.#requests.clear();
  }
}
