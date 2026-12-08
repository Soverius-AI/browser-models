---
title: Repair & streaming
---

# Repair & streaming

Small models write broken calls. `ToolCalling` repairs every call before it runs, and streams it while the model writes. Flow: [Tool calls](../architecture/tool-calls.md).

## Call formats

| Format     | Example                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------ |
| fenced     | ` ```tool_call {"name": …, "arguments": …} ``` `                                                 |
| tags       | `<tool_call>{…}</tool_call>`                                                                     |
| name first | `getWeather` on a line, then `{"city": …}`; or `getWeather({"city": …})`                         |
| Gemma 4    | `<\|tool_call>call:getWeather{city:<\|"\|>Vienna<\|"\|>}<tool_call\|>`                           |
| native     | an engine with [native tools](../engines/index.md#the-engines) hands a call on as a fenced block |

Gemma 4 writes its `call:name{…}` syntax in the other blocks too: it is read in any of them.

## Streaming

A call is streamed while the model writes it. Repair runs once, when the call is complete. Full flow: [Tool calls](../architecture/tool-calls.md).

| What the client sees                        | Events                                                                      |
| ------------------------------------------- | --------------------------------------------------------------------------- |
| name complete, tool known                   | `TOOL_CALL_START` (repaired name), then `TOOL_CALL_ARGS` deltas             |
| call complete, any repair step              | `CUSTOM` `soverius.tool_repair` `{ toolCallId, raw, steps }`                |
| never streamed (name known only at the end) | `TOOL_CALL_START` after the `CUSTOM` event, the arguments, `TOOL_CALL_END`  |
| repaired arguments continue what was sent   | `TOOL_CALL_ARGS` (the rest), `TOOL_CALL_END`                                |
| streamed, name changed or arguments differ  | `MESSAGES_SNAPSHOT` (repaired call), `TOOL_CALL_END`                        |
| not repairable or cut off                   | streamed: `MESSAGES_SNAPSHOT` (call removed), `TOOL_CALL_END`; else nothing |

```text
clean      START  ARGS {"city":"Vie  ARGS nna"  ARGS }                 END
repaired   START  ARGS {"days":"3"   CUSTOM  MESSAGES_SNAPSHOT {"days":3}  END
```

- At `TOOL_CALL_END` the client holds the repaired call.
- The streamed arguments stop before one whose type the schema does not allow, such as an object where a string is expected: a client that renders them while they stream would break. The repaired call replaces what was sent.
- An engine with native tools hands a call on when it is complete: it is checked the same way, but nothing streams while the model writes it.
- A call that is not repairable or cut off (for example by the token limit) is not run. Its error goes back to the model as a tool result if the run has a model call left (`maxSteps`).

## Repair

Every call is repaired before it runs. The steps add up: `steps` lists every step a call took. After the schema, the `checks` of the tool run ([Options](./index.md#options)).

| Step     | Fixes                                                                                                                                   |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `json`   | broken JSON (`jsonrepair`), arguments as a JSON string, arguments closed too early: `{"arguments": {"css": "a {}"}, "html": …}`         |
| `name`   | another spelling of a tool name, see below; arguments without a name, when their keys fit one tool only; a call wrapped in another call |
| `coerce` | `"5"` → `5`, `"true"` → `true`, `5` → `"5"`, value → array, enum case, `null`, extra keys, defaults                                     |
| `reask`  | arguments still invalid, or a `checks` entry failed: one more model call with the call, the error and the schema                        |
| `hook`   | everything else failed: `repairHook({ raw, error, tools })`; then the only step reported                                                |

| Model writes                                              | Tool         |
| --------------------------------------------------------- | ------------ |
| `default_api.searchDocs` (Gemini)                         | `searchDocs` |
| `functions.searchDocs`, `searchDocs()`                    | `searchDocs` |
| `search_docs`, `SEARCH-DOCS`, surrounding spaces          | `searchDocs` |
| `serchDocs` (one typo, edit distance ≤ 2, only one match) | `searchDocs` |

Not repairable, or the hook throws or returns nothing: the error goes back to the model, if a model call is left. For a call that is no JSON even after `jsonrepair`, the error says where: `The tool call is no valid JSON near "…"`.

A valid call then gets the changes local tools make to it: `prepare`, see [Skills](./index.md#skills).

API: [ToolCallRepair](../api/browser-models-tools/tool-calling.md#toolcallrepair), [ArgumentsSchema](../api/browser-models-tools/tool-calling.md#argumentsschema)
