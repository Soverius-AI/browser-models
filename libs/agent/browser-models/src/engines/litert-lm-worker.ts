import type { ChatMessage, EnginePart } from '../lib/engine.ts';
import type { ToolSpec } from '../lib/tools.ts';
import {
  startLiteRtLm,
  type LiteRtLmRuntime,
  type LiteRtLmRuntimeOptions,
} from './litert-lm-runtime.ts';

/** What the page sends the worker. A worker loads one model, once. */
export type ToLiteRtLmWorker =
  | {
      readonly type: 'load';
      readonly model: string;
      readonly options: LiteRtLmRuntimeOptions;
    }
  | {
      readonly type: 'generate';
      readonly id: number;
      readonly messages: readonly ChatMessage[];
      /** Empty: the model gets no tools. */
      readonly tools: readonly ToolSpec[];
    }
  | { readonly type: 'abort'; readonly id: number };

/** An error that crosses to the page: its name tells an abort from a failure. */
export interface WorkerError {
  readonly name: string;
  readonly message: string;
}

/** What the worker sends the page. A `failed` without `id` is a failed load. */
export type FromLiteRtLmWorker =
  | { readonly type: 'progress'; readonly fraction: number }
  | { readonly type: 'loaded'; readonly contextWindowSize: number }
  | { readonly type: 'part'; readonly id: number; readonly part: EnginePart }
  | { readonly type: 'done'; readonly id: number }
  | {
      readonly type: 'failed';
      readonly id?: number;
      readonly error: WorkerError;
    };

/** The worker's side of a message channel. */
export interface WorkerPort {
  postMessage(message: FromLiteRtLmWorker): void;
  onmessage: ((event: MessageEvent<ToLiteRtLmWorker>) => void) | null;
}

/**
 * Starts LiteRT-LM inside a Web Worker. Use it as the whole worker file:
 *
 * ```ts
 * // litert-lm.worker.ts
 * import { startLiteRtLmWorker } from '@soverius-ai/browser-models/litert-lm/worker';
 * startLiteRtLmWorker();
 * ```
 */
export function startLiteRtLmWorker(): void {
  serveLiteRtLm(self as unknown as WorkerPort);
}

/**
 * Answers the page's messages on `port`. Returns what terminating the worker does: stop the
 * load and the replies, and free the model.
 */
export function serveLiteRtLm(port: WorkerPort): () => void {
  const unloaded = new AbortController();
  const replies = new Map<number, AbortController>();
  let runtime: Promise<LiteRtLmRuntime> | undefined;
  const post = (message: FromLiteRtLmWorker) => port.postMessage(message);

  async function reply(
    id: number,
    messages: readonly ChatMessage[],
    tools: readonly ToolSpec[],
  ) {
    const abort = new AbortController();
    replies.set(id, abort);
    try {
      if (!runtime) throw new Error('The model is not loaded.');
      const { generate } = await runtime;
      const request = { messages, tools, signal: abort.signal };
      for await (const part of generate(request))
        post({ type: 'part', id, part });
      post({ type: 'done', id });
    } catch (error) {
      post({ type: 'failed', id, error: toWorkerError(error) });
    } finally {
      replies.delete(id);
    }
  }

  port.onmessage = ({ data }) => {
    switch (data.type) {
      case 'load':
        runtime ??= startLiteRtLm(
          data.model,
          data.options,
          (fraction) => post({ type: 'progress', fraction }),
          unloaded.signal,
        );
        runtime.then(
          ({ contextWindowSize }) =>
            post({ type: 'loaded', contextWindowSize }),
          (error: unknown) =>
            post({ type: 'failed', error: toWorkerError(error) }),
        );
        break;
      case 'generate':
        void reply(data.id, data.messages, data.tools);
        break;
      case 'abort':
        replies.get(data.id)?.abort();
        break;
    }
  };

  return () => {
    unloaded.abort(new DOMException('The model was unloaded.', 'AbortError'));
    for (const abort of replies.values()) abort.abort();
    void runtime?.then(
      (loaded) => loaded.free(),
      () => undefined,
    );
  };
}

function toWorkerError(error: unknown): WorkerError {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) };
}

/** The error on the page: an abort stays an `AbortError`. */
export function fromWorkerError({ name, message }: WorkerError): Error {
  if (name === 'AbortError') return new DOMException(message, name);
  return Object.assign(new Error(message), { name });
}
