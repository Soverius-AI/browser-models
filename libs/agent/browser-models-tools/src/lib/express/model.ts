import {
  EventType,
  type BaseEvent,
  type Message,
  type RunAgentInput,
} from '@ag-ui/client';
import { AsyncQueue } from '@soverius-ai/browser-models';
import type { Observable } from 'rxjs';
import { asObject, asString } from '../json.ts';
import { Prose } from './prose.ts';
import type { Turn } from './turns.ts';

/** What a model call reported as failed: its event ends the run. */
export class RunFailed extends Error {
  readonly event: BaseEvent;

  constructor(event: BaseEvent) {
    super('The run failed.');
    this.event = event;
  }
}

/** The model of one run, as the agent under the middleware runs it. */
export class ExpressModel {
  readonly #input: RunAgentInput;
  readonly #infer: (input: RunAgentInput) => Observable<BaseEvent>;
  #calls = 0;
  #stopped = false;
  /** Ends the call the run waits for. */
  #stopCall: (() => void) | undefined;

  constructor(
    input: RunAgentInput,
    infer: (input: RunAgentInput) => Observable<BaseEvent>,
  ) {
    this.#input = input;
    this.#infer = infer;
  }

  get stopped(): boolean {
    return this.#stopped;
  }

  /** The client left: the call that runs ends, and no other starts. */
  stop(): void {
    this.#stopped = true;
    this.#stopCall?.();
  }

  /**
   * One call: the system prompt and the turns, nothing else. Returns everything the model
   * wrote. Its text does not go to the client, only the prose around the Express when `prose`
   * is set, and the events `onChunk` returns for each piece.
   */
  async *write(
    system: string,
    turns: readonly Turn[],
    {
      prose,
      onChunk,
    }: {
      prose: boolean;
      onChunk?: (chunk: string, text: string) => BaseEvent[];
    },
  ): AsyncGenerator<BaseEvent, string> {
    if (this.#stopped) throw new Error('The run was stopped.');
    const call = this.#calls++;
    const id = (part: string | number) =>
      `${this.#input.runId}:express:${call}:${part}`;
    const messages: Message[] = [
      { id: id('system'), role: 'system', content: system },
      ...turns.map((turn, index): Message => ({ id: id(index), ...turn })),
    ];
    const queue = new AsyncQueue<BaseEvent>();
    const subscription = this.#infer({
      ...this.#input,
      messages,
      // The client's tools and context are not Express: the turn holds what the model needs.
      tools: [],
      context: [],
    }).subscribe({
      next: (event) => queue.push(event),
      error: (error: unknown) => queue.fail(error),
      complete: () => queue.close(),
    });
    this.#stopCall = () => {
      subscription.unsubscribe();
      queue.close();
    };

    const outside = new Prose(prose);
    let text = '';
    try {
      for await (const event of queue) {
        switch (event.type) {
          // The client's run started before this call and ends after it, and the messages of
          // a snapshot are this call's turns, not the client's conversation.
          case EventType.RUN_STARTED:
          case EventType.RUN_FINISHED:
          case EventType.MESSAGES_SNAPSHOT:
            break;
          case EventType.RUN_ERROR:
            throw new RunFailed(event);
          case EventType.TEXT_MESSAGE_START:
            outside.start(asString(asObject(event)?.['messageId']));
            break;
          case EventType.TEXT_MESSAGE_CONTENT: {
            const delta = asString(asObject(event)?.['delta']) ?? '';
            text += delta;
            yield* outside.push(delta);
            if (onChunk) yield* onChunk(delta, text);
            break;
          }
          case EventType.TEXT_MESSAGE_END:
            yield* outside.end();
            break;
          default:
            yield event;
        }
      }
    } finally {
      this.#stopCall = undefined;
      subscription.unsubscribe();
    }
    if (this.#stopped) throw new Error('The run was stopped.');
    return text;
  }
}
