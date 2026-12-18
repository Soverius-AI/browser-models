import { collect, describeEngineContract } from '../testing/engine-contract.ts';
import { FakeModel } from '../testing/fake-model.ts';
import { fakeWorker } from '../testing/fake-worker.ts';
import { serveTransformers } from './transformers-worker.ts';
import { TransformersJsEngine } from '../transformers.ts';

const model = new FakeModel();
const loaded: { modelId: string; device: string; dtype: string }[] = [];
const cleared: string[] = [];
const prompts: unknown[] = [];
const runs: Record<string, unknown>[] = [];
/** The revision each model, processor and cache lookup asked for. */
const revisions: (string | undefined)[] = [];
/** The options of each tokenized prompt: the chat template reads its variables there. */
const templates: Record<string, unknown>[] = [];

vi.mock('@huggingface/transformers', () => {
  /** A tokenizer whose chat template makes three tokens of any prompt. */
  const tokenizer = () => ({
    apply_chat_template: (
      _messages: unknown,
      options: Record<string, unknown>,
    ) => {
      if (!options['return_dict']) return [1, 2, 3];
      templates.push(options);
      return { input_ids: 'PROMPT' };
    },
  });
  class TextStreamer {
    constructor(
      readonly tokenizer: unknown,
      readonly options: {
        callback_function: (text: string) => void;
        token_callback_function: (tokens: bigint[]) => void;
      },
    ) {}
  }
  class InterruptableStoppingCriteria {
    interrupt() {
      model.stop();
    }
  }
  interface LoadOptions {
    device: string;
    dtype: string;
    revision?: string;
    progress_callback: (info: unknown) => void;
  }
  async function load(modelId: string, options: LoadOptions): Promise<void> {
    loaded.push({ modelId, device: options.device, dtype: options.dtype });
    revisions.push(options.revision);
    await model.load((fraction) =>
      options.progress_callback({
        status: 'progress_total',
        progress: fraction * 100,
      }),
    );
  }
  async function generate(settings: { streamer: TextStreamer }) {
    const { streamer, ...rest } = settings;
    runs.push(rest);
    for await (const text of model.reply()) {
      streamer.options.token_callback_function([1n]);
      streamer.options.callback_function(text);
    }
  }
  return {
    TextStreamer,
    InterruptableStoppingCriteria,
    env: {},
    ModelRegistry: {
      is_pipeline_cached: async (
        _task: string,
        _modelId: string,
        options: { revision?: string },
      ) => {
        revisions.push(options.revision);
        return model.downloaded;
      },
      clear_pipeline_cache: async (task: string, modelId: string) => {
        cleared.push(`${task}:${modelId}`);
        model.delete();
      },
      is_cached: async () => model.downloaded,
      clear_cache: async (modelId: string) => {
        cleared.push(`model:${modelId}`);
        model.delete();
      },
    },
    AutoProcessor: {
      from_pretrained: async (
        _modelId: string,
        options: { revision?: string } = {},
      ) => {
        revisions.push(options.revision);
        return Object.assign(
          (prompt: string) => Promise.resolve({ input_ids: prompt }),
          {
            tokenizer: tokenizer(),
            apply_chat_template: (
              messages: unknown,
              options: Record<string, unknown>,
            ) => {
              prompts.push(messages);
              templates.push(options);
              return 'PROMPT';
            },
          },
        );
      },
    },
    AutoModelForImageTextToText: {
      from_pretrained: async (modelId: string, options: LoadOptions) => {
        await load(modelId, options);
        return { generate, dispose: async () => model.free() };
      },
    },
    pipeline: async (_task: string, modelId: string, options: LoadOptions) => {
      await load(modelId, options);
      return Object.assign(
        (_messages: unknown, settings: { streamer: TextStreamer }) =>
          generate(settings),
        {
          tokenizer: tokenizer(),
          model: { generate },
          dispose: async () => model.free(),
        },
      );
    },
  };
});

const messages = [{ role: 'user' as const, content: 'Hi' }];

beforeEach(() => {
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
});

describeEngineContract(
  model,
  () => new TransformersJsEngine('onnx-community/Qwen3-0.6B-ONNX'),
);

describe('multimodal models', () => {
  describeEngineContract(
    model,
    () =>
      new TransformersJsEngine('onnx-community/gemma-4-E4B-it-ONNX', {
        task: 'image-text-to-text',
      }),
  );
});

describe('TransformersJsEngine', () => {
  beforeEach(() => {
    model.reset();
    model.downloaded = true;
    loaded.length = 0;
    cleared.length = 0;
    prompts.length = 0;
    runs.length = 0;
    revisions.length = 0;
    templates.length = 0;
  });

  it('is unavailable on WebGPU without a GPU, but works on WASM', async () => {
    Reflect.deleteProperty(navigator, 'gpu');
    expect(await new TransformersJsEngine('a/model').availability()).toBe(
      'unavailable',
    );
    expect(
      await new TransformersJsEngine('a/model', {
        device: 'wasm',
      }).availability(),
    ).toBe('available');
  });

  it('loads with the right device and precision', async () => {
    await new TransformersJsEngine('a/model').load();
    await new TransformersJsEngine('a/model', { device: 'wasm' }).load();

    expect(loaded).toEqual([
      { modelId: 'a/model', device: 'webgpu', dtype: 'q4f16' },
      { modelId: 'a/model', device: 'wasm', dtype: 'q4' },
    ]);
  });

  it('loads multimodal models like Gemma 4 with AutoProcessor and sends them text', async () => {
    const engine = new TransformersJsEngine('a/gemma', {
      task: 'image-text-to-text',
    });

    expect(await collect(engine.generate({ messages }))).toBe('Hello');
    expect(prompts).toEqual([messages]);
  });

  it('loads the revision it is given, and looks for that one in the cache', async () => {
    const pinned = new TransformersJsEngine('a/fine-tune', { revision: 'abc' });
    await pinned.availability();
    await pinned.load();
    await new TransformersJsEngine('a/gemma', {
      task: 'image-text-to-text',
      revision: 'def',
    }).load();
    await new TransformersJsEngine('a/model').load();

    // The cache lookup, the pipeline; the processor and the model; the unpinned pipeline.
    expect(revisions).toEqual(['abc', 'abc', 'def', 'def', undefined]);
  });

  it('gives the chat template its variables, and the model the whole prompt', async () => {
    const engine = new TransformersJsEngine('a/fine-tune', {
      templateVariables: { enable_thinking: false },
    });

    expect(await collect(engine.generate({ messages }))).toBe('Hello');
    expect(templates).toEqual([
      expect.objectContaining({
        enable_thinking: false,
        add_generation_prompt: true,
        truncation: false,
      }),
    ]);
    expect(runs[0]).toMatchObject({ input_ids: 'PROMPT', do_sample: false });
  });

  it('keeps a multimodal model from reasoning, unless the variables say otherwise', async () => {
    await collect(
      new TransformersJsEngine('a/gemma', {
        task: 'image-text-to-text',
      }).generate({ messages }),
    );
    await collect(
      new TransformersJsEngine('a/gemma', {
        task: 'image-text-to-text',
        templateVariables: { enable_thinking: true },
      }).generate({ messages }),
    );

    expect(templates.map((options) => options['enable_thinking'])).toEqual([
      false,
      true,
    ]);
  });

  it('runs without sampling and with 1024 new tokens by default', async () => {
    await collect(new TransformersJsEngine('any/model').generate({ messages }));

    expect(runs[0]).toMatchObject({ max_new_tokens: 1024, do_sample: false });
  });

  it('passes the settings and the native generation options to transformers.js', async () => {
    const engine = new TransformersJsEngine('any/model', {
      maxOutputTokens: 256,
      sampling: 'balanced',
      native: { top_k: 40, temperature: 0.2, max_new_tokens: 10 },
    });
    await collect(engine.generate({ messages }));

    expect(runs[0]).toMatchObject({
      max_new_tokens: 256,
      do_sample: true,
      temperature: 0.7,
      top_k: 40,
    });
  });

  it('reports the tokens of the prompt and the reply', async () => {
    const parts = [];
    for await (const part of new TransformersJsEngine('any/model').generate({
      messages,
    }))
      parts.push(part);

    expect(parts.at(-1)).toEqual({
      type: 'finish',
      reason: 'stop',
      usage: { totalTokens: 5, promptTokens: 3, outputTokens: 2 },
    });
  });

  it('reports a reply that reached maxOutputTokens', async () => {
    const parts = [];
    for await (const part of new TransformersJsEngine('any/model', {
      maxOutputTokens: 2,
    }).generate({ messages }))
      parts.push(part);

    expect(parts.at(-1)).toMatchObject({ type: 'finish', reason: 'length' });
  });

  it('has no context size unless it is given one', () => {
    expect(
      new TransformersJsEngine('any/model').contextWindowSize,
    ).toBeUndefined();
    expect(
      new TransformersJsEngine('any/model', { contextWindowSize: 8192 })
        .contextWindowSize,
    ).toBe(8192);
  });

  it('deletes with the cache helpers that fit the task', async () => {
    await new TransformersJsEngine('a/model').delete();
    await new TransformersJsEngine('a/gemma', {
      task: 'image-text-to-text',
    }).delete();

    expect(cleared).toEqual(['text-generation:a/model', 'model:a/gemma']);
  });

  it('finishes a download that unload() gave up on before it deletes', async () => {
    model.downloaded = false;
    const engine = new TransformersJsEngine('a/model');
    const loading = engine.load().catch(() => undefined);
    await vi.waitFor(() => expect(model.pending).toBe(1));
    await engine.unload();
    await loading;

    const deleted = engine.delete();
    await new Promise((resolve) => setTimeout(resolve));
    expect(cleared).toEqual([]); // still waiting for transformers.js
    expect(await engine.availability()).toBe('downloading');

    model.finishLoad();
    await deleted;
    expect(cleared).toEqual(['text-generation:a/model']);
    expect(model.downloaded).toBe(false);
    expect(model.live).toBe(0);
    expect(await engine.availability()).toBe('downloadable');
  });
});

describe('in a Web Worker', () => {
  const Worker = fakeWorker(serveTransformers);
  beforeEach(() => vi.stubGlobal('Worker', Worker));
  afterEach(() => vi.unstubAllGlobals());

  describeEngineContract(
    model,
    () =>
      new TransformersJsEngine('onnx-community/Qwen3-0.6B-ONNX', {
        worker: true,
      }),
  );
});

describe('TransformersJsEngine in a Web Worker', () => {
  const terminate = vi.fn();
  const Worker = fakeWorker(serveTransformers, terminate);
  let engine: TransformersJsEngine;

  beforeEach(() => {
    model.reset();
    loaded.length = 0;
    cleared.length = 0;
    runs.length = 0;
    Worker.started.length = 0;
    terminate.mockClear();
    vi.stubGlobal('Worker', Worker);
    engine = new TransformersJsEngine('a/model', {
      worker: true,
      device: 'wasm',
      native: { top_k: 40 },
    });
  });

  afterEach(async () => {
    await engine.unload();
    vi.unstubAllGlobals();
  });

  it('keeps the default on the main thread', async () => {
    model.downloaded = true;
    const local = new TransformersJsEngine('a/model');
    try {
      await local.load();
      expect(Worker.started).toHaveLength(0);
    } finally {
      await local.unload();
    }
  });

  it('loads lazily, reports progress, and streams text and usage', async () => {
    expect(Worker.started).toHaveLength(0);
    expect(await engine.availability()).toBe('downloadable');
    const onProgress = vi.fn();
    const loading = engine.load({ onProgress });
    await vi.waitFor(() => expect(model.pending).toBe(1));
    expect(await engine.availability()).toBe('downloading');

    model.progress(0.5);
    model.finishLoad();
    await loading;
    expect(Worker.started).toEqual([
      {
        url: expect.stringContaining('transformers-default.worker.js'),
        options: { type: 'module' },
      },
    ]);
    expect(onProgress).toHaveBeenCalledWith(0.5);
    expect(loaded).toEqual([
      { modelId: 'a/model', device: 'wasm', dtype: 'q4' },
    ]);
    expect(await engine.availability()).toBe('available');

    const parts = [];
    for await (const part of engine.generate({ messages })) parts.push(part);
    expect(parts).toEqual([
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo' },
      {
        type: 'finish',
        reason: 'stop',
        usage: { totalTokens: 5, promptTokens: 3, outputTokens: 2 },
      },
    ]);
    expect(runs[0]).toMatchObject({ top_k: 40 });
  });

  it('says that the model is loading without asking the worker, which is busy loading it', async () => {
    const posted = vi.spyOn(Worker.prototype, 'postMessage');
    const loading = engine.load();
    await vi.waitFor(() => expect(model.pending).toBe(1));
    posted.mockClear();

    expect(await engine.availability()).toBe('downloading');
    expect(posted).not.toHaveBeenCalled();

    model.finishLoad();
    await loading;
    expect(await engine.availability()).toBe('available');
    expect(posted).not.toHaveBeenCalled();
    posted.mockRestore();
  });

  it('aborts a sole load, releases the worker and starts a fresh one on retry', async () => {
    const controller = new AbortController();
    const loading = engine.load({ signal: controller.signal });
    await vi.waitFor(() => expect(model.pending).toBe(1));

    const rejected = expect(loading).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await rejected;
    expect(terminate).toHaveBeenCalledTimes(1);

    // In the fake worker the original download can still finish, but its model is disposed.
    model.finishLoad();
    await vi.waitFor(() => expect(model.live).toBe(0));
    await engine.load();
    expect(Worker.started).toHaveLength(2);
  });

  it('lets a second caller finish the shared load when the first cancels', async () => {
    const controller = new AbortController();
    const first = engine.load({ signal: controller.signal });
    const onProgress = vi.fn();
    const second = engine.load({ onProgress });
    await vi.waitFor(() => expect(model.pending).toBe(1));
    const rejected = expect(first).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await rejected;
    expect(terminate).not.toHaveBeenCalled();
    model.finishLoad();
    await second;
    expect(loaded).toHaveLength(1);
  });

  it.each(['abort', 'return'] as const)(
    'stops an active generation on %s',
    async (action) => {
      model.downloaded = true;
      const controller = new AbortController();
      const parts = engine.generate({ messages, signal: controller.signal });
      expect(await parts.next()).toMatchObject({
        value: { type: 'text', text: 'Hel' },
      });

      if (action === 'abort') {
        controller.abort();
        await expect(parts.next()).rejects.toMatchObject({
          name: 'AbortError',
        });
      } else {
        await parts.return(undefined);
      }
      await vi.waitFor(() => expect(model.stopped).toBe(true));
    },
  );

  it('rejects pending work when unloaded and clears the cache on delete', async () => {
    const loading = engine.load();
    await vi.waitFor(() => expect(model.pending).toBe(1));

    const rejected = expect(loading).rejects.toMatchObject({
      name: 'AbortError',
    });
    await engine.unload();
    await rejected;
    expect(terminate).toHaveBeenCalledTimes(1);
    model.finishLoad();
    await vi.waitFor(() => expect(model.live).toBe(0));

    await engine.load();
    await engine.delete();
    expect(cleared).toEqual(['text-generation:a/model']);
    expect(await engine.availability()).toBe('downloadable');
  });
});
