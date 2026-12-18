/** Where the compiler stopped in a block, and what it said. */
export interface CompilerStop {
  readonly message: string;
  /** Counts from 1. */
  readonly line?: number;
  /** Counts from 0. */
  readonly column?: number;
}

/**
 * Slips of notation the run puts right itself. A model that decodes greedily writes a rejected
 * line the same way when it is asked to correct it, so for these the question is wasted.
 */
export class ExpressMender {
  /** A string on one line. */
  static readonly #STRING = String.raw`"(?:[^"\\\n]|\\.)*"`;
  /** Any string. Matched ahead of what a mend looks for, a string keeps its words. */
  static readonly #ANY_STRING = String.raw`"""[\s\S]*?"""|${ExpressMender.#STRING}`;
  /** A string or a binding: what a model joins with `+`. */
  static readonly #OPERAND = String.raw`(?:${ExpressMender.#STRING}|\$[\w/]+)`;
  static readonly #JOIN = new RegExp(
    String.raw`${ExpressMender.#OPERAND}(?:[ \t]*\+[ \t]*${ExpressMender.#OPERAND})+`,
    'g',
  );

  /** The values Python writes with a capital, and how Express writes them. */
  static readonly #PYTHON: Readonly<Record<string, string>> = {
    True: 'true',
    False: 'false',
    None: 'null',
  };

  /** The block without the slip, or undefined when the compiler stopped at something else. */
  static mend(block: string, stop: CompilerStop): string | undefined {
    return (
      ExpressMender.#joined(block) ??
      ExpressMender.#withoutBracket(block, stop) ??
      ExpressMender.#lowercased(block, stop) ??
      ExpressMender.#asNewView(block, stop)
    );
  }

  /**
   * The block with the text in place of every binding to the id of a text the view shows, or
   * undefined when it has none. A model that is shown a text by its id binds to the id where it
   * means the text, and a path nobody assigned shows nothing.
   *
   * @param texts The texts of the view by the id of their component.
   */
  static withTexts(
    block: string,
    texts: ReadonlyMap<string, string>,
  ): string | undefined {
    const text = (id: string): string | undefined =>
      texts.has(id) ? JSON.stringify(texts.get(id)).slice(1, -1) : undefined;
    const cited = block.replace(
      new RegExp(
        String.raw`${ExpressMender.#ANY_STRING}|\$\/(\w+)(?![\w/])`,
        'g',
      ),
      (match: string, id?: string) => {
        // In a string the binding is written ${/id}, and the text goes in as it is.
        if (id === undefined)
          return match.replace(
            /\$\{\/(\w+)\}/g,
            (binding, inside: string) => text(inside) ?? binding,
          );
        const shown = text(id);
        return shown === undefined ? match : `"${shown}"`;
      },
    );
    return cited === block ? undefined : cited;
  }

  /**
   * Express has no `+`: `"Name: " + $/name` becomes `formatString("Name: ${/name}")`, which
   * shows the same.
   */
  static #joined(block: string): string | undefined {
    const joined = block.replace(ExpressMender.#JOIN, (join) => {
      const operands =
        join.match(new RegExp(ExpressMender.#OPERAND, 'g')) ?? [];
      const text = operands
        .map((operand) =>
          operand.startsWith('$')
            ? `\${${operand.slice(1)}}`
            : operand.slice(1, -1),
        )
        .join('');
      return operands.some((operand) => operand.startsWith('$'))
        ? `formatString("${text}")`
        : `"${text}"`;
    });
    return joined === block ? undefined : joined;
  }

  /** `True`, `False` and `None`, which the compiler reads as names nobody assigned. */
  static #lowercased(
    block: string,
    { message }: CompilerStop,
  ): string | undefined {
    if (!/Variable '(?:True|False|None)' is not assigned/.test(message))
      return undefined;
    const lowercased = block.replace(
      new RegExp(
        String.raw`${ExpressMender.#ANY_STRING}|\b(?:True|False|None)\b`,
        'g',
      ),
      (match) => ExpressMender.#PYTHON[match] ?? match,
    );
    return lowercased === block ? undefined : lowercased;
  }

  /** An update of a view that is not on the page: the block is written as a new view. */
  static #asNewView(
    block: string,
    { message }: CompilerStop,
  ): string | undefined {
    const update = /^[ \t]*surface\(\s*"([^"]*)"[^\n]*\n/m.exec(block);
    return update &&
      message.includes(`Surface not found for message: ${update[1]}`)
      ? block.replace(update[0], '')
      : undefined;
  }

  /** A closing bracket too many, which the compiler names with its place. */
  static #withoutBracket(
    block: string,
    { message, line, column }: CompilerStop,
  ): string | undefined {
    const bracket = /extraneous input '([)\]}])' expecting/.exec(message)?.[1];
    if (!bracket || line === undefined || column === undefined)
      return undefined;
    const lines = block.split('\n');
    const text = lines[line - 1];
    if (text?.[column] !== bracket) return undefined;
    lines[line - 1] = text.slice(0, column) + text.slice(column + 1);
    return lines.join('\n');
  }
}
