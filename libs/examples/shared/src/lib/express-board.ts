import type { A2uiExpressProgress } from '@soverius-ai/browser-models-tools/a2ui-express';

/** Where the latest Express run stands, and how long it has taken. */
export interface ExpressRunState extends A2uiExpressProgress {
  /** When the run's first report came, as `performance.now()` gives it. */
  readonly startedAt: number;
  /** When the run ended, or undefined while it goes on. */
  readonly endedAt: number | undefined;
}

/**
 * What the workbench next to the chat shows: the latest Express run. `report` is the
 * `onProgress` of the `A2uiExpress` middleware.
 */
export class ExpressBoard {
  readonly #listeners = new Set<() => void>();
  #run: ExpressRunState | undefined;

  /** The latest run, or undefined before the first one. */
  get run(): ExpressRunState | undefined {
    return this.#run;
  }

  /** Whether the model is writing or correcting right now. */
  get busy(): boolean {
    return this.#run?.running ?? false;
  }

  readonly report = (progress: A2uiExpressProgress): void => {
    const now = performance.now();
    this.#run = {
      ...progress,
      startedAt:
        this.#run?.runId === progress.runId ? this.#run.startedAt : now,
      endedAt: progress.running ? undefined : now,
    };
    this.#changed();
  };

  /** Calls `listener` after every change. Returns the function that stops it. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
