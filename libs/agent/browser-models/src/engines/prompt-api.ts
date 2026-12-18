/// <reference types="dom-chromium-ai" preserve="true" />

import {
  EngineKind,
  type Availability,
  type ChatMessage,
  type Engine,
  type EnginePart,
  type GenerateRequest,
  type LoadOptions,
  type ModelSettings,
  type Sampling,
} from '../lib/engine.ts';
import { SharedLoad } from './shared-load.ts';

/** Native Prompt API declarations supplied by @types/dom-chromium-ai. */
export type LanguageModelApi = Pick<
  typeof LanguageModel,
  'availability' | 'create'
>;
/** The languages a session must handle, as the browser's Prompt API expects them. */
export type LanguageModelExpectations = Pick<
  LanguageModelCreateCoreOptions,
  'expectedInputs' | 'expectedOutputs'
>;
/** A Prompt API session (`LanguageModel`). */
export type LanguageModelSession = LanguageModel;

/**
 * Takes the same `ModelSettings` as the other engines, so one settings object fits all three.
 * The browser sets the context size and the reply length: only `sampling` applies here.
 */
export interface PromptApiOptions extends ModelSettings {
  /** Languages of the conversation, for example `['en', 'de']`. Default `['en']`. */
  readonly languages?: readonly string[];
  /** The API to use. Defaults to the browser's global `LanguageModel`. */
  readonly languageModel?: LanguageModelApi;
}

/**
 * Engine for the model built into the browser: Gemini Nano in Chrome, Phi-4-mini in Edge.
 * The browser downloads, stores and removes the model itself, so there is no `delete()`.
 * `load()` may need a user gesture.
 */
export class PromptApiEngine implements Engine {
  readonly id = 'prompt-api';
  readonly kind = EngineKind.PromptApi;
  readonly supportsConstraint = true;
  readonly #languageModel: LanguageModelApi | undefined;
  readonly #expectations: LanguageModelExpectations;
  /** A session without history, from `load()` on: it tells the context size and counts tokens. */
  readonly #download: SharedLoad<LanguageModelSession>;
  /** The session of the last finished turn, kept for the next turn of the same conversation. */
  #cached: CachedSession | undefined;
  #contextWindowSize: number | undefined;
  readonly #sampling: Sampling | undefined;

  constructor(options: PromptApiOptions = {}) {
    const languages = options.languages ?? ['en'];
    this.#languageModel = options.languageModel;
    this.#expectations = {
      expectedInputs: [{ type: 'text', languages: [...languages] }],
      expectedOutputs: [{ type: 'text', languages: [...languages] }],
    };
    this.#sampling = options.sampling;
    this.#download = new SharedLoad(
      (onProgress, signal) => this.#startDownload(onProgress, signal),
      async (meter) => meter.destroy(),
    );
  }

  /**
   * The browser sets the context size and only a session tells it, so it is known from
   * `load()` on, or else from the first answer on.
   */
  get contextWindowSize(): number | undefined {
    return this.#contextWindowSize;
  }

  /** What the browser answers for the configured languages; `unavailable` without the Prompt API. */
  async availability(): Promise<Availability> {
    const api = this.#api();
    return api ? api.availability(this.#expectations) : 'unavailable';
  }

  async load(options?: LoadOptions): Promise<void> {
    await this.#download.get(options);
  }

  /** Stops a download this page is waiting for and destroys the kept sessions. */
  async unload(): Promise<void> {
    await this.#download.reset();
    this.#cached?.session.destroy();
    this.#cached = undefined;
  }

  async *generate({
    messages,
    constraint,
    signal,
  }: GenerateRequest): AsyncGenerator<EnginePart> {
    const last = messages.at(-1);
    if (last?.role !== 'user') {
      throw new Error(
        'The last message sent to the Prompt API must be from the user.',
      );
    }
    const history = messages.slice(0, -1);
    // Reuse the last session when it already holds exactly this history: the browser then
    // only reads the new message instead of the whole conversation again.
    const previous = this.#cached;
    const reuse =
      previous && !previous.busy && sameMessages(previous.history, history);
    await this.#ensureFits(
      reuse ? [last] : messages,
      reuse ? (PromptApiEngine.#usageOf(previous.session) ?? 0) : 0,
      signal,
    );
    if (previous && !previous.busy && !reuse) previous.session.destroy();
    const session = reuse
      ? previous.session
      : await this.#requiredApi().create({
          ...this.#expectations,
          ...(this.#sampling ? { samplingMode: this.#sampling } : {}),
          initialPrompts: [...history] as NonNullable<
            LanguageModelCreateOptions['initialPrompts']
          >,
          ...(signal ? { signal } : {}),
        });
    this.#contextWindowSize = PromptApiEngine.#windowOf(session);
    const entry: CachedSession = { session, history, busy: true };
    this.#cached = entry;

    let reply = '';
    let completed = false;
    try {
      const stream = session.promptStreaming(last.content, {
        ...(signal ? { signal } : {}),
        ...(constraint ? { responseConstraint: constraint } : {}),
      });
      const reader = stream.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += value;
        yield { type: 'text', text: value };
      }
      // An aborted stream normally fails by itself; make sure the caller always sees the abort.
      signal?.throwIfAborted();
      entry.history = [...history, last, { role: 'assistant', content: reply }];
      completed = true;
      const totalTokens = PromptApiEngine.#usageOf(session);
      yield {
        type: 'finish',
        reason: 'stop',
        ...(totalTokens === undefined ? {} : { usage: { totalTokens } }),
      };
    } finally {
      entry.busy = false;
      // Keep only a finished session that is still the cached one; an interrupted session
      // has an unknown history. Destroying it also stops the browser from generating.
      if (!completed || this.#cached !== entry) {
        session.destroy();
        if (this.#cached === entry) this.#cached = undefined;
      }
    }
  }

  /**
   * Creates the session without history that `load()` keeps. Creating a session starts the
   * browser's download; this may need a user gesture.
   */
  async #startDownload(
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ): Promise<LanguageModelSession> {
    const api = this.#requiredApi();
    const installed =
      (await api.availability(this.#expectations)) === 'available';
    const meter = await api.create({
      ...this.#expectations,
      signal,
      ...(!installed && {
        monitor(monitor: CreateMonitor) {
          monitor.addEventListener('downloadprogress', (event) =>
            onProgress(event.loaded),
          );
        },
      }),
    });
    if (signal.aborted) {
      meter.destroy();
      signal.throwIfAborted();
    }
    this.#contextWindowSize = PromptApiEngine.#windowOf(meter);
    return meter;
  }

  /**
   * Throws when `messages` do not fit in what is left of the context. The browser would get to
   * work on a prompt it cannot hold; this fails at once and says by how much. Checked once
   * `load()` has given the session that counts tokens; the agent loads before every run.
   */
  async #ensureFits(
    messages: readonly ChatMessage[],
    used: number,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    if (this.#download.state !== 'ready') return;
    const meter = await this.#download.get(signal ? { signal } : {});
    const window = PromptApiEngine.#windowOf(meter);
    if (window === undefined) return;
    const text = messages.map(({ content }) => content).join('\n\n');
    const options = signal ? { signal } : {};
    const needed = await (meter.measureContextUsage
      ? meter.measureContextUsage(text, options)
      : meter.measureInputUsage?.(text, options));
    if (needed === undefined) return;
    if (used + needed > window)
      throw new Error(
        `The prompt needs about ${needed} tokens, but the browser's model has room for ${window - used} more (${window} in all). Shorten the system prompt or the tools, or pick a model with a larger context.`,
      );
  }

  /** Looked up on use, so the engine can be created where the API is missing (SSR). */
  #api(): LanguageModelApi | undefined {
    return (
      this.#languageModel ??
      (typeof LanguageModel === 'undefined' ? undefined : LanguageModel)
    );
  }

  #requiredApi(): LanguageModelApi {
    const api = this.#api();
    if (!api)
      throw new Error(
        'The Prompt API (LanguageModel) is not available in this browser.',
      );
    return api;
  }

  /** The context size; `inputQuota` in browsers before `contextWindow`. */
  static #windowOf(session: LanguageModelSession): number | undefined {
    return session.contextWindow ?? session.inputQuota;
  }

  /** The tokens the session holds; `inputUsage` in browsers before `contextUsage`. */
  static #usageOf(session: LanguageModelSession): number | undefined {
    return session.contextUsage ?? session.inputUsage;
  }
}

interface CachedSession {
  readonly session: LanguageModelSession;
  history: readonly ChatMessage[];
  busy: boolean;
}

function sameMessages(
  a: readonly ChatMessage[],
  b: readonly ChatMessage[],
): boolean {
  return (
    a.length === b.length &&
    a.every((message, i) => {
      const other = b[i];
      return (
        other !== undefined &&
        message.role === other.role &&
        message.content.trim() === other.content.trim()
      );
    })
  );
}
