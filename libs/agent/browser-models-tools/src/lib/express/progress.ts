import type { RunAgentInput } from '@ag-ui/client';

/** The custom event that reports what a run did: its `value` is an {@link A2uiExpressProgress}. */
export const A2UI_EXPRESS_EVENT = 'soverius.a2ui_express';

/** Where a run stands, for a page that shows the Express as the model writes it. */
export interface A2uiExpressProgress {
  readonly threadId: string;
  readonly runId: string;
  /**
   * `generating`: the model writes. `repairing`: the model corrects a line the compiler
   * rejected. `rendered`: the views are on the page. `answered`: the model answered in text,
   * without a view. `failed`: no attempt compiled. `stopped`: the run ended early, because it
   * was stopped or a model call failed; the last of `diagnostics` says which.
   */
  readonly stage:
    'generating' | 'repairing' | 'rendered' | 'answered' | 'failed' | 'stopped';
  /** Whether the run still goes on: true while it is `generating` or `repairing`. */
  readonly running: boolean;
  /** The whole-response attempt, from 1. */
  readonly attempt: number;
  /** The id of the view a new block creates, or the view an action is answered in. */
  readonly surfaceId: string;
  /** What the model wrote in this attempt so far, with the corrected lines. */
  readonly source: string;
  /** What the compiler said so far, oldest first. */
  readonly diagnostics: readonly string[];
  /** The user turn the model was sent. */
  readonly request: string;
}

/** What a run says of itself. */
type Standing = Pick<
  A2uiExpressProgress,
  'stage' | 'attempt' | 'surfaceId' | 'source' | 'request'
>;

/** Tells the page where a run stands. */
export class RunProgress {
  /** How often the listener hears of new text, at most. */
  static readonly #INTERVAL_MS = 80;

  readonly #input: RunAgentInput;
  readonly #listener: ((progress: A2uiExpressProgress) => void) | undefined;
  readonly #diagnostics: string[] = [];
  #standing: Standing = {
    stage: 'generating',
    attempt: 1,
    surfaceId: '',
    source: '',
    request: '',
  };
  #reported = 0;
  #silent = false;

  constructor(
    input: RunAgentInput,
    listener: ((progress: A2uiExpressProgress) => void) | undefined,
  ) {
    this.#input = input;
    this.#listener = listener;
  }

  get running(): boolean {
    return ['generating', 'repairing'].includes(this.#standing.stage);
  }

  /** Adds a remark of the compiler or the run; the next report carries it. */
  note(diagnostic: string): void {
    this.#diagnostics.push(diagnostic);
  }

  /** Tells the listener what changed: at once, or at most once per interval. */
  report(change: Partial<Standing>, now = false): A2uiExpressProgress {
    this.#standing = { ...this.#standing, ...change };
    const progress: A2uiExpressProgress = {
      threadId: this.#input.threadId,
      runId: this.#input.runId,
      ...this.#standing,
      running: this.running,
      diagnostics: [...this.#diagnostics],
    };
    if (
      !this.#silent &&
      this.#listener &&
      (now || performance.now() - this.#reported >= RunProgress.#INTERVAL_MS)
    ) {
      this.#reported = performance.now();
      this.#listener(progress);
    }
    return progress;
  }

  /**
   * The run is over for the page. One that had no answer yet is reported as stopped, so that
   * the page does not wait on; nothing is reported after that.
   */
  end(reason: string): void {
    if (this.running) {
      this.note(reason);
      this.report({ stage: 'stopped' }, true);
    }
    this.#silent = true;
  }
}
