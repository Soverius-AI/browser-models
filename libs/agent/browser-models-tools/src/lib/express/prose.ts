import { EventType, type BaseEvent } from '@ag-ui/client';

/**
 * The text of a reply outside its `<a2ui>` blocks, as the assistant message it becomes while
 * the reply streams.
 */
export class Prose {
  static readonly #OPEN = '<a2ui>';
  static readonly #CLOSE = '</a2ui>';

  readonly #spoken: boolean;
  #held = '';
  #inBlock = false;
  /** The id the model gave its message: the prose keeps it. */
  #modelMessageId: string | undefined;
  /** The assistant message for the prose, once there is some. */
  #messageId: string | undefined;

  /** @param spoken Whether the prose goes to the chat. A correction's prose does not. */
  constructor(spoken: boolean) {
    this.#spoken = spoken;
  }

  /** The Express in a whole reply: what its blocks hold. */
  static express(reply: string): string {
    return [...reply.matchAll(/<a2ui>([\s\S]*?)(?:<\/a2ui>|$)/g)]
      .map(([, block]) => block?.trim() ?? '')
      .join('\n')
      .trim();
  }

  /** The model started its message. */
  start(messageId: string | undefined): void {
    this.#modelMessageId = messageId;
  }

  /** The events for the next piece of the reply. A piece that may start a tag waits. */
  push(chunk: string): BaseEvent[] {
    this.#held += chunk;
    let prose = '';
    for (;;) {
      const tag = this.#inBlock ? Prose.#CLOSE : Prose.#OPEN;
      const at = this.#held.indexOf(tag);
      if (at === -1) break;
      if (!this.#inBlock) prose += this.#held.slice(0, at);
      this.#held = this.#held.slice(at + tag.length);
      this.#inBlock = !this.#inBlock;
    }
    // Inside a block only its end matters: keep what may be the start of the closing tag.
    const keep = this.#inBlock ? Prose.#CLOSE.length : this.#partialOpen();
    if (!this.#inBlock) prose += this.#held.slice(0, this.#held.length - keep);
    this.#held = this.#held.slice(Math.max(this.#held.length - keep, 0));
    return this.#say(prose);
  }

  /** The end of the reply: what was held back as a possible tag, and the end of the message. */
  end(): BaseEvent[] {
    const events = this.#say(this.#inBlock ? '' : this.#held);
    this.#held = '';
    if (this.#messageId !== undefined)
      events.push({
        type: EventType.TEXT_MESSAGE_END,
        messageId: this.#messageId,
      } as BaseEvent);
    this.#messageId = undefined;
    return events;
  }

  #say(delta: string): BaseEvent[] {
    // Line breaks around a block are not an answer.
    if (
      !this.#spoken ||
      !delta ||
      (this.#messageId === undefined && !delta.trim())
    )
      return [];
    const events: BaseEvent[] = [];
    if (this.#messageId === undefined) {
      this.#messageId = this.#modelMessageId ?? crypto.randomUUID();
      events.push({
        type: EventType.TEXT_MESSAGE_START,
        messageId: this.#messageId,
        role: 'assistant',
      } as BaseEvent);
    }
    events.push({
      type: EventType.TEXT_MESSAGE_CONTENT,
      messageId: this.#messageId,
      delta,
    } as BaseEvent);
    return events;
  }

  /** How many characters at the end of what is held could start the opening tag. */
  #partialOpen(): number {
    const tag = Prose.#OPEN;
    for (
      let length = Math.min(tag.length - 1, this.#held.length);
      length > 0;
      length--
    )
      if (tag.startsWith(this.#held.slice(-length))) return length;
    return 0;
  }
}
