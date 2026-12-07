import {
  EngineKind,
  Engines,
  LiteRtLmEngine,
  PromptApiEngine,
  TransformersJsEngine,
  WebLlmEngine,
  type BrowserEngine,
} from './engines.ts';
import type { ModelSettings } from './lib/engine.ts';

describe('Engines', () => {
  it('creates every engine by its kind, with its own options', () => {
    const nano = Engines.create(EngineKind.PromptApi, { sampling: 'balanced' });
    const gemma = Engines.create(EngineKind.WebLlm, 'gemma-MLC', {
      contextWindowSize: 16384,
    });
    const qwen = Engines.create(EngineKind.TransformersJs, 'onnx/qwen', {
      maxOutputTokens: 512,
    });

    expect(nano).toBeInstanceOf(PromptApiEngine);
    expect(gemma).toBeInstanceOf(WebLlmEngine);
    expect(gemma.contextWindowSize).toBe(16384);
    expect(qwen).toBeInstanceOf(TransformersJsEngine);
    expect(qwen.id).toBe('transformers:onnx/qwen');
    expect(
      Engines.create(EngineKind.LiteRtLm, 'hf://org/gemma', {
        contextWindowSize: 8192,
      }),
    ).toBeInstanceOf(LiteRtLmEngine);
  });

  it('takes one settings object for all engines, with options of its own spread over it', () => {
    const settings: ModelSettings = {
      contextWindowSize: 16384,
      maxOutputTokens: 1024,
      sampling: 'balanced',
    };

    const nano = new PromptApiEngine(settings);
    const gemma = new WebLlmEngine('gemma-MLC', settings);
    const qwen = new TransformersJsEngine('onnx/qwen', {
      ...settings,
      contextWindowSize: 8192,
      device: 'wasm',
    });

    // The browser sets the Prompt API's context size: it is known from the first answer on.
    expect(nano.contextWindowSize).toBeUndefined();
    expect(gemma.contextWindowSize).toBe(16384);
    expect(qwen.contextWindowSize).toBe(8192);
  });

  it('narrows an engine by its kind', () => {
    const describe = (engine: BrowserEngine): string => {
      switch (engine.kind) {
        case EngineKind.PromptApi:
          return 'built into the browser';
        case EngineKind.WebLlm:
        case EngineKind.TransformersJs:
        case EngineKind.LiteRtLm:
          return engine.id;
      }
    };

    expect(describe(new PromptApiEngine())).toBe('built into the browser');
    expect(describe(new WebLlmEngine('gemma-MLC'))).toBe('web-llm:gemma-MLC');
  });
});
