import type {
  ConversationConfig,
  EngineSettings,
  Message,
} from '@litert-lm/core';
import { EngineKind } from '../lib/engine.ts';
import { collect, describeEngineContract } from '../testing/engine-contract.ts';
import { fakeOpfs } from '../testing/fake-opfs.ts';
import { fakeWorker } from '../testing/fake-worker.ts';
import { FakeModel } from '../testing/fake-model.ts';
import { serveLiteRtLm, type WorkerPort } from './litert-lm-worker.ts';
import { LiteRtLmEngine } from './litert-lm.ts';

/** The model file is the one in the fake OPFS: the engine stores it, `delete()` removes it. */
const opfs = fakeOpfs();
const model = new FakeModel();
Object.defineProperty(model, 'downloaded', {
  get: () => [...opfs.files.values()].some((file) => file.size > 0),
  set: (downloaded: boolean) => {
    // The download is this engine's own code: only a stored file counts, not FakeModel's flag.
    if (!downloaded) opfs.files.clear();
  },
});

const created: EngineSettings[] = [];
const conversations: ConversationConfig[] = [];
const sent: Message[] = [];
const fetches: { url: string; init: RequestInit | undefined }[] = [];
let deletedConversations = 0;
let finishReason: NonNullable<Message['finish_reason']> = 'stop';
/** The file size the Hugging Face Hub reports, if any. */
let hubSize: number | undefined;
/** The `Module` LiteRT-LM's Wasm loader found, as Emscripten reads it. */
let wasmLocator: { locateFile(file: string): string } | undefined;
/** The tokens LiteRT-LM decoded for the last reply. */
let decodedTokens = 3;
/** The calls LiteRT-LM read from the model's reply, sent after its text. */
let toolCalls: Message['tool_calls'];
/** What the stream fails with after the text, like LiteRT-LM on a call it cannot read. */
let readError: Error | undefined;

vi.mock('@litert-lm/core', () => {
  class Conversation {
    sendMessageStreaming(message: Message): ReadableStream<Message> {
      sent.push(message);
      const reply = model.reply();
      return new ReadableStream<Message>({
        async pull(controller) {
          const { done, value } = await reply.next();
          if (!done) {
            controller.enqueue({
              role: 'model',
              content: [{ type: 'text', text: value }],
              channels: { thought: 'ignored' },
            });
            return;
          }
          if (readError) {
            controller.error(readError);
            return;
          }
          if (toolCalls)
            controller.enqueue({ role: 'model', tool_calls: toolCalls });
          // Like LiteRT-LM: the last element ends the turn and has no content.
          controller.enqueue({ role: 'model', finish_reason: finishReason });
          controller.close();
        },
        // Like LiteRT-LM: cancelling the stream cancels the reply.
        cancel: () => this.cancel(),
      });
    }

    cancel(): void {
      model.stop();
    }

    async getTokenCount(): Promise<number> {
      return 9;
    }

    async getBenchmarkInfo() {
      return { lastPrefillTokenCount: 6, lastDecodeTokenCount: decodedTokens };
    }

    async delete(): Promise<void> {
      deletedConversations++;
    }
  }

  class Engine {
    readonly settings: { mainExecutorSettings: { maxNumTokens: number } };

    constructor(settings: EngineSettings) {
      this.settings = {
        mainExecutorSettings: {
          maxNumTokens: settings.mainExecutorSettings?.maxNumTokens ?? 4096,
        },
      };
    }

    static async create(settings: EngineSettings): Promise<Engine> {
      created.push(settings);
      await model.load();
      return new Engine(settings);
    }

    async createConversation(config: ConversationConfig) {
      conversations.push(config);
      return new Conversation();
    }

    async delete(): Promise<void> {
      model.free();
    }
  }

  return {
    Engine,
    Backend: { CPU: 2, GPU: 3 },
    SamplerType: { GREEDY: 3 },
    LiteRtLm: { DEFAULT_WASM_PATH: 'https://cdn.test/litert-lm/wasm' },
    getGlobalLiteRtLmPromise: () => undefined,
    getOrLoadGlobalLiteRtLm: vi.fn(async () => {
      // What Emscripten would get: the file locator set for a worker, if any.
      wasmLocator = Reflect.get(globalThis, 'Module');
      Reflect.deleteProperty(globalThis, 'Module');
      return {};
    }),
    resolveModel: async (input: string) => ({
      model: {
        url: `https://hf.co/${input.slice(5)}/model.litertlm`,
        ...(hubSize === undefined ? {} : { size: hubSize }),
      },
    }),
  };
});

/**
 * The download: 1000 bytes whose progress and end the contract tests drive through `model`.
 * Like `fetch`, the body fails when the request's signal aborts.
 */
async function stubbedFetch(url: string, init?: RequestInit) {
  const signal = init?.signal;
  signal?.throwIfAborted();
  fetches.push({ url, init });
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener('abort', () => controller.error(signal.reason));
      void (async () => {
        try {
          await model.load((fraction) => {
            if (!signal?.aborted)
              controller.enqueue(new Uint8Array(fraction * 1000));
          });
        } catch (error) {
          controller.error(error);
          return;
        }
        model.free(); // a downloaded file is no model in memory
        if (signal?.aborted) return;
        controller.enqueue(new Uint8Array(1)); // too little to move the progress
        controller.close();
      })();
    },
  });
  return new Response(body, { headers: { 'content-length': '1000' } });
}
vi.stubGlobal('fetch', stubbedFetch);

/** Terminating the worker does what ending a real one does: stop the load, free the model. */
const FakeWorker = fakeWorker((port) =>
  serveLiteRtLm(port as unknown as WorkerPort),
);
vi.stubGlobal('Worker', FakeWorker);

const messages = [
  { role: 'system' as const, content: 'Be brief.' },
  { role: 'user' as const, content: 'Hi' },
];

beforeEach(() => {
  opfs.files.clear();
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
  Object.defineProperty(navigator, 'storage', {
    value: { getDirectory: opfs.root },
    configurable: true,
  });
});

describe('in a worker', () => {
  describeEngineContract(
    model,
    () => new LiteRtLmEngine('hf://litert-community/gemma-4-E2B-it-litert-lm'),
  );
});

describe('on the main thread', () => {
  describeEngineContract(
    model,
    () =>
      new LiteRtLmEngine('hf://litert-community/gemma-4-E2B-it-litert-lm', {
        worker: false,
      }),
  );
});

describe('LiteRtLmEngine', () => {
  const gemma = 'hf://litert-community/gemma-4-E2B-it-litert-lm';

  /** Stores the model file, as a finished download would. */
  async function storeModel(): Promise<void> {
    const engine = new LiteRtLmEngine(gemma);
    const loading = engine.load();
    await vi.waitFor(() => expect(model.pending).toBe(1));
    model.finishLoad();
    await loading;
    await engine.unload();
  }

  beforeEach(async () => {
    model.reset();
    hubSize = undefined;
    await storeModel();
    created.length = 0;
    conversations.length = 0;
    sent.length = 0;
    fetches.length = 0;
    deletedConversations = 0;
    finishReason = 'stop';
    decodedTokens = 3;
    toolCalls = undefined;
    readError = undefined;
    FakeWorker.started.length = 0;
  });

  it("runs the model in the package's worker by default", async () => {
    await new LiteRtLmEngine(gemma).load();

    expect(FakeWorker.started).toEqual([
      {
        url: expect.stringMatching(/\/litert-lm-default\.worker\.js$/),
        options: { type: 'module' },
      },
    ]);
  });

  it('runs the model on the main thread with worker: false, or in your own worker', async () => {
    await new LiteRtLmEngine(gemma, { worker: false }).load();
    expect(FakeWorker.started).toEqual([]);

    const own = vi.fn(() => new Worker(new URL('https://app.test/my.js')));
    await new LiteRtLmEngine(gemma, { worker: own }).load();
    expect(own).toHaveBeenCalledOnce();
  });

  it('rejects the load when the worker fails to start, and ends that worker', async () => {
    const worker = new Worker(new URL('https://app.test/broken.js'));
    const terminate = vi.spyOn(worker, 'terminate');
    const loading = new LiteRtLmEngine(gemma, { worker: () => worker }).load();
    worker.onerror?.(
      Object.assign(new Event('error'), { message: 'Not found' }) as ErrorEvent,
    );

    await expect(loading).rejects.toThrow(
      'The LiteRT-LM worker failed: Not found',
    );
    expect(terminate).toHaveBeenCalled();
  });

  it('yields nothing after an abort, also parts already on their way', async () => {
    for (const worker of [undefined, false] as const) {
      // The model sends the whole reply before the abort can reach it.
      vi.spyOn(model, 'reply').mockImplementationOnce(async function* () {
        yield 'Hel';
        yield 'lo';
      });
      const abort = new AbortController();
      const parts: string[] = [];
      const reply = new LiteRtLmEngine(
        gemma,
        worker === undefined ? {} : { worker },
      ).generate({ messages, signal: abort.signal });

      await expect(
        (async () => {
          for await (const part of reply) {
            if (part.type === 'text') parts.push(part.text);
            await new Promise((resolve) => setTimeout(resolve, 20));
            abort.abort();
          }
        })(),
      ).rejects.toThrow('aborted');
      expect(parts).toEqual(['Hel']);
    }
  });

  it('says so when the worker file cannot be loaded', async () => {
    const worker = new Worker(new URL('https://app.test/missing.js'));
    const loading = new LiteRtLmEngine(gemma, { worker: () => worker }).load();
    worker.onerror?.(new Event('error') as ErrorEvent);

    await expect(loading).rejects.toThrow(
      'The LiteRT-LM worker failed: its file could not be loaded',
    );
  });

  it('reports a failure of the model in the worker as it is', async () => {
    const engine = new LiteRtLmEngine(gemma);
    await engine.load();
    const reply = engine.generate({ messages: [] });

    await expect(collect(reply)).rejects.toThrow(
      'generate() needs at least one message.',
    );
  });

  it('is unavailable without WebGPU, unless it runs on the CPU backend', async () => {
    Reflect.deleteProperty(navigator, 'gpu');

    expect(await new LiteRtLmEngine(gemma).availability()).toBe('unavailable');
    expect(
      await new LiteRtLmEngine(gemma, {
        engineSettings: { backend: 2 },
      }).availability(),
    ).toBe('available');
  });

  it('downloads the file LiteRT-LM picks once and loads it from storage', async () => {
    model.reset();
    const engine = new LiteRtLmEngine(gemma);
    const loading = engine.load();
    await vi.waitFor(() => expect(model.pending).toBe(1));
    model.finishLoad();
    await loading;
    await new LiteRtLmEngine(gemma).load();

    expect(fetches.map(({ url }) => url)).toEqual([
      'https://hf.co/litert-community/gemma-4-E2B-it-litert-lm/model.litertlm',
    ]);
    expect(created).toHaveLength(2);
    expect(created[1]?.model).toBeInstanceOf(File);
    expect(engine.id).toBe(`litert-lm:${gemma}`);
    expect(engine.kind).toBe(EngineKind.LiteRtLm);
  });

  it('keeps no file that is shorter than the Hub says', async () => {
    model.reset();
    hubSize = 5000;
    const engine = new LiteRtLmEngine(gemma);
    const loading = engine.load();
    await vi.waitFor(() => expect(model.pending).toBe(1));
    model.finishLoad();

    await expect(loading).rejects.toThrow('stopped after 1 of 5000 bytes');
    expect(await engine.availability()).toBe('downloadable');
  });

  it('sends the access token with the download', async () => {
    model.reset();
    const engine = new LiteRtLmEngine(gemma, { accessToken: 'hf_user' });
    const loading = engine.load();
    await vi.waitFor(() => expect(model.pending).toBe(1));
    model.finishLoad();
    await loading;

    expect(fetches[0]?.init?.headers).toEqual({
      Authorization: 'Bearer hf_user',
    });
  });

  it('loads the Wasm files from wasmPath', async () => {
    const { getOrLoadGlobalLiteRtLm } = await import('@litert-lm/core');
    await new LiteRtLmEngine(gemma, { wasmPath: '/litert-lm/wasm/' }).load();

    expect(getOrLoadGlobalLiteRtLm).toHaveBeenCalledWith('/litert-lm/wasm/');
  });

  it('sends the history as the preface and the last message as the turn', async () => {
    const engine = new LiteRtLmEngine(gemma);

    expect(await collect(engine.generate({ messages }))).toBe('Hello');
    expect(conversations[0]?.preface?.messages).toEqual([messages[0]]);
    expect(sent).toEqual([messages[1]]);
    expect(deletedConversations).toBe(1);
  });

  it('fails a reply the worker cannot be sent, instead of waiting for it', async () => {
    const engine = new LiteRtLmEngine(gemma);
    const messages = [
      { role: 'user' as const, content: 'Hi', note: () => 'no' },
    ];

    await expect(collect(engine.generate({ messages }))).rejects.toThrow(
      /could not be cloned/,
    );
  });

  it("declares the tools in the model's own format, and its calls and results in the history", async () => {
    const engine = new LiteRtLmEngine(gemma);
    const tools = [
      // Like a tool of the agent: it carries a function, which no worker message can.
      {
        name: 'pageTitle',
        description: 'The title of the page.',
        run: () => 'Docs',
      },
      {
        name: 'getWeather',
        description: 'The weather of a city.',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string' } },
        },
      },
    ];
    const call = '```tool_call\n{"name": "pageTitle", "arguments": {}}\n```';
    const result = '```tool_result\n{"name":"pageTitle","result":"Docs"}\n```';

    await collect(
      engine.generate({
        messages: [
          { role: 'user', content: 'Title?' },
          { role: 'assistant', content: `Let me look.\n${call}` },
          { role: 'user', content: result },
        ],
        tools,
      }),
    );

    expect(conversations[0]?.preface?.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'pageTitle',
          description: 'The title of the page.',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function',
        function: { ...tools[1], parameters: tools[1]?.parameters },
      },
    ]);
    expect(conversations[0]?.preface?.messages).toEqual([
      { role: 'user', content: 'Title?' },
      {
        role: 'assistant',
        content: 'Let me look.',
        tool_calls: [
          { type: 'function', function: { name: 'pageTitle', arguments: {} } },
        ],
      },
    ]);
    expect(sent).toEqual([
      {
        role: 'tool',
        content: [
          {
            type: 'tool_response',
            name: 'pageTitle',
            response: { result: 'Docs' },
          },
        ],
      },
    ]);
  });

  it('returns the calls LiteRT-LM read as tool_call blocks, for the agent to check', async () => {
    toolCalls = [
      {
        type: 'function',
        function: { name: 'getWeather', arguments: { city: 'Vienna' } },
      },
    ];
    const tools = [
      { name: 'getWeather', description: 'The weather of a city.' },
    ];

    expect(
      await collect(new LiteRtLmEngine(gemma).generate({ messages, tools })),
    ).toBe(
      'Hello```tool_call\n{"name":"getWeather","arguments":{"city":"Vienna"}}\n```',
    );
  });

  it('hands on a call LiteRT-LM cannot read as the model wrote it, for the repair', async () => {
    readError = new Error(
      'Failed to parse tool calls from code block: call:page{html:<|"|><h3>Hi</h3><|"|>,}\nfull response: <|tool_call>call:page{html:<|"|><h3>Hi</h3><|"|>,}<tool_call|>\nerror: Failed to parse FC tool calls',
    );
    const tools = [{ name: 'page', description: 'Shows a page.' }];

    expect(
      await collect(new LiteRtLmEngine(gemma).generate({ messages, tools })),
    ).toBe('Hello```tool_call\ncall:page{html:<|"|><h3>Hi</h3><|"|>,}\n```');
  });

  it('keeps tool blocks as text without tools, for example for a summary', async () => {
    const history = [
      {
        role: 'assistant' as const,
        content: '```tool_call\n{"name": "x"}\n```',
      },
      { role: 'user' as const, content: 'Sum it up.' },
    ];
    await collect(new LiteRtLmEngine(gemma).generate({ messages: history }));

    expect(conversations[0]?.preface).toEqual({ messages: [history[0]] });
  });

  it('points the Wasm loader of a worker to the Wasm files, not to the worker file', async () => {
    await new LiteRtLmEngine(gemma).load();
    expect(wasmLocator).toBeUndefined(); // on a page, the loader finds them itself

    vi.stubGlobal('importScripts', () => undefined);
    vi.stubGlobal('location', new URL('https://app.test/assets/worker.js'));
    try {
      await new LiteRtLmEngine(gemma).load();
      expect(wasmLocator?.locateFile('x.wasm')).toBe(
        'https://cdn.test/litert-lm/wasm/x.wasm',
      );
      await new LiteRtLmEngine(gemma, { wasmPath: '/wasm/' }).load();
      expect(wasmLocator?.locateFile('x.wasm')).toBe(
        'https://app.test/wasm/x.wasm',
      );
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal('fetch', stubbedFetch);
      vi.stubGlobal('Worker', FakeWorker);
    }
  });

  it('passes the settings and the native session options to LiteRT-LM', async () => {
    const engine = new LiteRtLmEngine(gemma, {
      contextWindowSize: 8192,
      maxOutputTokens: 256,
      sampling: 'balanced',
      native: {
        samplerParams: { k: 40, temperature: 0.2 },
        maxOutputTokens: 9,
      },
      engineSettings: { mainExecutorSettings: { maxNumTokens: 2048 } },
    });
    await collect(engine.generate({ messages }));
    await collect(
      new LiteRtLmEngine(gemma, { sampling: 'most-predictable' }).generate({
        messages,
      }),
    );

    expect(created[0]?.mainExecutorSettings?.maxNumTokens).toBe(8192);
    expect(conversations[0]?.sessionConfig).toEqual({
      maxOutputTokens: 256,
      samplerParams: { k: 40, temperature: 0.7 },
    });
    expect(conversations[1]?.sessionConfig).toEqual({
      samplerParams: { type: 3 },
    });
  });

  it('knows the context size from the option, or from the model once loaded', async () => {
    expect(
      new LiteRtLmEngine(gemma, { contextWindowSize: 8192 }).contextWindowSize,
    ).toBe(8192);
    const engine = new LiteRtLmEngine(gemma);
    expect(engine.contextWindowSize).toBeUndefined();

    await engine.load();
    expect(engine.contextWindowSize).toBe(4096);
  });

  it('reports the tokens used, and a full context as length', async () => {
    finishReason = 'max_tokens';
    const parts = [];
    for await (const part of new LiteRtLmEngine(gemma).generate({ messages }))
      parts.push(part);

    expect(parts.at(-1)).toEqual({
      type: 'finish',
      reason: 'length',
      usage: { totalTokens: 9, promptTokens: 6, outputTokens: 3 },
    });
  });

  it('reports a reply cut by maxOutputTokens as length', async () => {
    const finish = async (maxOutputTokens: number) => {
      const parts = [];
      for await (const part of new LiteRtLmEngine(gemma, {
        maxOutputTokens,
      }).generate({ messages }))
        parts.push(part);
      return parts.at(-1);
    };

    expect(await finish(3)).toMatchObject({ reason: 'length' });
    expect(await finish(4)).toMatchObject({ reason: 'stop' });
  });

  it('turns the benchmark info on for the token counts, unless told not to', async () => {
    await new LiteRtLmEngine(gemma).load();
    await new LiteRtLmEngine(gemma, {
      engineSettings: { benchmarkEnabled: false },
    }).load();

    expect(created.map((settings) => settings.benchmarkEnabled)).toEqual([
      true,
      false,
    ]);
  });
});
