import {
  SAMPLING_TEMPERATURE,
  type Availability,
  type ChatMessage,
  type EnginePart,
  type GenerateRequest,
  type LoadOptions,
  type ModelSettings,
  type Sampling,
} from '../lib/engine.ts';
import { AsyncQueue } from '../lib/async-queue.ts';
import { opfsCache, type FileCache } from './opfs-cache.ts';
import { SharedLoad } from './shared-load.ts';
import type {
  GenerationConfig,
  InterruptableStoppingCriteria,
  PreTrainedTokenizer,
  ProgressInfo,
  TextStreamer,
} from '@huggingface/transformers';

export interface TransformersJsRuntimeOptions extends ModelSettings {
  /**
   * How the model is loaded.
   * - `text-generation` (default): text-only models, for example "onnx-community/Qwen3-0.6B-ONNX".
   * - `image-text-to-text`: multimodal models loaded with `AutoProcessor`, for example
   *   "onnx-community/gemma-4-E4B-it-ONNX". This engine sends them text only.
   */
  readonly task?: 'text-generation' | 'image-text-to-text';
  /**
   * The commit, branch or tag of the model repository. Default: `main`. Give a commit, so that
   * the page keeps loading the files it was tested with: a fine-tune only suits the prompt it
   * was trained on.
   */
  readonly revision?: string;
  /**
   * Variables of the model's chat template, for example `{ enable_thinking: false }` for a model
   * that must not reason before it answers. Default: none on `text-generation`, and
   * `{ enable_thinking: false }` on `image-text-to-text`.
   */
  readonly templateVariables?: Readonly<Record<string, unknown>>;
  /** Where the model runs. `webgpu` is fast; `wasm` works without a GPU. Default `webgpu`. */
  readonly device?: 'webgpu' | 'wasm';
  /** Weight precision. Default `q4f16` on WebGPU and `q4` on WASM. */
  readonly dtype?: 'q4f16' | 'q4' | 'q8' | 'fp16' | 'fp32';
  /** Default 1024. */
  readonly maxOutputTokens?: number;
  /**
   * Sets `do_sample` and `temperature`. Default: always the likeliest word (`do_sample: false`),
   * like `most-predictable`.
   */
  readonly sampling?: Sampling;
  /**
   * How many tokens the agent may send before it compacts the conversation. transformers.js
   * has no context size to set: the context is the model's own, limited only by memory.
   * Without this setting long conversations are never compacted and can run out of GPU memory.
   */
  readonly contextWindowSize?: number;
  /**
   * Any other transformers.js generation setting, passed to every run as it is: `top_p`,
   * `top_k`, `repetition_penalty` and so on. The settings above win over the same option in here.
   */
  readonly native?: Partial<GenerationConfig>;
  /**
   * Where model files are stored. `cache-api` (default) is transformers.js' own choice;
   * `opfs` stores them in the Origin Private File System. transformers.js keeps this setting
   * globally, so it applies to every transformers.js model on the page.
   */
  readonly storage?: 'cache-api' | 'opfs';
}

type Dtype = NonNullable<TransformersJsRuntimeOptions['dtype']>;
type TransformersLibrary = typeof import('@huggingface/transformers');

/** What the engine needs from a loaded model, whichever way it was loaded. */
interface Runner {
  readonly tokenizer: PreTrainedTokenizer;
  /** The variables the run gives the chat template: the prompt is counted with them too. */
  readonly templateVariables: Readonly<Record<string, unknown>>;
  run(
    messages: readonly ChatMessage[],
    settings: {
      streamer: TextStreamer;
      stopping: InterruptableStoppingCriteria;
    },
  ): Promise<unknown>;
  /** Frees the ONNX sessions and GPU buffers. */
  dispose(): Promise<unknown>;
}

/**
 * Engine for transformers.js: ONNX models from the Hugging Face Hub. Weights are stored by
 * transformers.js (Cache API). The library is loaded on first use, so it is not part of
 * your initial bundle.
 */
export class TransformersJsRuntime {
  readonly #modelId: string;
  readonly #task: 'text-generation' | 'image-text-to-text';
  readonly #device: 'webgpu' | 'wasm';
  readonly #dtype: Dtype;
  readonly #revision: string | undefined;
  readonly #templateVariables: Readonly<Record<string, unknown>> | undefined;
  readonly #generation: Partial<GenerationConfig>;
  /** Only opens the OPFS folder when a file is read or written. */
  readonly #cache: FileCache | undefined;
  readonly #model: SharedLoad<Runner>;
  /** Settles when transformers.js has finished the last load, also one unload() gave up on. */
  #lastLoad: Promise<unknown> = Promise.resolve();
  #deleting = false;
  #library: Promise<TransformersLibrary> | undefined;

  constructor(modelId: string, options: TransformersJsRuntimeOptions = {}) {
    this.#modelId = modelId;
    this.#task = options.task ?? 'text-generation';
    this.#device = options.device ?? 'webgpu';
    this.#dtype = options.dtype ?? (this.#device === 'webgpu' ? 'q4f16' : 'q4');
    this.#revision = options.revision;
    this.#templateVariables = options.templateVariables;
    const temperature =
      options.sampling === undefined
        ? 0
        : SAMPLING_TEMPERATURE[options.sampling];
    this.#generation = {
      ...options.native,
      max_new_tokens: options.maxOutputTokens ?? 1024,
      ...(temperature > 0
        ? { do_sample: true, temperature }
        : { do_sample: options.native?.do_sample ?? false }),
    };
    this.#cache = options.storage === 'opfs' ? opfsCache() : undefined;
    this.#model = new SharedLoad(
      (onProgress, signal) => {
        const loading = this.#start(onProgress, signal, this.#lastLoad);
        this.#lastLoad = loading.catch(() => undefined);
        return loading;
      },
      (runner) => runner.dispose(),
    );
  }

  /** `unavailable` without WebGPU (on `device: 'webgpu'`); `available` once the files are cached. */
  async availability(): Promise<Availability> {
    if (this.#device === 'webgpu' && !('gpu' in navigator))
      return 'unavailable';
    if (this.#model.state === 'loading' || this.#deleting) return 'downloading';
    if (this.#model.state === 'ready') return 'available';
    const { ModelRegistry } = await this.#transformers();
    // `image-text-to-text` is not a transformers.js pipeline task, so multimodal models use the
    // model-level helpers, which cover model, tokenizer and processor files.
    const cached =
      this.#task === 'text-generation'
        ? await ModelRegistry.is_pipeline_cached(
            this.#task,
            this.#modelId,
            this.#files(),
          )
        : await ModelRegistry.is_cached(this.#modelId, this.#files());
    return cached ? 'available' : 'downloadable';
  }

  async load(options?: LoadOptions): Promise<void> {
    await this.#model.get(options);
  }

  async unload(): Promise<void> {
    await this.#model.reset();
  }

  async delete(): Promise<void> {
    this.#deleting = true;
    try {
      // transformers.js cannot stop a download. Let it finish first, so that no file is
      // written after the cache is cleared.
      await this.#lastLoad;
      await this.unload();
      await this.#clearCache();
    } finally {
      this.#deleting = false;
    }
  }

  async #clearCache(): Promise<void> {
    const { ModelRegistry } = await this.#transformers();
    if (this.#task === 'text-generation') {
      await ModelRegistry.clear_pipeline_cache(
        this.#task,
        this.#modelId,
        this.#files(),
      );
    } else {
      await ModelRegistry.clear_cache(this.#modelId, this.#files());
    }
  }

  async *generate({
    messages,
    signal,
  }: GenerateRequest): AsyncGenerator<EnginePart> {
    const runner = await this.#model.get(signal ? { signal } : {});
    const { TextStreamer, InterruptableStoppingCriteria } =
      await this.#transformers();
    const stopping = new InterruptableStoppingCriteria();
    const stop = () => stopping.interrupt();
    signal?.addEventListener('abort', stop);

    // transformers.js calls back with text pieces; hand them to the async generator.
    const queue = new AsyncQueue<EnginePart>();
    let outputTokens = 0;
    const streamer = new TextStreamer(runner.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: (text) => {
        if (text) queue.push({ type: 'text', text });
      },
      token_callback_function: (tokens) => {
        outputTokens += tokens.length;
      },
    });
    const promptTokens = countPromptTokens(
      runner.tokenizer,
      messages,
      runner.templateVariables,
    );
    runner.run(messages, { streamer, stopping }).then(
      () => queue.close(),
      (error: unknown) => queue.fail(error),
    );

    let finished = false;
    try {
      yield* queue;
      finished = true;
      // transformers.js ends quietly when interrupted; report the abort to the caller.
      signal?.throwIfAborted();
      const limit = this.#generation.max_new_tokens;
      yield {
        type: 'finish',
        reason:
          limit !== undefined && limit !== null && outputTokens >= limit
            ? 'length'
            : 'stop',
        usage: {
          totalTokens: (promptTokens ?? 0) + outputTokens,
          ...(promptTokens === undefined ? {} : { promptTokens }),
          outputTokens,
        },
      };
    } finally {
      signal?.removeEventListener('abort', stop);
      // The caller stopped reading early: stop generating.
      if (!finished) stop();
    }
  }

  /** The files this engine uses of the model repository. */
  #files(): { device: 'webgpu' | 'wasm'; dtype: Dtype; revision?: string } {
    return {
      device: this.#device,
      dtype: this.#dtype,
      ...(this.#revision !== undefined && { revision: this.#revision }),
    };
  }

  async #start(
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
    previousLoad: Promise<unknown>,
  ): Promise<Runner> {
    // One load at a time: a load that unload() gave up on is still running in transformers.js.
    await previousLoad;
    let percent = -1;
    const progress_callback = (info: ProgressInfo) => {
      if (info.status !== 'progress_total') return;
      // transformers.js reports every chunk it reads, thousands a second from storage.
      if (Math.floor(info.progress) === percent) return;
      percent = Math.floor(info.progress);
      onProgress(info.progress / 100);
    };
    const runner = await (this.#task === 'text-generation'
      ? this.#loadPipeline(progress_callback)
      : this.#loadMultimodal(progress_callback));
    // transformers.js cannot stop a load: a model that arrives after unload() is freed here.
    if (signal.aborted) {
      await runner.dispose();
      signal.throwIfAborted();
    }
    return runner;
  }

  async #loadPipeline(
    progress_callback: (info: ProgressInfo) => void,
  ): Promise<Runner> {
    const { pipeline } = await this.#transformers();
    const pipe = await pipeline('text-generation', this.#modelId, {
      ...this.#files(),
      progress_callback,
    });
    const templateVariables = this.#templateVariables;
    return {
      tokenizer: pipe.tokenizer,
      templateVariables: templateVariables ?? {},
      run: (messages, { streamer, stopping }) => {
        const settings = {
          ...this.#generation,
          streamer,
          stopping_criteria: stopping,
        };
        if (!templateVariables) return pipe([...messages], settings);
        // The pipeline gives the template no variables: write the prompt here, whole, and
        // call the model the pipeline loaded.
        const inputs = pipe.tokenizer.apply_chat_template([...messages], {
          add_generation_prompt: true,
          tokenize: true,
          return_tensor: true,
          return_dict: true,
          truncation: false,
          ...templateVariables,
        }) as Record<string, unknown>;
        return pipe.model.generate({ ...inputs, ...settings });
      },
      dispose: () => pipe.dispose(),
    };
  }

  /** The way the Gemma 4 model card loads the model: AutoProcessor plus the model class. */
  async #loadMultimodal(
    progress_callback: (info: ProgressInfo) => void,
  ): Promise<Runner> {
    const { AutoProcessor, AutoModelForImageTextToText } =
      await this.#transformers();
    const revision =
      this.#revision === undefined ? {} : { revision: this.#revision };
    const [processor, model] = await Promise.all([
      AutoProcessor.from_pretrained(this.#modelId, revision),
      AutoModelForImageTextToText.from_pretrained(this.#modelId, {
        ...this.#files(),
        progress_callback,
      }),
    ]);
    const tokenizer = processor.tokenizer;
    if (!tokenizer) {
      await model.dispose();
      throw new Error(`${this.#modelId} has no tokenizer.`);
    }
    // `enable_thinking` is a chat-template variable from the Gemma 4 model card.
    const templateVariables = this.#templateVariables ?? {
      enable_thinking: false,
    };
    return {
      tokenizer,
      templateVariables,
      run: async (messages, { streamer, stopping }) => {
        // The typings do not list template variables, so they go through a separate object.
        const templateOptions = {
          add_generation_prompt: true,
          ...templateVariables,
        };
        const prompt = processor.apply_chat_template(
          [...messages],
          templateOptions,
        );
        const inputs = await processor(prompt, null, null, {
          add_special_tokens: false,
        });
        return model.generate({
          ...inputs,
          ...this.#generation,
          streamer,
          stopping_criteria: stopping,
        });
      },
      dispose: () => model.dispose(),
    };
  }

  /**
   * transformers.js is large: it is imported on first use, once per engine, and pointed at
   * the chosen storage.
   */
  #transformers(): Promise<TransformersLibrary> {
    this.#library ??= import('@huggingface/transformers').then(
      (library) => {
        if (this.#cache) {
          library.env.useCustomCache = true;
          library.env.customCache = this.#cache;
        }
        return library;
      },
      (error: unknown) => {
        this.#library = undefined; // allow a retry, for example after being offline
        throw error;
      },
    );
    return this.#library;
  }
}

/** The tokens of the prompt with the model's chat template, or undefined when it cannot tell. */
function countPromptTokens(
  tokenizer: PreTrainedTokenizer,
  messages: readonly ChatMessage[],
  templateVariables: Readonly<Record<string, unknown>>,
): number | undefined {
  try {
    const ids: unknown = tokenizer.apply_chat_template([...messages], {
      ...templateVariables,
      tokenize: true,
      add_generation_prompt: true,
      return_tensor: false,
      return_dict: false,
    });
    return Array.isArray(ids) ? ids.length : undefined;
  } catch {
    return undefined; // a template that needs more than text; the run itself reports problems
  }
}
