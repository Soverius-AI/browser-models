import type { Engine } from '@soverius-ai/browser-models';
import { BrowserModelsAgent } from '@soverius-ai/browser-models-agui';
import {
  A2uiExpress,
  type A2uiExpressAction,
} from '@soverius-ai/browser-models-tools/a2ui-express';
import { TransformersJsEngine } from '@soverius-ai/browser-models/transformers';
import { WebLlmEngine } from '@soverius-ai/browser-models/web-llm';
import { ExpressBoard } from './express-board';

/**
 * The models of an example's agent. An example has two agents with different models, one for
 * tools and one for A2UI Express, so their model ids are plain strings.
 */
export type ExampleEngines = Readonly<Record<string, Engine>>;

/** A request the Express examples offer with one click. */
export interface ExpressSample {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** What the view is: a card to read, or a form that answers when it is submitted. */
  readonly kind: 'card' | 'form';
  readonly request: string;
}

export type ExpressModelId = keyof ReturnType<
  typeof ExpressExample.createModels
>;

/**
 * The A2UI Express side of the CopilotKit examples (`?ui=express`): the model writes its views
 * in a compact notation instead of the JSON of the `render_ui` tool, the A2UI SDK compiles it,
 * and CopilotKit draws the same components.
 */
export class ExpressExample {
  /**
   * Components the fine-tunes were not trained on. The trained prompt does not describe them:
   * a fine-tune reads their signatures only with a request that names one. Each has the
   * arguments the guide describes without saying what to write, in the words of the trained
   * prompt: a fine-tune that reads only "draws a line" for route writes a path or a call.
   */
  static readonly #UNTRAINED: Readonly<Record<string, Record<string, string>>> =
    {
      Image: {},
      Map: {
        route: 'Default false. true draws a line through the markers in order',
      },
    };

  /**
   * The components of CopilotKit's standard catalog a view may have: the 17 the fine-tunes were
   * trained on, which the trained prompt describes, and the untrained ones.
   */
  static readonly components: readonly string[] = [
    'Card',
    'Column',
    'Row',
    'Title',
    'Text',
    'Caption',
    'Badge',
    'Divider',
    'TextField',
    'TextArea',
    'Button',
    'CheckBox',
    'Slider',
    'Select',
    'Form',
    'RadioGroup',
    'DateTimeInput',
    ...Object.keys(ExpressExample.#UNTRAINED),
  ];

  /**
   * The four requests of the Gemma 4 A2UI Express demo, word for word: two from the acceptance
   * set of the fine-tunes, two curated forms.
   */
  static readonly samples: readonly ExpressSample[] = [
    {
      id: 'acceptance-aquarium-card',
      label: 'Aquarium card',
      description: 'Opening hours, location and admission',
      kind: 'card',
      request:
        'Create a polished informational card headed Blue Tide Aquarium. Include all these facts exactly: Open Wednesday–Sunday, 09:30–17:30. Harbor Gate 7. Adult admission €17.50. Use clear visual hierarchy. Do not add inputs, forms or buttons.',
    },
    {
      id: 'acceptance-podcast-card',
      label: 'Podcast card',
      description: 'Episode details, host and schedule',
      kind: 'card',
      request:
        'Create a polished informational card headed Signal & Sound — “The Quiet Hour”. Include all these facts exactly: Episode 42. Duration 38 minutes. Host: Anaïs Chen. New episodes every Friday. Use clear visual hierarchy. Do not add inputs, forms or buttons.',
    },
    {
      id: 'curated-tailoring-form',
      label: 'Fitting form',
      description: 'Name, email, service choice and notes',
      kind: 'form',
      request:
        'Create a form for Threadline Fitting. Show the heading Threadline Fitting. Show these facts: Consultation £18.00. Room B, second floor. Total £18.00. Use one form containing all the following inputs, once each: Client name (text); Contact email (email); Service (select with options Hemming, Jacket fitting); Fit notes (textarea). Client name starts at "". Contact email starts at "". Service starts at "Hemming". Fit notes starts at "". Include a submit button labelled Review appointment inside the form. When submitted, send the value of every input in the form submit event. This is a local demonstration.',
    },
    {
      id: 'curated-book-delivery',
      label: 'Book delivery form',
      description: 'Eight inputs, delivery choices and order notes',
      kind: 'form',
      request:
        'Create a form for Book Delivery. Show the heading Book Delivery. Show these facts: Atlas $31.75. Notebook $9.20. Shipping $4.05. Total $45.00. Use one form containing all the following inputs, once each: Full name (text); Contact email (email); Street (text); City (text); Postcode (text); Country (select with options Austria, Germany); Delivery (select with options Standard, Express); Order notes (textarea). Full name starts at "". Contact email starts at "". Street starts at "". City starts at "". Postcode starts at "". Country starts at "Austria". Delivery starts at "Standard". Order notes starts at "". Include a submit button labelled Review order inside the form. When submitted, send the value of every input in the form submit event. This is a local demonstration.',
    },
  ];

  static readonly modelLabels = {
    gemmaExpressE2b: 'Gemma 4 E2B · Express fine-tune (3.1 GB)',
    gemmaExpressE4b: 'Gemma 4 E4B · Express fine-tune (4.9 GB)',
    gemmaBaseE2b: 'Gemma 4 E2B · base model (WebLLM, 3.4 GB)',
  } as const;

  /** What the workbench next to the chat shows: one chat and one workbench per page. */
  static readonly board = new ExpressBoard();

  /** Whether the page was opened with `?ui=express`. */
  static get enabled(): boolean {
    return new URLSearchParams(location.search).get('ui') === 'express';
  }

  /** The address of this page with A2UI Express on or off. */
  static url(on: boolean): string {
    const url = new URL(location.href);
    if (on) url.searchParams.set('ui', 'express');
    else url.searchParams.delete('ui');
    // Each side has its own models: the page starts with the first of them.
    url.searchParams.delete('model');
    return url.href;
  }

  /**
   * The two fine-tunes, and the base model of the smaller one to compare with. There is no
   * scripted model: Express is about what a model writes.
   */
  static createModels() {
    return {
      gemmaExpressE2b: ExpressExample.#fineTune(
        'soverius-ai/gemma-4-E2B-it-A2UI-Express-ONNX',
        'a50ff5d2695da98bcd5ea44a40854602b97f22c7',
      ),
      gemmaExpressE4b: ExpressExample.#fineTune(
        'soverius-ai/gemma-4-E4B-it-A2UI-Express-ONNX',
        '2e208422c10c2bc31c2253d9b878023587387e81',
      ),
      gemmaBaseE2b: new WebLlmEngine('gemma-4-E2B-it-q4f16_1-MLC', {
        contextWindowSize: 32768,
      }),
    };
  }

  /**
   * The agent of the Express side. It has no tools, and nothing to compact: an Express run is
   * one turn the middleware writes.
   */
  static createAgent(): BrowserModelsAgent<ExampleEngines> {
    const agent = new BrowserModelsAgent<ExampleEngines>({
      agentId: 'default',
      models: ExpressExample.createModels(),
      defaultModel: ExpressExample.#modelFromUrl(),
      compaction: false,
    });
    return agent.use(
      new A2uiExpress({
        components: ExpressExample.components,
        prompt: (guide, { messages }) =>
          ExpressExample.#prompt(
            guide,
            agent.selectedModel,
            messages.filter(({ role }) => role === 'user').at(-1)?.content,
          ),
        guidance: ExpressExample.#guidance,
        onProgress: ExpressExample.board.report,
      }),
    );
  }

  /** `?model=<id>` preselects a model; without it, the smaller fine-tune. */
  static #modelFromUrl(): ExpressModelId {
    const id = new URLSearchParams(location.search).get('model');
    return id !== null && Object.hasOwn(ExpressExample.modelLabels, id)
      ? (id as ExpressModelId)
      : 'gemmaExpressE2b';
  }

  /**
   * Gemma 4, fine-tuned to write A2UI Express. The repositories hold the text model only, and a
   * fine-tune suits only the files it was tested with: each is pinned to a commit.
   */
  static #fineTune(repository: string, revision: string): TransformersJsEngine {
    return new TransformersJsEngine(repository, {
      revision,
      // The models were trained without reasoning, and answer in one go.
      templateVariables: { enable_thinking: false },
      // Room for views far larger than the samples: the largest, a form with eight inputs,
      // is some 1,750 characters of Express. The Gemma 4 A2UI Express demo stops at 3,072.
      maxOutputTokens: 8192,
      contextWindowSize: 32768,
      storage: 'opfs',
      // Off the main thread: the page stays responsive while the model loads and writes.
      worker: true,
    });
  }

  /**
   * A fine-tune gets the prompt it was trained on, to the letter: with more in it, it writes
   * the forms it was trained on worse. Only a request that names an untrained component adds
   * the signature of that component, as the guide has it, after the trained ones. Every other
   * model gets the guide the A2UI SDK writes for the components.
   *
   * @param request What the user asked for last.
   */
  static async #prompt(
    guide: string,
    modelId: string,
    request: unknown,
  ): Promise<string> {
    if (!modelId.startsWith('gemmaExpress')) return guide;
    const trained = (await import('./express-prompt')).default;
    const asked = typeof request === 'string' ? request : '';
    const signatures = Object.entries(ExpressExample.#UNTRAINED)
      .filter(([name]) => new RegExp(`\\b${name}s?\\b`, 'i').test(asked))
      .map(([name, described]) =>
        Object.entries(described).reduce(
          (signature, [argument, text]) =>
            signature.replace(
              new RegExp(`^  - ${argument}: .*$`, 'm'),
              () => `  - ${argument}: ${text}`,
            ),
          // A signature in the guide: its line, and the indented lines about its arguments.
          new RegExp(`^• ${name}\\(.*\\n(?: .*\\n)*`, 'm').exec(guide)?.[0] ??
            '',
        ),
      );
    const functions = '\n## Positional Function Signatures';
    return trained.replace(functions, () => signatures.join('') + functions);
  }

  /**
   * What the app wants when a form is submitted: the fine-tunes learned to answer a checkout
   * with a review. A bare "review" or "submit" counts only in a view that was built for an
   * order.
   */
  static #guidance(
    this: void,
    { name, origin }: A2uiExpressAction,
  ): string | undefined {
    const checkout =
      /order|checkout/i.test(name) ||
      (/^(review|submit|confirm)$/i.test(name) &&
        /checkout|\bcart\b|\border\b/i.test(origin));
    return checkout
      ? 'The shopper submitted the form to check the order before paying. Answer in the same surface: keep the title, the total, the form and its values, and add a Card titled Review your order with one Text per submitted field showing its actual value as text, plus the order total. The review is only a summary: add no Button or other action, because the shop defines no action after review.'
      : undefined;
  }
}
