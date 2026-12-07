/**
 * The worker `LiteRtLmEngine` starts by default: LiteRT-LM runs here, off the page's main thread.
 */
import { startLiteRtLmWorker } from './litert-lm-worker.ts';

startLiteRtLmWorker();
