import {
  serveTransformers,
  type TransformersWorkerPort,
} from './engines/transformers-worker.ts';

serveTransformers(self as unknown as TransformersWorkerPort);
