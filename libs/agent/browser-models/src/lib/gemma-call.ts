/** How Gemma 4 delimits a string, instead of a quote. */
const STRING = '<|"|>';

/** Gemma 4's own syntax for a tool call: `call:name{key:<|"|>text<|"|>,count:1}`. */
export class GemmaCall {
  /**
   * `body` as a JSON call, `{"name": "name", "arguments": {key:"text",count:1}}`, or undefined
   * when it is not in Gemma's syntax. Its strings become JSON strings; the bare keys are left
   * to the repair, which reads them. A call still being written (`complete` is false) stays
   * open where it is, so the preview reads it like any other.
   */
  static toJson(body: string, complete: boolean): string | undefined {
    const head = /^call:([^{]*)/.exec(body);
    if (!head) return undefined;
    const name = JSON.stringify(head[1]?.trim() ?? '');
    const rest = body.slice(head[0].length);
    // The name is complete once its arguments start.
    if (!rest)
      return complete ? `{"name": ${name}}` : `{"name": ${name.slice(0, -1)}`;
    let args = '';
    let inString = false;
    for (let i = 0; i < rest.length;) {
      if (rest.startsWith(STRING, i)) {
        i += STRING.length;
        // A string starts only where a value can, for example not right after `]`: a stray
        // delimiter there would turn the rest of the call into a string.
        if (!inString && !/[:,[{]\s*$/.test(args)) continue;
        args += '"';
        inString = !inString;
        continue;
      }
      // A delimiter still arriving is left out until it is complete.
      const left = rest.slice(i);
      if (!complete && left.length < STRING.length && STRING.startsWith(left))
        break;
      const char = rest.charAt(i);
      args += inString ? JSON.stringify(char).slice(1, -1) : char;
      i++;
    }
    return `{"name": ${name}, "arguments": ${args}${complete ? '}' : ''}`;
  }
}
