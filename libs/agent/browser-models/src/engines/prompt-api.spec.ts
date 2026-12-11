import type { ChatMessage } from '../lib/engine.ts';
import { collect, describeEngineContract } from '../testing/engine-contract.ts';
import { FakeModel } from '../testing/fake-model.ts';
import { PromptApiEngine, type LanguageModelApi } from './prompt-api.ts';

/**
 * A stand-in for the browser's LanguageModel that records what it was given. Like the browser,
 * it holds the model in memory while any session is open. A token is four characters.
 */
function fakeLanguageModel(model = new FakeModel(), contextWindow = 9216) {
  model.downloaded = true;
  const calls = {
    initialPrompts: [] as LanguageModelCreateOptions['initialPrompts'][],
    expectations: [] as unknown[],
    prompts: [] as LanguageModelPrompt[],
    constraints: [] as unknown[],
    samplingModes: [] as unknown[],
    monitors: 0,
    destroyed: 0,
  };
  let open = 0;
  const api: LanguageModelApi = {
    availability: async (options) => {
      calls.expectations.push(options);
      if (model.pending > 0) return 'downloading';
      return model.downloaded ? 'available' : 'downloadable';
    },
    async create(options) {
      calls.initialPrompts.push(options?.initialPrompts);
      calls.samplingModes.push(options?.samplingMode);
      calls.expectations.push({
        expectedInputs: options?.expectedInputs,
        expectedOutputs: options?.expectedOutputs,
      });
      const monitor = Object.assign(new EventTarget(), {
        ondownloadprogress: null,
      });
      if (options?.monitor) calls.monitors++;
      options?.monitor?.(monitor);
      if (open === 0)
        await model.load((loaded) =>
          monitor.dispatchEvent(
            Object.assign(new Event('downloadprogress'), { loaded }),
          ),
        );
      open++;
      return {
        contextWindow,
        contextUsage: 42,
        measureContextUsage: async (input: string) =>
          Math.ceil(input.length / 4),
        promptStreaming(input, promptOptions) {
          calls.prompts.push(input);
          calls.constraints.push(promptOptions?.responseConstraint);
          promptOptions?.signal?.addEventListener('abort', () => model.stop());
          const reply = model.reply();
          return new ReadableStream<string>({
            async pull(controller) {
              const { done, value } = await reply.next();
              if (done) controller.close();
              else controller.enqueue(value);
            },
          });
        },
        destroy: () => {
          calls.destroyed++;
          model.stop();
          if (--open === 0) model.free();
        },
      } as LanguageModel;
    },
  };
  return { api, calls };
}

const contractModel = new FakeModel();
describeEngineContract(contractModel, () => {
  const { api } = fakeLanguageModel(contractModel);
  contractModel.downloaded = false;
  return new PromptApiEngine({ languageModel: api });
});

describe('PromptApiEngine', () => {
  it('passes the sampling level to the session and reports the tokens it holds', async () => {
    const { api, calls } = fakeLanguageModel();
    const engine = new PromptApiEngine({
      languageModel: api,
      sampling: 'predictable',
    });
    const parts = [];
    for await (const part of engine.generate({
      messages: [{ role: 'user', content: 'Hi' }],
    }))
      parts.push(part);

    expect(calls.samplingModes).toEqual(['predictable']);
    expect(parts.at(-1)).toEqual({
      type: 'finish',
      reason: 'stop',
      usage: { totalTokens: 42 },
    });
    expect(engine.kind).toBe('prompt-api');
  });

  it('is unavailable when the browser has no Prompt API', async () => {
    expect(await new PromptApiEngine().availability()).toBe('unavailable');
  });

  it('knows the context size once loaded', async () => {
    const { api } = fakeLanguageModel();
    const engine = new PromptApiEngine({ languageModel: api });
    expect(engine.contextWindowSize).toBeUndefined();

    await engine.load();

    expect(engine.contextWindowSize).toBe(9216);
  });

  it('rejects a prompt larger than the context before a session gets it', async () => {
    const { api, calls } = fakeLanguageModel(new FakeModel(), 100);
    const engine = new PromptApiEngine({ languageModel: api });
    await engine.load();

    const messages: ChatMessage[] = [
      { role: 'system', content: 'x'.repeat(800) },
      { role: 'user', content: 'Hi' },
    ];

    await expect(collect(engine.generate({ messages }))).rejects.toThrow(
      /needs about 201 tokens, but the browser's model has room for 100 more/,
    );
    expect(calls.initialPrompts).toEqual([undefined]); // only the session of load()
  });

  it('counts only the new message against a kept session', async () => {
    const { api, calls } = fakeLanguageModel(new FakeModel(), 100);
    const engine = new PromptApiEngine({ languageModel: api });
    await engine.load();
    const first: ChatMessage[] = [{ role: 'user', content: 'Hi' }];
    await collect(engine.generate({ messages: first }));

    // Each kept session holds 42 tokens: 58 are left for the next message.
    const next = (
      before: readonly ChatMessage[],
      content: string,
    ): ChatMessage[] => [
      ...before,
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content },
    ];
    const second = next(first, 'y'.repeat(232)); // 58 tokens
    await collect(engine.generate({ messages: second }));
    await expect(
      collect(engine.generate({ messages: next(second, 'z'.repeat(236)) })),
    ).rejects.toThrow(/needs about 59 tokens/);
    expect(calls.prompts).toEqual(['Hi', 'y'.repeat(232)]);
  });

  it('knows the context size from its first session on', async () => {
    const { api } = fakeLanguageModel();
    const engine = new PromptApiEngine({ languageModel: api });
    expect(engine.contextWindowSize).toBeUndefined();

    await collect(
      engine.generate({ messages: [{ role: 'user', content: 'Hi' }] }),
    );

    expect(engine.contextWindowSize).toBe(9216);
  });

  it('sends the history as initial prompts and streams the reply', async () => {
    const { api, calls } = fakeLanguageModel();
    const messages: ChatMessage[] = [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hi' },
    ];

    const text = await collect(
      new PromptApiEngine({ languageModel: api }).generate({ messages }),
    );

    expect(text).toBe('Hello');
    expect(calls.initialPrompts).toEqual([
      [{ role: 'system', content: 'Be brief.' }],
    ]);
    expect(calls.prompts).toEqual(['Hi']);
    expect(calls.destroyed).toBe(0); // kept for the next turn
  });

  it('reuses the session when the next turn continues the same conversation', async () => {
    const { api, calls } = fakeLanguageModel();
    const engine = new PromptApiEngine({ languageModel: api });
    const first: ChatMessage[] = [{ role: 'user', content: 'Hi' }];
    await collect(engine.generate({ messages: first }));

    const next: ChatMessage[] = [
      ...first,
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'How are you?' },
    ];
    await collect(engine.generate({ messages: next }));

    expect(calls.initialPrompts).toHaveLength(1); // one session for both turns
    expect(calls.prompts).toEqual(['Hi', 'How are you?']);
  });

  it('starts a new session when the conversation changed', async () => {
    const { api, calls } = fakeLanguageModel();
    const engine = new PromptApiEngine({ languageModel: api });
    await collect(
      engine.generate({ messages: [{ role: 'user', content: 'Hi' }] }),
    );
    await collect(
      engine.generate({ messages: [{ role: 'user', content: 'Other' }] }),
    );

    expect(calls.initialPrompts).toHaveLength(2);
    expect(calls.destroyed).toBe(1);
  });

  it('drops a session whose answer was interrupted', async () => {
    const { api, calls } = fakeLanguageModel();
    const engine = new PromptApiEngine({ languageModel: api });
    for await (const chunk of engine.generate({
      messages: [{ role: 'user', content: 'Hi' }],
    })) {
      if (chunk.type === 'text' && chunk.text === 'Hel') break;
    }
    expect(calls.destroyed).toBe(1);
  });

  it('passes a JSON Schema constraint through', async () => {
    const { api, calls } = fakeLanguageModel();
    const constraint = { type: 'object' };
    await collect(
      new PromptApiEngine({ languageModel: api }).generate({
        messages: [{ role: 'user', content: 'x' }],
        constraint,
      }),
    );
    expect(calls.constraints).toEqual([constraint]);
  });

  it('downloads nothing when the model is already installed', async () => {
    const { api, calls } = fakeLanguageModel();
    await new PromptApiEngine({ languageModel: api }).load();
    expect(calls.monitors).toBe(0);
  });

  it('destroys the kept session on unload', async () => {
    const { api, calls } = fakeLanguageModel();
    const engine = new PromptApiEngine({ languageModel: api });
    await collect(
      engine.generate({ messages: [{ role: 'user', content: 'Hi' }] }),
    );

    await engine.unload();
    expect(calls.destroyed).toBe(1);
  });

  it('declares the conversation languages to Chrome', async () => {
    const { api, calls } = fakeLanguageModel();
    const engine = new PromptApiEngine({
      languageModel: api,
      languages: ['en', 'de'],
    });
    await engine.availability();
    await collect(
      engine.generate({ messages: [{ role: 'user', content: 'Hallo' }] }),
    );

    const declared = {
      expectedInputs: [{ type: 'text', languages: ['en', 'de'] }],
      expectedOutputs: [{ type: 'text', languages: ['en', 'de'] }],
    };
    expect(calls.expectations).toEqual([declared, declared]);
  });
});
