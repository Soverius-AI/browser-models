import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import Layout from '@theme/Layout';
import { useEffect, useRef, useState } from 'react';
import SourceCode from '../components/SourceCode';
import { SOURCE_FILES } from '../source-files';

const platforms = {
  angular: {
    name: 'Angular',
    logo: 'angular',
    docs: '/docs/frameworks/angular',
  },
  react: { name: 'React', logo: 'react', docs: '/docs/frameworks/react' },
  vue: { name: 'Vue', logo: 'vuedotjs', docs: '/docs/frameworks/vue' },
  a2ui: {
    name: 'A2UI',
    logo: 'copilotkit',
    docs: '/docs/tools/generative-ui',
  },
  vanilla: {
    name: 'Vanilla',
    logo: 'typescript',
    docs: '/docs/agent/without-copilotkit',
  },
  agent: { name: 'Agent, no tools', logo: 'ag-ui', docs: '/docs/agent' },
  engine: {
    name: 'Engine only',
    logo: 'webgpu',
    docs: '/docs/engines/streaming',
  },
  assistant: {
    name: 'Docs assistant',
    logo: 'copilotkit',
    docs: '/docs/examples/docs-assistant',
  },
} as const;

type Platform = keyof typeof platforms;

/** A prompt to run: its text, or a long text with a short label for its button. */
type Prompt = string | { readonly label: string; readonly prompt: string };

interface Example {
  readonly title: string;
  readonly text: string;
  /** The prompts to run, per platform. A platform without prompts does not have the example. */
  readonly prompts: Partial<Record<Platform, readonly Prompt[]>>;
  /** Extra query for the example page, for example to switch on an MCP server. */
  readonly query?: string;
}

/** The same prompts on several platforms. */
function on(
  ids: readonly Platform[],
  ...prompts: readonly Prompt[]
): Partial<Record<Platform, readonly Prompt[]>> {
  return Object.fromEntries(ids.map((id) => [id, prompts]));
}

const all = ['angular', 'react', 'vue', 'vanilla'] as const;
/** The two examples without tool calling. */
const plain = ['agent', 'engine'] as const;
const copilotKit = ['angular', 'react', 'vue'] as const;

const examples: readonly Example[] = [
  {
    title: 'Ask the docs',
    text: 'The model searches these docs with a tool of the agent, answers, and shows the page with a tool of the page.',
    prompts: on(
      ['assistant'],
      'how do I check the Prompt API',
      'search the docs for compaction',
    ),
  },
  {
    title: 'Chat',
    text: 'Text streams from the model on your device.',
    prompts: on([...all, ...plain, 'a2ui'], 'Hello'),
  },
  {
    title: 'Thinking',
    text: 'The model thinks in <think> tags first. Engine only: OutputParser splits it off; the agent sends it as REASONING events.',
    prompts: on(plain, 'think about it'),
  },
  {
    title: 'Generative UI',
    text: 'The model calls a tool and the chat renders a component from its arguments.',
    prompts: {
      ...on(copilotKit, 'What is the weather in Vienna?'),
      angular: ['What is the weather in Vienna?', 'Show incident INC-4711'],
    },
  },
  {
    title: 'Open Generative UI',
    text: 'The model writes HTML, CSS and JavaScript. CopilotKit runs it in a sandboxed iframe (JetBrains websandbox).',
    prompts: on(copilotKit, 'Build a tip calculator'),
  },
  {
    title: 'A2UI components',
    text: 'The model composes CopilotKit components with render_ui: a MapLibre map, a chart, a form.',
    prompts: on(
      ['a2ui'],
      'Show me a map of Vienna with Stephansdom, Schönbrunn Palace and the Prater',
      'Draw a bar chart of quarterly sales: Q1 120, Q2 150, Q3 135, Q4 190',
      'Build a sign-up card with a name field, a country select and a submit button',
    ),
  },
  {
    title: 'A2UI Express',
    text: 'The same components, written in a few lines of A2UI Express by Gemma 4 fine-tuned for it. Download the model in the example first (WebGPU, 3.1 GB); there is no scripted model here. The four requests are those of the Gemma 4 A2UI Express demo.',
    prompts: on(
      copilotKit,
      {
        label: 'Aquarium card',
        prompt:
          'Create a polished informational card headed Blue Tide Aquarium. Include all these facts exactly: Open Wednesday–Sunday, 09:30–17:30. Harbor Gate 7. Adult admission €17.50. Use clear visual hierarchy. Do not add inputs, forms or buttons.',
      },
      {
        label: 'Podcast card',
        prompt:
          'Create a polished informational card headed Signal & Sound — “The Quiet Hour”. Include all these facts exactly: Episode 42. Duration 38 minutes. Host: Anaïs Chen. New episodes every Friday. Use clear visual hierarchy. Do not add inputs, forms or buttons.',
      },
      {
        label: 'Fitting form',
        prompt:
          'Create a form for Threadline Fitting. Show the heading Threadline Fitting. Show these facts: Consultation £18.00. Room B, second floor. Total £18.00. Use one form containing all the following inputs, once each: Client name (text); Contact email (email); Service (select with options Hemming, Jacket fitting); Fit notes (textarea). Client name starts at "". Contact email starts at "". Service starts at "Hemming". Fit notes starts at "". Include a submit button labelled Review appointment inside the form. When submitted, send the value of every input in the form submit event. This is a local demonstration.',
      },
      {
        label: 'Book delivery form',
        prompt:
          'Create a form for Book Delivery. Show the heading Book Delivery. Show these facts: Atlas $31.75. Notebook $9.20. Shipping $4.05. Total $45.00. Use one form containing all the following inputs, once each: Full name (text); Contact email (email); Street (text); City (text); Postcode (text); Country (select with options Austria, Germany); Delivery (select with options Standard, Express); Order notes (textarea). Full name starts at "". Contact email starts at "". Street starts at "". City starts at "". Postcode starts at "". Country starts at "Austria". Delivery starts at "Standard". Order notes starts at "". Include a submit button labelled Review order inside the form. When submitted, send the value of every input in the form submit event. This is a local demonstration.',
      },
    ),
    query: 'ui=express',
  },
  {
    title: 'Streaming tool call',
    text: 'The card fills in while the model is still writing the arguments.',
    prompts: on(copilotKit, 'Plan a trip to Vienna'),
  },
  {
    title: 'WebMCP',
    text: 'The page registers a tool with document.modelContext. The agent finds it through WebMcpTools.',
    prompts: on(all, 'What is the page title?'),
  },
  {
    title: 'MCP server',
    text: 'Tools of the remote Context7 server, through McpTools. This sends requests to mcp.context7.com.',
    prompts: on(
      all,
      'Find the library id for react with Context7, then look up its docs: how does useState work?',
    ),
    query: 'mcp=context7',
  },
  {
    title: 'Local tool',
    text: 'A tool that runs inside the agent.',
    prompts: on(all, 'What time is it?'),
  },
  {
    title: 'Frontend tool',
    text: 'A tool the app registers. The agent calls it and the app runs it.',
    prompts: {
      angular: ['Change the background to light blue'],
      react: ['Add a todo: buy milk, high priority'],
      vue: ['Add a todo: buy milk, high priority'],
      vanilla: ['Change the background to light blue'],
    },
  },
];

/** One AG-UI event of the example's agent, as the "Devtools" switch shows it. */
interface AgentEvent {
  readonly id: number;
  readonly type: string;
  readonly detail: string;
}

/** The part of an AG-UI event worth a line: its text, tool name or error. */
function detail(event: Record<string, unknown>): string {
  const value =
    event.delta ?? event.toolCallName ?? event.message ?? event.name ?? '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function isPlatform(value: string | null): value is Platform {
  return value !== null && Object.hasOwn(platforms, value);
}

/**
 * Types a prompt into the example's chat box and sends it. The examples are served from this
 * site, so the page can reach into the frame. Waits until the chat box is there.
 */
async function send(
  frame: HTMLIFrameElement | null,
  prompt: string,
): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const view = frame?.contentWindow as (Window & typeof globalThis) | null;
    // Array.from, not a spread: the docs' Babel build turns `[...nodeList]` into
    // `[].concat(nodeList)`, an array that holds the NodeList itself.
    const input = Array.from(
      view?.document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>(
        'textarea, #input',
      ) ?? [],
      // A view the model drew may hold a text area of its own, above the chat box.
    ).find(
      (candidate) =>
        candidate.offsetParent &&
        !candidate.closest('[data-generative-ui-root]'),
    );
    if (view && input) {
      const type =
        input instanceof view.HTMLTextAreaElement
          ? view.HTMLTextAreaElement
          : view.HTMLInputElement;
      // The frameworks watch the element's own value setter, so use that one.
      Object.getOwnPropertyDescriptor(type.prototype, 'value')?.set?.call(
        input,
        prompt,
      );
      input.dispatchEvent(new view.Event('input', { bubbles: true }));
      if (input.form) input.form.requestSubmit();
      else
        input.dispatchEvent(
          new view.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        );
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export default function Playground() {
  const requested = new URLSearchParams(useLocation().search).get('platform');
  // The prerendered page has no query, so the platform is known only after hydration; a render
  // that read `?platform=` at once would not match the page (React error #418). Until then the
  // page shows the default's tabs and texts and no example: a frame would load the wrong app.
  const [chosen, setChosen] = useState<Platform>();
  useEffect(() => {
    setChosen((current) =>
      isPlatform(requested) ? requested : (current ?? 'angular'),
    );
  }, [requested]);
  const platform = chosen ?? 'angular';
  const [query, setQuery] = useState('');
  const [devtools, setDevtools] = useState(false);
  /** The running example, or its code. */
  const [view, setView] = useState<'demo' | 'code'>('demo');
  const [events, setEvents] = useState<readonly AgentEvent[]>([]);
  const frame = useRef<HTMLIFrameElement>(null);
  /** A prompt to send once the example has reloaded with another query. */
  const pending = useRef<string | undefined>(undefined);

  const current = platforms[platform];
  const src = `/examples/${platform}/?model=demo${query && `&${query}`}${devtools ? '&devtools' : ''}`;

  /** With `?devtools` the example posts every agent event to its own window: list them. */
  function listen(): void {
    setEvents([]);
    if (!devtools) return;
    let id = 0;
    frame.current?.contentWindow?.addEventListener(
      'message',
      ({ data }: MessageEvent) => {
        if (data?.source !== 'soverius-ai/devtools') return;
        const event = data.event as Record<string, unknown>;
        const next = {
          id: id++,
          type: String(event.type),
          detail: detail(event),
        };
        // Newest first; a long run would otherwise grow without end.
        setEvents((list) => [next, ...list].slice(0, 200));
      },
    );
  }

  function run(example: Example, prompt: string): void {
    // An example runs in the page it needs: another query loads the example again, also back
    // to none, since `ui=express` is another agent.
    const wanted = example.query ?? '';
    if (wanted !== query) {
      pending.current = prompt;
      setQuery(wanted);
    } else {
      void send(frame.current, prompt);
    }
  }

  return (
    <Layout
      title="Playground"
      description="Try in-browser model agents in Angular, React, Vue and vanilla JS, and the engines on their own."
    >
      <main className="container margin-vert--lg">
        <h1>Playground</h1>
        <div className="playground-tabs" role="tablist">
          {(Object.keys(platforms) as Platform[]).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === platform}
              className={`button ${id === platform ? 'button--primary' : 'button--secondary'}`}
              onClick={() => setChosen(id)}
            >
              <img src={`/img/logos/${platforms[id].logo}.svg`} alt="" />
              {platforms[id].name}
            </button>
          ))}
          <label className="playground-devtools">
            <input
              type="checkbox"
              checked={devtools}
              onChange={(event) => setDevtools(event.target.checked)}
            />
            Devtools
          </label>
        </div>

        <div className="playground">
          <div
            className={`playground__window${devtools ? ' playground__window--devtools' : ''}`}
          >
            <div className="playground__bar">
              <i />
              <i />
              <i />
              <span>{current.name} example · runs on your device</span>
              <div className="playground__views" role="tablist">
                {(['demo', 'code'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={id === view}
                    className={`button button--sm ${id === view ? 'button--primary' : 'button--secondary'}`}
                    onClick={() => setView(id)}
                  >
                    {id === 'demo' ? 'Demo' : 'Code'}
                  </button>
                ))}
              </div>
            </div>
            {chosen && view === 'code' && (
              <div className="playground__code">
                <SourceCode key={platform} files={SOURCE_FILES[platform]} />
              </div>
            )}
            {chosen ? (
              <iframe
                key={platform + query + String(devtools)}
                ref={frame}
                title={`${current.name} example`}
                src={src}
                hidden={view === 'code'}
                className="playground__frame"
                onLoad={() => {
                  listen();
                  if (!pending.current) return;
                  void send(frame.current, pending.current);
                  pending.current = undefined;
                }}
              />
            ) : (
              <div className="playground__frame" />
            )}
            {devtools && view === 'demo' && (
              <ol className="playground__events" aria-label="Agent events">
                {events.length === 0 && <li>Run an example to see events.</li>}
                {events.map((event) => (
                  <li key={event.id}>
                    <code>{event.type}</code> {event.detail}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <aside className="playground__help">
            <h3>Examples</h3>
            {examples.map((example) => {
              const prompts = example.prompts[platform];
              return (
                prompts && (
                  <section key={example.title} className="playground__example">
                    <h4>{example.title}</h4>
                    <p>{example.text}</p>
                    {prompts.map((item) => {
                      const { label, prompt } =
                        typeof item === 'string'
                          ? { label: item, prompt: item }
                          : item;
                      return (
                        <button
                          key={prompt}
                          type="button"
                          className="button button--sm button--outline button--primary"
                          title={prompt}
                          onClick={() => {
                            setView('demo');
                            run(example, prompt);
                          }}
                        >
                          ▶ {label}
                        </button>
                      );
                    })}
                  </section>
                )
              );
            })}
            <h3>Models</h3>
            <p>
              Starts with the scripted <code>demo</code> model. Pick a real one
              in the example's model picker: Gemini Nano (Chrome with the Prompt
              API), Qwen3 or Gemma 4 (WebGPU, downloads once). A2UI Express has
              its own models: Gemma 4 fine-tuned for it.
            </p>
            <p>
              <a href={src} target="_blank" rel="noreferrer">
                Open full screen
              </a>
              {' · '}
              <Link to={current.docs}>{current.name} docs</Link>
            </p>
          </aside>
        </div>
      </main>
    </Layout>
  );
}
