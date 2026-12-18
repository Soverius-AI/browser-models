import {
  GENERATIVE_UI_CHAT_TARGET,
  GENERATIVE_UI_RENDER_TOOL,
  type envelopeToManifest,
} from '@copilotkit/shared';
import { asArray, asObject, asString, type JsonObject } from './json.ts';
import { skillTool } from './skills.ts';
import type { LocalTool, LocalToolSource } from './tools.ts';

/** What CopilotKit's envelope says of the app's generative UI. */
export type Manifest = ReturnType<typeof envelopeToManifest>;
export type Target = Manifest['targets'][number];

/** The short fence name of A2UI 1.0 in the markdown transport. */
export const A2UI_FENCE = 'a2ui';
/** The name of the skill's tool. */
export const GENERATIVE_UI_SKILL = 'ui';

/**
 * The guide to the app's generative UI, as the model reads it: how A2UI works (the adapter's
 * instructions), the components of the catalog, and how to show a surface in this transport.
 *
 * CopilotKit's own guide names a component's props, but not where they go, nor the fields of
 * its objects (`markers?: object[]`). A small model then nests the props in `"props"`, or picks
 * another component: the guide says both.
 */
export function generativeUiGuide(
  manifest: Manifest,
  adapterInstructions: string | undefined,
): string {
  const parts = [
    adapterInstructions && StyleProps.namedOnce(adapterInstructions),
    manifest.instructions,
    `Write the props of a component on the component itself, next to "id" and "component", not in a "props" object. For example: ${
      'Title' in manifest.components
        ? '{ "id": "root", "component": "Title", "text": "Hello" }'
        : '{ "id": "root", "component": "<type>", "<prop>": <value> }'
    }`,
    propShapes(manifest.components),
    // Small models ask the user for coordinates or numbers instead of drawing.
    'Fill in what the user leaves out from what you know: the coordinates of a place, sensible sample numbers for a chart. Do not ask the user for them.',
  ];
  if (manifest.transport === 'markdown')
    parts.push(
      `To show UI to the user, write it in a code fence that opens with the line \`\`\`${A2UI_FENCE} and closes with the line \`\`\`. Each fence shows a new surface.`,
    );
  else {
    parts.push(
      // Asked to "create A2UI", Gemma 4 writes the messages into its reply as JSON.
      `Call ${GENERATIVE_UI_RENDER_TOOL} to show UI to the user. Each ${GENERATIVE_UI_RENDER_TOOL} call shows a new surface. A2UI written in your reply shows nothing, so when the user asks for A2UI, a layout or a widget, call ${GENERATIVE_UI_RENDER_TOOL}.`,
    );
    if (hasTargets(manifest))
      parts.push(
        [
          `Write "target" first in the ${GENERATIVE_UI_RENDER_TOOL} arguments. The targets are:`,
          ...manifest.targets.map(targetLine),
        ].join('\n'),
      );
  }
  return parts.filter((part) => part).join('\n\n');
}

/** True when the app has targets other than the chat, so a call names its target. */
export function hasTargets(manifest: Manifest): boolean {
  return manifest.targets.some(({ id }) => id !== GENERATIVE_UI_CHAT_TARGET);
}

/**
 * The line of the system prompt that sends the model to the skill, instead of the guide. It
 * names the components: without them a small model does not know it can show a map at all.
 */
export function skillPointer(manifest: Manifest): string {
  const components = Object.keys(manifest.components).join(', ');
  const show =
    manifest.transport === 'markdown'
      ? `write it in a \`\`\`${A2UI_FENCE} fence`
      : `call ${GENERATIVE_UI_RENDER_TOOL}`;
  return `You can show UI built from these components: ${components}. To show one, first call ${GENERATIVE_UI_SKILL} to read how, then ${show}.`;
}

/**
 * The A2UI guide as a skill: a tool the model calls to read it. CopilotKit's guide is long
 * (some 9,000 characters for six components, 36,000 for the standard catalog), and a small
 * model follows a long system prompt badly. As a skill the prompt keeps one line, and the guide
 * arrives right before the `render_ui` call that needs it.
 *
 * The guide is the one of the latest run: `GenerativeUi` sets it from the catalog the run
 * carries, before the agent asks for its tools. A run without components has no skill.
 *
 * ```ts
 * const generativeUi = new GenerativeUi({ guide: 'skill' });
 * new ToolCalling({ localTools: [generativeUi.skill], checks: [generativeUi.check] });
 * agent.use(generativeUi);
 * ```
 */
export class GenerativeUiSkill implements LocalToolSource {
  #tool: LocalTool | undefined;

  /** Sets the guide of the run, with the components it covers; none for a run without them. */
  set(
    guide:
      | {
          readonly text: string;
          readonly components: string;
          readonly next: string;
        }
      | undefined,
  ) {
    this.#tool =
      guide &&
      skillTool({
        name: GENERATIVE_UI_SKILL,
        description: `Read before you show UI with the components ${guide.components}.`,
        // The guide is long: its last line says what to do now, where the model reads it last.
        instructions: `${guide.text}\n\n${guide.next}`,
      });
  }

  async tools(): Promise<readonly LocalTool[]> {
    return this.#tool ? [this.#tool] : [];
  }
}

/**
 * The layout and style props of the standard components. The adapter lists them with all their
 * values on every component that takes them: 12,000 of the 32,000 characters the standard
 * catalog's components take in the guide, too many for a model like Gemini Nano.
 */
class StyleProps {
  static readonly #names = new Set([
    'align',
    'justify',
    'wrap',
    'gap',
    'rowGap',
    'columnGap',
    'padding',
    'background',
    'border',
    'borderColor',
    'radius',
    'width',
    'height',
    'minWidth',
    'maxWidth',
    'minHeight',
    'maxHeight',
    'flex',
    'weight',
    'aspectRatio',
    'scrollable',
    'clip',
    'shadow',
    'inline',
    'role',
    'flush',
    'minSize',
    'maxSize',
    'disableAutoSpacing',
  ]);
  /** A component in the adapter's guide: `- Name(prop?: type, …). Description`. */
  static readonly #component = /^- ([A-Z]\w*)\((.*?)\)\.( .*)?$/;
  /** The comma between two props, not one inside a type. */
  static readonly #nextProp = /, (?=@?\w+\??: )/;

  /**
   * The adapter's guide with the optional style props named once, under "### Components",
   * instead of on every component with all their values.
   */
  static namedOnce(instructions: string): string {
    const named = new Set<string>();
    const lines = instructions.split('\n').map((line) => {
      const component = StyleProps.#component.exec(line);
      if (!component) return line;
      const [, name, props = '', description = ''] = component;
      const kept = props.split(StyleProps.#nextProp).filter((prop) => {
        const style = /^(\w+)\?:/.exec(prop)?.[1];
        if (style === undefined || !StyleProps.#names.has(style))
          return prop !== '';
        named.add(style);
        return false;
      });
      return `- ${name}(${kept.join(', ')}).${description}`;
    });
    const heading = lines.indexOf('### Components');
    if (named.size === 0 || heading === -1) return instructions;
    lines.splice(
      heading + 1,
      0,
      `Layout components also take optional style props: ${[...named].join(', ')}. Leave them out unless the user asks for a look.`,
    );
    return lines.join('\n');
  }
}

function targetLine({ id, kind, description }: Target): string {
  const place =
    kind === 'chat' ? 'inside the chat transcript' : 'a named area of the app';
  return `- ${id} (${place})${description ? `: ${description}` : ''}`;
}

/**
 * The fields of the props that are objects or lists of objects, one line per prop: what
 * CopilotKit's guide writes as `object[]`. Empty when no prop has fields.
 */
function propShapes(components: Manifest['components']): string | undefined {
  const lines = Object.entries(components).flatMap(([type, { props }]) =>
    Object.entries(asObject(asObject(props)?.['properties']) ?? {}).flatMap(
      ([name, schema]) => {
        const value = asObject(schema);
        const item = asObject(value?.['items']);
        const shape = fieldsOf(value) ?? fieldsOf(item) ?? alternatives(item);
        if (!shape) return [];
        return [`- ${type}.${name}${item ? ' items' : ''}: ${shape}`];
      },
    ),
  );
  return lines.length
    ? ['The fields of the object props:', ...lines].join('\n')
    : undefined;
}

/** `{ label: string, lat: number, icon?: string }` for an object schema with properties. */
function fieldsOf(schema: JsonObject | undefined): string | undefined {
  const properties = asObject(schema?.['properties']);
  if (!properties || Object.keys(properties).length === 0) return undefined;
  const required = new Set(asArray(schema?.['required']) ?? []);
  const fields = Object.entries(properties).map(([name, field]) => {
    const type = asString(asObject(field)?.['type']) ?? 'any';
    return `${name}${required.has(name) ? '' : '?'}: ${type}`;
  });
  return `{ ${fields.join(', ')} }`;
}

/** `string or { key: string, … }` for an `anyOf` with an object among its choices. */
function alternatives(schema: JsonObject | undefined): string | undefined {
  const choices = (asArray(schema?.['anyOf']) ?? []).map(asObject);
  if (!choices.some((choice) => fieldsOf(choice))) return undefined;
  return choices
    .map((choice) => fieldsOf(choice) ?? asString(choice?.['type']) ?? 'any')
    .join(' or ');
}
