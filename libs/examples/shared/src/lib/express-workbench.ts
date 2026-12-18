import { ExpressExample, type ExpressSample } from './express';
import type { ExpressRunState } from './express-board';

/** The chat box of the page. */
export class ChatBox {
  /**
   * Types a message into the chat box and sends it, as the user would. False when the page
   * shows no chat box, for example before the model is downloaded.
   */
  static send(text: string): boolean {
    const input = [
      ...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>(
        'textarea, #input',
      ),
      // A view the model drew may hold a text area of its own, above the chat box.
    ].find(
      (candidate) =>
        candidate.offsetParent &&
        !candidate.closest('[data-generative-ui-root]'),
    );
    if (!input) return false;
    const type =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement
        : HTMLInputElement;
    // The frameworks watch the element's own value setter, so use that one.
    Object.getOwnPropertyDescriptor(type.prototype, 'value')?.set?.call(
      input,
      text,
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (input.form) input.form.requestSubmit();
    else
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    return true;
  }
}

/** An Express source in colour, for reading only: the SDK's compiler decides what is valid. */
class ExpressSource {
  /** The tags, strings, data paths, the root, calls and the names lines assign. */
  static readonly #TOKENS =
    /(<\/?a2ui>)|("(?:[^"\\\n]|\\.)*"?)|(\$\/[\w~./-]*)|\b(root)\b(?=\s*=)|\b(Event|surface)(?=\s*\()|\b([A-Z][A-Za-z0-9_]*)(?=\s*\()|\b(true|false|null|\d+(?:\.\d+)?)\b|(^[A-Za-z_]\w*)(?=\s*=)|\b([A-Za-z_]\w*)(?=\s*=(?!=))/gm;
  /** The colour of each group of the tokens, on the dark code panel. */
  static readonly #CLASSES = [
    'text-neutral-content/40',
    'text-emerald-300',
    'text-amber-300',
    'font-semibold text-orange-300',
    'text-fuchsia-300',
    'text-sky-300',
    'text-violet-300',
    'text-neutral-content',
    'text-neutral-content/60',
  ];

  /** The source as coloured spans. Its text goes in as text, never as markup. */
  static nodes(source: string): Node[] {
    const nodes: Node[] = [];
    let at = 0;
    for (const match of source.matchAll(ExpressSource.#TOKENS)) {
      if (match.index > at) nodes.push(new Text(source.slice(at, match.index)));
      const span = document.createElement('span');
      span.className =
        ExpressSource.#CLASSES[
          match.slice(1).findIndex((part) => part !== undefined)
        ] ?? '';
      span.textContent = match[0];
      nodes.push(span);
      at = match.index + match[0].length;
    }
    if (at < source.length) nodes.push(new Text(source.slice(at)));
    return nodes;
  }
}

/**
 * The workbench of the A2UI Express examples, next to the chat: the four samples, and the
 * Express of the latest run as the model writes it, with what the compiler said. One element
 * for the Angular, React and Vue examples; it shows the page's `ExpressExample.board`.
 *
 * It renders into itself, without a shadow root, so the page's Tailwind and daisyUI classes
 * style it.
 */
export class ExpressWorkbench extends HTMLElement {
  static readonly TAG = 'soverius-express-workbench';
  /** The chip of each stage: its words and its daisyUI colour. */
  static readonly #STAGES: Readonly<
    Record<ExpressRunState['stage'], readonly [label: string, badge: string]>
  > = {
    generating: ['Writing', 'badge-info'],
    repairing: ['Correcting a line', 'badge-warning'],
    rendered: ['Rendered', 'badge-success'],
    answered: ['Answered in text', 'badge-neutral'],
    failed: ['Did not compile', 'badge-error'],
    stopped: ['Stopped', 'badge-neutral'],
  };

  readonly #board = ExpressExample.board;
  #stop: (() => void) | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  #samples: HTMLButtonElement[] = [];
  #hint!: HTMLElement;
  #status!: HTMLElement;
  #toggle!: HTMLButtonElement;
  #body!: HTMLElement;
  #code!: HTMLElement;
  #scroller!: HTMLElement;
  #diagnostics!: HTMLElement;
  #footer!: HTMLElement;
  /** The source on screen: a report without new text draws nothing again. */
  #shown: string | undefined;

  /** Registers the element. Call it once, before the page renders the tag. */
  static define(): void {
    if (!customElements.get(ExpressWorkbench.TAG))
      customElements.define(ExpressWorkbench.TAG, ExpressWorkbench);
  }

  /** An element with classes, children and attributes. */
  static #el<Tag extends keyof HTMLElementTagNameMap>(
    this: void,
    tag: Tag,
    className: string,
    children: readonly (Node | string)[] = [],
    attributes: Readonly<Record<string, string>> = {},
  ): HTMLElementTagNameMap[Tag] {
    const node = document.createElement(tag);
    node.className = className;
    for (const [name, value] of Object.entries(attributes))
      node.setAttribute(name, value);
    node.append(...children);
    return node;
  }

  connectedCallback(): void {
    this.classList.add('block');
    this.replaceChildren(this.#build());
    this.#stop = this.#board.subscribe(() => this.#update());
    this.#update();
  }

  disconnectedCallback(): void {
    this.#stop?.();
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  #build(): HTMLElement {
    const el = ExpressWorkbench.#el;
    this.#samples = ExpressExample.samples.map((sample) =>
      this.#sample(sample),
    );
    this.#hint = el('p', 'hidden text-xs text-warning', [], {
      role: 'status',
    });
    this.#status = el('div', 'flex flex-wrap items-center gap-1.5');
    this.#code = el('code', 'font-mono');
    this.#scroller = el(
      'pre',
      'max-h-56 min-h-24 flex-1 overflow-auto px-4 py-3 text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] sm:max-h-none sm:min-h-32',
      [this.#code],
      { 'data-testid': 'express-source', tabindex: '0' },
    );
    this.#diagnostics = el(
      'ul',
      'hidden max-h-32 flex-col gap-1 overflow-auto border-t border-white/10 px-4 py-2 text-xs text-amber-200',
      [],
      { 'aria-label': 'Compiler messages' },
    );
    this.#footer = el(
      'div',
      'flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/10 px-4 py-2 text-[11px] text-neutral-content/60',
    );
    // Next to the chat the source is always open. Above it, on a narrow page, it opens on
    // request: the chat needs the room.
    this.#body = el(
      'div',
      'hidden min-h-0 flex-1 flex-col border-t border-white/10 sm:flex',
      [this.#scroller, this.#diagnostics, this.#footer],
      { id: 'express-source-panel' },
    );
    this.#toggle = el(
      'button',
      'rounded px-2 py-0.5 text-[11px] font-medium text-neutral-content/80 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white/60 sm:hidden',
      ['Show'],
      {
        type: 'button',
        'aria-expanded': 'false',
        'aria-controls': 'express-source-panel',
      },
    );
    this.#toggle.addEventListener('click', () => {
      const open = this.#body.classList.toggle('hidden') === false;
      this.#body.classList.toggle('flex', open);
      this.#toggle.setAttribute('aria-expanded', String(open));
      this.#toggle.textContent = open ? 'Hide' : 'Show';
      if (open) this.#scroller.scrollTop = this.#scroller.scrollHeight;
    });

    return el(
      'section',
      'flex min-h-0 flex-col gap-3 p-3 sm:h-full sm:overflow-y-auto lg:gap-4 lg:p-4',
      [
        el('header', 'flex flex-col gap-1', [
          el('div', 'flex items-center gap-2', [
            el('h2', 'text-sm font-semibold tracking-wide', ['A2UI Express']),
            el('span', 'badge badge-soft badge-secondary badge-sm', [
              'on device',
            ]),
          ]),
          el(
            'p',
            'hidden max-w-prose text-xs leading-relaxed text-base-content/70 lg:block',
            [
              'The model writes a few lines of Express. The A2UI SDK compiles them, and CopilotKit draws the view in the chat while it is still being written.',
            ],
          ),
        ]),
        el('div', 'flex flex-col gap-2', [
          el(
            'h3',
            'hidden text-[11px] font-semibold tracking-widest text-base-content/50 uppercase lg:block',
            ['Samples'],
          ),
          el(
            'div',
            'flex gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 sm:overflow-visible sm:pb-0',
            this.#samples,
          ),
          this.#hint,
        ]),
        el(
          'div',
          'flex flex-col overflow-hidden rounded-box bg-neutral text-neutral-content shadow-lg sm:min-h-56 sm:flex-1',
          [
            el(
              'div',
              'flex flex-wrap items-center justify-between gap-2 px-4 py-2',
              [
                el(
                  'h3',
                  'text-[11px] font-semibold tracking-widest text-neutral-content/60 uppercase',
                  ['Express source'],
                ),
                el('div', 'flex items-center gap-2', [
                  this.#status,
                  this.#toggle,
                ]),
              ],
            ),
            this.#body,
          ],
        ),
      ],
      { 'aria-label': 'A2UI Express workbench' },
    );
  }

  /** A sample as a card to click: its request goes to the chat, word for word. */
  #sample(sample: ExpressSample): HTMLButtonElement {
    const el = ExpressWorkbench.#el;
    const button = el(
      'button',
      'flex shrink-0 flex-col items-start gap-1 rounded-box border border-base-300 bg-base-100 px-3 py-2 text-left transition hover:-translate-y-0.5 hover:border-primary hover:shadow-md focus-visible:outline-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-primary/5 lg:p-3',
      [
        el('span', 'flex w-full items-center justify-between gap-2', [
          el(
            'span',
            'text-sm font-semibold whitespace-nowrap sm:whitespace-normal',
            [sample.label],
          ),
          el(
            'span',
            `badge badge-soft badge-xs ${sample.kind === 'form' ? 'badge-accent' : 'badge-primary'}`,
            [sample.kind === 'form' ? 'Form' : 'Card'],
          ),
        ]),
        el('span', 'hidden text-xs text-base-content/60 lg:block', [
          sample.description,
        ]),
      ],
      {
        type: 'button',
        title: sample.request,
        'data-sample': sample.id,
        'aria-pressed': 'false',
      },
    );
    button.addEventListener('click', () => {
      const sent = ChatBox.send(sample.request);
      this.#say(
        sent
          ? ''
          : 'The chat opens once the model is ready: download it above first.',
      );
      if (sent)
        for (const other of this.#samples)
          other.setAttribute('aria-pressed', String(other === button));
    });
    return button;
  }

  /** Shows a remark under the samples, or takes it away. */
  #say(remark: string): void {
    this.#hint.textContent = remark;
    this.#hint.classList.toggle('hidden', !remark);
  }

  #update(): void {
    const { run, busy } = this.#board;
    for (const sample of this.#samples) sample.disabled = busy;
    // The seconds count on between two reports.
    if (busy && this.#timer === undefined)
      this.#timer = setInterval(() => this.#drawTimes(), 200);
    if (!busy && this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }

    this.#drawTimes();
    const source = run?.source ?? '';
    if (source !== this.#shown) {
      this.#shown = source;
      // Stay at the end while the user reads the end, like a terminal.
      const { scrollTop, scrollHeight, clientHeight } = this.#scroller;
      const atEnd = scrollHeight - scrollTop - clientHeight < 40;
      if (source) this.#code.replaceChildren(...ExpressSource.nodes(source));
      else
        this.#code.replaceChildren(
          ExpressWorkbench.#el('span', 'text-neutral-content/40', [
            run
              ? '…'
              : '# Pick a sample, or ask the chat for a card or a form.\n# The Express the model writes shows here, line by line.',
          ]),
        );
      if (atEnd) this.#scroller.scrollTop = this.#scroller.scrollHeight;
    }

    const diagnostics = run?.diagnostics ?? [];
    this.#diagnostics.replaceChildren(
      ...diagnostics.map((text) => ExpressWorkbench.#el('li', '', [text])),
    );
    this.#diagnostics.classList.toggle('hidden', diagnostics.length === 0);
    this.#diagnostics.classList.toggle('flex', diagnostics.length > 0);
  }

  /** The chip and the footer: what changes with the clock. */
  #drawTimes(): void {
    const el = ExpressWorkbench.#el;
    const { run, busy } = this.#board;
    const now = performance.now();
    const seconds = (since: number, until = now) =>
      `${((until - since) / 1000).toFixed(1)} s`;
    const reference = el(
      'a',
      'ml-auto underline-offset-2 hover:underline',
      ['Express syntax ↗'],
      {
        href: 'https://a2ui.org/specification/proposals/express/a2ui_express/',
        target: '_blank',
        rel: 'noopener noreferrer',
      },
    );
    const spinner = () => el('span', 'loading loading-dots loading-xs');

    if (!run) {
      this.#status.replaceChildren(
        el('span', 'badge badge-ghost badge-sm', ['Idle'], {
          'data-testid': 'express-stage',
        }),
      );
      this.#footer.replaceChildren(reference);
      return;
    }

    const [stage, badge] = ExpressWorkbench.#STAGES[run.stage];
    // Before its first character the model loads if it has to, and reads the prompt.
    const waiting = run.stage === 'generating' && !run.source;
    const label = waiting ? 'Reading the request' : stage;
    this.#status.replaceChildren(
      el(
        'span',
        `badge badge-sm ${badge}`,
        [...(busy ? [spinner()] : []), label],
        { 'data-testid': 'express-stage', 'data-stage': run.stage },
      ),
      ...(run.attempt > 1
        ? [
            el('span', 'badge badge-outline badge-sm', [
              `Attempt ${run.attempt}`,
            ]),
          ]
        : []),
    );
    this.#footer.replaceChildren(
      el('span', '', [run.surfaceId]),
      el('span', '', [`${run.source.length} characters`]),
      el('span', 'tabular-nums', [seconds(run.startedAt, run.endedAt)]),
      reference,
    );
  }
}
