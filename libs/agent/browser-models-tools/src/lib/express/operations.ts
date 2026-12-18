import { asArray, asObject, asString, type JsonObject } from '../json.ts';

/** A text a view shows as it is: reference material for an answer, never a bound value. */
export interface ReadonlyDisplay {
  readonly id: string;
  readonly component: string;
  readonly text?: string;
  readonly label?: string;
}

/** The A2UI messages the SDK compiles Express to. */
export class A2uiOperations {
  /** The components a message creates or updates. */
  static components(this: void, operation: unknown): JsonObject[] {
    const message = asObject(operation);
    const body =
      asObject(message?.['createSurface']) ??
      asObject(message?.['updateComponents']);
    return (asArray(body?.['components']) ?? []).flatMap((component) => {
      const read = asObject(component);
      return read ? [read] : [];
    });
  }

  /** The view a message is for. */
  static surfaceId(operation: unknown): string | undefined {
    const message = asObject(operation);
    for (const key of [
      'createSurface',
      'updateComponents',
      'updateDataModel',
      'deleteSurface',
    ]) {
      const id = asString(asObject(message?.[key])?.['surfaceId']);
      if (id !== undefined) return id;
    }
    return undefined;
  }

  /** The messages of each view, in order. */
  static bySurface(
    operations: readonly JsonObject[],
  ): Map<string, JsonObject[]> {
    const groups = new Map<string, JsonObject[]>();
    for (const operation of operations) {
      const id = A2uiOperations.surfaceId(operation);
      if (id !== undefined)
        groups.set(id, [...(groups.get(id) ?? []), operation]);
    }
    return groups;
  }

  /**
   * A message as updates of a view that is already open: `createSurface` becomes its data and
   * its components. A preview opens a view before the model writes its root, so the message
   * that would create the view comes too late for that.
   */
  static asUpdates(this: void, operation: JsonObject): JsonObject[] {
    const create = asObject(operation['createSurface']);
    if (!create) return [operation];
    const { version } = operation;
    const { surfaceId, components, dataModel } = create;
    const updates: JsonObject[] = [];
    for (const [key, value] of Object.entries(asObject(dataModel) ?? {}))
      updates.push({
        version,
        updateDataModel: {
          surfaceId,
          // A JSON Pointer: `~` and `/` in a key are escaped.
          path: `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`,
          value,
        },
      });
    if (Array.isArray(components) && components.length)
      updates.push({ version, updateComponents: { surfaceId, components } });
    return updates;
  }

  /** One message per line, as a Standard UI stream reads them. */
  static lines(operations: readonly JsonObject[]): string {
    return operations.map((line) => `${JSON.stringify(line)}\n`).join('');
  }

  /**
   * The messages, with what the chat shows when a form of theirs is submitted: the label of
   * the form's submit button. Without it CopilotKit names the message after the first label
   * inside the form, which is its first field.
   *
   * @param earlier The messages that built the view before, for a button they define.
   */
  static withSubmitMessages(
    operations: readonly JsonObject[],
    earlier: readonly JsonObject[] = [],
  ): JsonObject[] {
    const view = new ViewComponents([...earlier, ...operations]);
    const named = (component: JsonObject): JsonObject => {
      const onSubmit = asObject(component['onSubmit']);
      const event = asObject(onSubmit?.['event']);
      const id = asString(component['id']);
      if (!event || id === undefined || 'userMessage' in event)
        return component;
      const userMessage = view.submitLabel(id, asString(event['name']));
      return userMessage
        ? {
            ...component,
            onSubmit: { ...onSubmit, event: { ...event, userMessage } },
          }
        : component;
    };
    return operations.map((operation) => {
      for (const key of ['createSurface', 'updateComponents']) {
        const body = asObject(operation[key]);
        const components = asArray(body?.['components']);
        if (components?.length)
          return {
            ...operation,
            [key]: {
              ...body,
              components: components.map((component) => {
                const read = asObject(component);
                return read ? named(read) : component;
              }),
            },
          };
      }
      return operation;
    });
  }
}

/** The components of a view as its messages left them: an update replaces one whole. */
export class ViewComponents {
  static readonly #IDENTIFIER = /^[A-Za-z_]\w*$/;
  static readonly #DISPLAY = ['Title', 'Text', 'Caption', 'Badge'];

  readonly #byId = new Map<string, JsonObject>();

  constructor(operations: readonly unknown[] = []) {
    this.add(operations);
  }

  add(operations: readonly unknown[]): void {
    for (const component of operations.flatMap(A2uiOperations.components)) {
      const id = asString(component['id']);
      if (id !== undefined) this.#byId.set(id, component);
    }
  }

  has(id: string): boolean {
    return this.#byId.has(id);
  }

  /** The ids and types of the components, without the root. */
  types(): Record<string, string> {
    return Object.fromEntries(
      [...this.#byId]
        .filter(([id]) => id !== 'root')
        .map(([id, component]) => [id, String(component['component'])]),
    );
  }

  /** The literal texts the view shows now. */
  display(): ReadonlyDisplay[] {
    return [...this.#byId.values()].flatMap((component) => {
      const type = String(component['component']);
      const text = asString(component['text']);
      const label = asString(component['label']);
      if (
        !ViewComponents.#DISPLAY.includes(type) ||
        (text === undefined && label === undefined)
      )
        return [];
      return [
        {
          id: String(component['id']),
          component: type,
          ...(text !== undefined && { text }),
          ...(label !== undefined && { label }),
        },
      ];
    });
  }

  /** The ids the root lists as children, in order. */
  rootChildren(): string[] {
    const root = this.#byId.get('root');
    return root ? ViewComponents.#children(root) : [];
  }

  /** The components no other one holds: what a view shows before it has a root. */
  loose(): string[] {
    const held = new Set(
      [...this.#byId.values()].flatMap(ViewComponents.#children),
    );
    return [...this.#byId.keys()].filter((id) => !held.has(id));
  }

  /**
   * The root written back as one Express line with `append` added to its children, or undefined
   * when the root has no children list or a prop with no literal form. Writing root again
   * replaces all its props, so each one is written again.
   */
  rootLineWith(append: string): string | undefined {
    const root = this.#byId.get('root');
    const children = asArray(root?.['children']);
    if (
      !root ||
      typeof root['component'] !== 'string' ||
      !children?.every(
        (id) => typeof id === 'string' && ViewComponents.#IDENTIFIER.test(id),
      )
    )
      return undefined;
    const args = [`children=[${[...children, append].join(', ')}]`];
    for (const [key, value] of Object.entries(root)) {
      if (['id', 'component', 'catalogId', 'children'].includes(key)) continue;
      const text = ViewComponents.#literal(value);
      if (text === undefined) return undefined;
      args.push(`${key}=${text}`);
    }
    return `root = ${root['component']}(${args.join(', ')})`;
  }

  /**
   * The label of the button that submits a form: the first one in it with `submit`, or that
   * sends the event the form sends.
   */
  submitLabel(id: string, event: string | undefined): string | undefined {
    return this.#submitLabel(id, event, new Set());
  }

  #submitLabel(
    id: string,
    event: string | undefined,
    seen: Set<string>,
  ): string | undefined {
    const component = this.#byId.get(id);
    if (!component || seen.has(id)) return undefined;
    seen.add(id);
    if (
      component['component'] === 'Button' &&
      (component['submit'] === true ||
        (event !== undefined && ViewComponents.#sends(component, event)))
    )
      return asString(component['label'])?.trim() || undefined;
    for (const child of ViewComponents.#children(component)) {
      const label = this.#submitLabel(child, event, seen);
      if (label) return label;
    }
    return undefined;
  }

  /** The ids a component holds, in `child` or `children`. */
  static #children(this: void, component: JsonObject): string[] {
    return [
      component['child'],
      ...(asArray(component['children']) ?? []),
    ].flatMap((child) => asString(child) ?? []);
  }

  /** Whether one of a component's handlers sends an event of this name. */
  static #sends(component: JsonObject, event: string): boolean {
    return Object.values(component).some(
      (handler) =>
        asString(asObject(asObject(handler)?.['event'])?.['name']) === event,
    );
  }

  /** Express for a literal prop value, or undefined when it has none. */
  static #literal(this: void, value: unknown): string | undefined {
    if (
      value === null ||
      ['string', 'number', 'boolean'].includes(typeof value)
    )
      return JSON.stringify(value);
    if (!Array.isArray(value)) return undefined;
    const items = value.map(ViewComponents.#literal);
    return items.every((item) => item !== undefined)
      ? `[${items.join(', ')}]`
      : undefined;
  }
}
