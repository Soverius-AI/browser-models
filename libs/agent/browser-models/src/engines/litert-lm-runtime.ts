import {
  SAMPLING_TEMPERATURE,
  type ChatMessage,
  type EnginePart,
  type FinishReason,
  type GenerateRequest,
  type ModelSettings,
  type Sampling,
} from '../lib/engine.ts';
import type {
  Engine as LiteRtLmModel,
  EngineSettings,
  Message,
  SamplerType,
  SessionConfig,
} from '@litert-lm/core';
import { type Progress } from './shared-load.ts';
import { LiteRtLmTools } from './litert-lm-tools.ts';
import { opfsCache, type OpfsCache } from './opfs-cache.ts';

export type LiteRtLmLibrary = typeof import('@litert-lm/core');

/** The options of `LiteRtLmEngine` that reach LiteRT-LM, in a worker or on the main thread. */
export interface LiteRtLmRuntimeOptions extends ModelSettings {
  /**
   * Default: what the model file was built with. LiteRT-LM reserves the memory for the whole
   * window when it loads the model: a larger window needs more GPU memory.
   */
  readonly contextWindowSize?: number;
  /** Counts thinking tokens too. Default: until the model stops or the context is full. */
  readonly maxOutputTokens?: number;
  /**
   * Sets the sampler's `temperature`; `most-predictable` picks the likeliest token (greedy).
   * Default: the model's own setting.
   */
  readonly sampling?: Sampling;
  /**
   * Hugging Face token of the user, for gated models, for example from Sign in with Hugging Face.
   * Never put your own token into a web page: everyone who loads the page can read it.
   */
  readonly accessToken?: string;
  /**
   * Where the LiteRT-LM Wasm files are loaded from: their folder, for example
   * `/litert-lm/wasm/` copied from `node_modules/@litert-lm/core/wasm`. Default: jsDelivr.
   * In a worker a relative path is relative to the worker file: start it with `/`.
   * LiteRT-LM loads its Wasm once per page or worker, so the first engine that loads decides.
   */
  readonly wasmPath?: string;
  /**
   * Any other LiteRT-LM engine setting, passed to `Engine.create()` as it is: `backend`,
   * `activationDataType`, `speculativeDecodingConfig` and so on. `contextWindowSize` wins over
   * `mainExecutorSettings.maxNumTokens`.
   */
  readonly engineSettings?: Omit<EngineSettings, 'model'>;
  /**
   * Any other session setting, passed to every reply as it is: `samplerParams` (`k`, `p`,
   * `seed`), `stopTokenIds` and so on. The settings above win over the same option in here.
   */
  readonly native?: SessionConfig;
}

/** A loaded model, wherever it runs. */
export interface LiteRtLmRuntime {
  /** What the model was built with, or the `contextWindowSize` it was loaded with. */
  readonly contextWindowSize: number;
  generate(request: GenerateRequest): AsyncGenerator<EnginePart>;
  free(): Promise<void>;
}

/** Where the model files are stored, by the page and by the worker alike. */
export function liteRtLmCache(): OpfsCache {
  return opfsCache('soverius-litert-lm');
}

let library: Promise<LiteRtLmLibrary> | undefined;

/** LiteRT-LM is large: it is imported on first use, once per page or worker. */
export function importLiteRtLm(): Promise<LiteRtLmLibrary> {
  library ??= import('@litert-lm/core').catch((error: unknown) => {
    library = undefined; // allow a retry, for example after being offline
    throw error;
  });
  return library;
}

/**
 * Downloads the model into storage unless it is there, and loads it with LiteRT-LM in this
 * thread. When `signal` aborts, a model that arrives anyway is freed.
 */
export async function startLiteRtLm(
  model: string,
  options: LiteRtLmRuntimeOptions,
  onProgress: Progress,
  signal: AbortSignal,
): Promise<LiteRtLmRuntime> {
  const litertLm = await importLiteRtLm();
  await loadWasm(litertLm, options.wasmPath);
  const cache = liteRtLmCache();
  const file =
    (await cache.file(model)) ??
    (await download(litertLm, cache, model, options, onProgress, signal));
  signal.throwIfAborted();
  const { engineSettings, contextWindowSize } = options;
  const engine = await litertLm.Engine.create({
    // The token counts of `usage` come from LiteRT-LM's benchmark info.
    benchmarkEnabled: true,
    ...engineSettings,
    model: file,
    ...(contextWindowSize === undefined
      ? {}
      : {
          mainExecutorSettings: {
            ...engineSettings?.mainExecutorSettings,
            maxNumTokens: contextWindowSize,
          },
        }),
  });
  // An engine that arrives after unload() is freed here.
  if (signal.aborted) {
    await engine.delete();
    signal.throwIfAborted();
  }
  return {
    contextWindowSize: engine.settings.mainExecutorSettings.maxNumTokens,
    generate: (request) =>
      generate(
        engine,
        sessionConfig(options, litertLm.SamplerType.GREEDY),
        request,
      ),
    free: () => engine.delete(),
  };
}

/**
 * Loads the LiteRT-LM Wasm once per page or worker. In a worker, Emscripten looks for the
 * `.wasm` next to the worker file; `locateFile` points it to the folder of the `.js` instead.
 */
function loadWasm(
  litertLm: LiteRtLmLibrary,
  wasmPath: string | undefined,
): Promise<unknown> {
  if (!litertLm.getGlobalLiteRtLmPromise() && 'importScripts' in globalThis) {
    const path = wasmPath ?? litertLm.LiteRtLm.DEFAULT_WASM_PATH;
    // A folder, or the `.js` file in it; relative to the worker file like the `.js` itself.
    const folder = new URL(
      path.endsWith('.js') ? path : `${path.replace(/\/$/, '')}/`,
      globalThis.location.href,
    );
    Object.assign(globalThis, {
      Module: { locateFile: (file: string) => new URL(file, folder).href },
    });
  }
  return litertLm.getOrLoadGlobalLiteRtLm(wasmPath);
}

async function* generate(
  engine: LiteRtLmModel,
  config: SessionConfig,
  { messages, tools, signal }: GenerateRequest,
): AsyncGenerator<EnginePart> {
  const last = messages.at(-1);
  if (!last) throw new Error('generate() needs at least one message.');
  // Without tools the conversation stays text, tool blocks included: for example for a summary.
  const native = tools !== undefined && tools.length > 0;
  const message = native ? LiteRtLmTools.message : toMessage;
  // Engines get the whole conversation each time: the history is the preface of a new
  // conversation, the last message is sent.
  const conversation = await engine.createConversation({
    preface: {
      messages: messages.slice(0, -1).map(message),
      ...(native ? { tools: tools.map(LiteRtLmTools.declare) } : {}),
    },
    sessionConfig: config,
  });
  const stop = () => conversation.cancel();
  signal?.addEventListener('abort', stop);
  const reader = conversation.sendMessageStreaming(message(last)).getReader();
  let finished = false;
  try {
    let contextFull = false;
    for (;;) {
      let chunk: ReadableStreamReadResult<Message>;
      try {
        chunk = await reader.read();
      } catch (error) {
        signal?.throwIfAborted();
        const call = LiteRtLmTools.unread(error);
        if (call === undefined) throw error;
        yield { type: 'text', text: call };
        break;
      }
      const { done, value } = chunk;
      if (done) break;
      signal?.throwIfAborted();
      const text = textOf(value);
      if (text) yield { type: 'text', text };
      for (const call of LiteRtLmTools.blocks(value))
        yield { type: 'text', text: call };
      if (value.finish_reason === 'max_tokens') contextFull = true;
    }
    finished = true;
    // A cancelled reply may end quietly; report the abort to the caller.
    signal?.throwIfAborted();
    const totalTokens = await conversation.getTokenCount();
    const stats = await conversation.getBenchmarkInfo().catch(() => undefined);
    const promptTokens = stats?.lastPrefillTokenCount ?? 0;
    const outputTokens = stats?.lastDecodeTokenCount ?? 0;
    // LiteRT-LM ends a reply cut by `maxOutputTokens` with `stop`: the token count tells.
    const { maxOutputTokens } = config;
    const reason: FinishReason =
      contextFull ||
      (maxOutputTokens !== undefined && outputTokens >= maxOutputTokens)
        ? 'length'
        : 'stop';
    yield {
      type: 'finish',
      reason,
      usage: {
        totalTokens,
        // Zero when the benchmark info is off (`benchmarkEnabled: false`).
        ...(promptTokens > 0 ? { promptTokens } : {}),
        ...(outputTokens > 0 ? { outputTokens } : {}),
      },
    };
  } catch (error) {
    // LiteRT-LM fails a cancelled reply with "Task cancelled": report the abort instead.
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    // The caller stopped reading early (or the stream failed): cancelling the stream stops it.
    if (!finished) await reader.cancel().catch(() => undefined);
    await conversation.delete();
  }
}

/** Streams the model file into storage, with progress. A stopped download leaves no file. */
async function download(
  litertLm: LiteRtLmLibrary,
  cache: OpfsCache,
  name: string,
  options: LiteRtLmRuntimeOptions,
  onProgress: Progress,
  signal: AbortSignal,
): Promise<File> {
  const backend = options.engineSettings?.backend;
  // A `hf://` URI becomes the download URL of the file LiteRT-LM would pick for the backend.
  const { model } = await litertLm.resolveModel(name, {
    signal,
    ...(backend === undefined ? {} : { backend }),
  });
  const source = typeof model === 'string' ? { url: model } : model;
  if (!('url' in source)) throw new Error(`Cannot download ${name}.`);
  const token = options.accessToken ?? source.accessToken;
  const response = await fetch(source.url, {
    signal,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  });
  if (!response.ok || !response.body)
    throw new Error(`Downloading ${name} failed with HTTP ${response.status}.`);
  const total =
    source.size ?? Number(response.headers.get('content-length') ?? 0);
  let loaded = 0;
  let percent = -1;
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        loaded += chunk.byteLength;
        // A model has gigabytes in small chunks: report each whole percent once.
        const fraction = total > 0 ? Math.min(loaded / total, 1) : 0;
        if (Math.floor(fraction * 100) > percent) {
          percent = Math.floor(fraction * 100);
          onProgress(fraction);
        }
        controller.enqueue(chunk);
      },
      flush() {
        // Never store a cut-off file: it would look complete.
        if (source.size !== undefined && loaded !== source.size)
          throw new Error(
            `Downloading ${name} stopped after ${loaded} of ${source.size} bytes.`,
          );
      },
    }),
  );
  await cache.put(name, new Response(counted));
  const file = await cache.file(name);
  if (!file) throw new Error(`Storing ${name} failed.`);
  return file;
}

/** What every reply gets: the native session config, with the settings on top. */
function sessionConfig(
  { native, maxOutputTokens, sampling }: LiteRtLmRuntimeOptions,
  greedy: SamplerType,
): SessionConfig {
  const temperature =
    sampling === undefined ? undefined : SAMPLING_TEMPERATURE[sampling];
  return {
    ...native,
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    ...(temperature === undefined
      ? {}
      : {
          samplerParams: {
            ...native?.samplerParams,
            ...(temperature === 0 ? { type: greedy } : { temperature }),
          },
        }),
  };
}

function toMessage({ role, content }: ChatMessage): Message {
  return { role, content };
}

/** The text of a streamed message. Thinking arrives in `channels` and is left out. */
function textOf({ content }: Message): string {
  if (typeof content === 'string') return content;
  return (content ?? [])
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('');
}
