import {
  AgentEvents,
  type BrowserModelsAgent,
  type ContextUse,
} from '@soverius-ai/browser-models-agui';

/**
 * How much of the model's context the chat takes, for a badge in the header: the agent's
 * `soverius.context` event after every model call. Create it right after the agent, before a
 * client like CopilotKit copies the agent: a copy keeps the listeners the agent has by then.
 * `subscribe` and `getState` fit `useSyncExternalStore`, signals and refs, like `ModelStore`.
 */
export class ContextMeter {
  readonly #listeners = new Set<() => void>();
  #use: ContextUse | undefined;

  constructor(agent: Pick<BrowserModelsAgent, 'subscribe'>) {
    agent.subscribe({
      onEvent: ({ event }) => {
        const use = AgentEvents.context(event);
        if (!use) return;
        this.#use = use;
        for (const listener of this.#listeners) listener();
      },
    });
  }

  /** The use after the last model call; undefined before the first. */
  readonly getState = (): ContextUse | undefined => this.#use;

  /** Calls `listener` after every model call. Returns a function that stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** "Context 1,234 / 9,216 tokens · 13%", or without the size when the engine does not know it. */
  static text(use: ContextUse | undefined): string {
    if (!use) return 'Context: no answer yet';
    const tokens = use.tokens.toLocaleString('en');
    const size = use.contextWindowSize;
    return size
      ? `Context ${tokens} / ${size.toLocaleString('en')} tokens · ${Math.round((use.tokens / size) * 100)}%`
      : `Context ${tokens} tokens`;
  }

  /** The daisyUI badge colour: green, then yellow from 60 %, red from 85 %. */
  static badge(use: ContextUse | undefined): string {
    const share = use?.contextWindowSize
      ? use.tokens / use.contextWindowSize
      : 0;
    if (share >= 0.85) return 'badge-error';
    if (share >= 0.6) return 'badge-warning';
    return use ? 'badge-success' : 'badge-neutral';
  }
}
