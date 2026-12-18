import type { RunAgentInput } from '@ag-ui/client';
import type { A2uiExpressProgress } from './progress.ts';

/** A submitted action, as {@link A2uiExpressOptions.guidance} reads it. */
export interface A2uiExpressAction {
  /** The event name the model gave the action, such as `submit_order`. */
  readonly name: string;
  readonly surfaceId: string;
  /** The requests the view was built for. */
  readonly origin: string;
}

/** Options of `A2uiExpress`. */
export interface A2uiExpressOptions {
  /**
   * The components the model may use, and so the ones its prompt describes. Default: all of
   * the run's catalog. The guide grows with every component: CopilotKit's standard catalog
   * makes a prompt far too long for a model in the page, so name the ones the app needs.
   */
  readonly components?: readonly string[];
  /**
   * The system prompt of a run. It gets the A2UI SDK's Express guide for the run's components,
   * which is also the default. A fine-tune needs the exact prompt it was trained on.
   */
  readonly prompt?: (
    guide: string,
    input: RunAgentInput,
  ) => string | Promise<string>;
  /**
   * What the app wants for a submitted action, for example "show a summary, add no button".
   * The model reads it only while it answers that action.
   */
  readonly guidance?: (action: A2uiExpressAction) => string | undefined;
  /** Whole-response attempts before a run gives up. Default 3. */
  readonly maxAttempts?: number;
  /** Rejected lines the model may correct in one response, before it writes it again. Default 3. */
  readonly maxLineFixes?: number;
  /** Hears where each run stands, with the Express as the model writes it. */
  readonly onProgress?: (progress: A2uiExpressProgress) => void;
  /** The most threads whose views stay in memory. Default 100; the oldest goes first. */
  readonly maxThreads?: number;
}
