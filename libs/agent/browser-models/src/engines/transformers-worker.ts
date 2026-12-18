import type { Availability, ChatMessage, EnginePart } from '../lib/engine.ts';
import {
  TransformersJsRuntime,
  type TransformersJsRuntimeOptions,
} from './transformers.ts';

export type TransformersOperation =
  | { type: 'availability' | 'load' | 'delete' }
  | { type: 'generate'; messages: readonly ChatMessage[] };

export type ToTransformersWorker =
  | {
      type: 'configure';
      modelId: string;
      options: TransformersJsRuntimeOptions;
    }
  | { type: 'request'; id: number; operation: TransformersOperation }
  | { type: 'cancel'; id: number };

export type TransformersResult =
  | { type: 'availability'; value: Availability }
  | { type: 'progress'; fraction: number }
  | { type: 'part'; part: EnginePart };

export type FromTransformersWorker = { id: number } & (
  | TransformersResult
  | { type: 'loaded' | 'done' }
  | { type: 'error'; name: string; message: string }
);

export interface TransformersWorkerPort {
  onmessage: ((event: MessageEvent<ToTransformersWorker>) => void) | null;
  postMessage(message: FromTransformersWorker): void;
}

export function serveTransformers(port: TransformersWorkerPort): () => void {
  let runtime: TransformersJsRuntime;
  const requests = new Map<number, AbortController>();

  async function run(id: number, operation: TransformersOperation) {
    const controller = new AbortController();
    const { signal } = controller;
    requests.set(id, controller);
    const post = (result: TransformersResult) =>
      port.postMessage({ id, ...result });

    try {
      switch (operation.type) {
        case 'availability':
          post({ type: 'availability', value: await runtime.availability() });
          break;
        case 'load':
          await runtime.load({
            signal,
            onProgress: (fraction) => post({ type: 'progress', fraction }),
          });
          port.postMessage({ id, type: 'loaded' });
          break;
        case 'generate':
          await runtime.load({ signal });
          signal.throwIfAborted();
          port.postMessage({ id, type: 'loaded' });
          for await (const part of runtime.generate({
            messages: operation.messages,
            signal,
          }))
            post({ type: 'part', part });
          break;
        case 'delete':
          await runtime.delete();
          break;
      }
      port.postMessage({ id, type: 'done' });
    } catch (error) {
      port.postMessage({
        id,
        type: 'error',
        name: error instanceof Error ? error.name : 'Error',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      requests.delete(id);
    }
  }

  port.onmessage = ({ data }) => {
    switch (data.type) {
      case 'configure':
        runtime = new TransformersJsRuntime(data.modelId, data.options);
        break;
      case 'request':
        void run(data.id, data.operation);
        break;
      case 'cancel':
        requests.get(data.id)?.abort();
        break;
    }
  };

  return () => {
    for (const controller of requests.values()) controller.abort();
    void runtime?.unload();
  };
}
