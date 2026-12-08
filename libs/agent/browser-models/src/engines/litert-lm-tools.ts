import type { ChatMessage } from '../lib/engine.ts';
import { OutputParser } from '../lib/output-parser.ts';
import type { ToolSpec } from '../lib/tools.ts';
import type { Message, Tool, ToolCallFunction } from '@litert-lm/core';

/**
 * LiteRT-LM's error for a call it could not read: the call as the model wrote it, then the
 * whole reply (`full response:`) and what went wrong (`error:`).
 */
const UNREAD_CALL =
  /^Failed to parse tool calls from code block: ([\s\S]*?)\n(?:full response|error): /;

/**
 * Tools in LiteRT-LM's own format. The agent's conversation holds calls and results as
 * `tool_call` and `tool_result` blocks of text. LiteRT-LM declares tools with the chat template
 * in the model file and reads the model's calls itself. This translates between the two at the
 * engine's edge, so the agent reads, repairs and checks a call like any other.
 */
export class LiteRtLmTools {
  /**
   * A tool as the chat template declares it. Gemma's template fails on parameters without
   * `properties`.
   */
  static declare({ name, description, parameters }: ToolSpec): Tool {
    return {
      type: 'function',
      function: {
        name,
        description,
        parameters: { type: 'object', properties: {}, ...parameters },
      },
    } as Tool;
  }

  /** A message with its tool call and result blocks as the model's own calls and responses. */
  static message({ role, content }: ChatMessage): Message {
    const results =
      role === 'user' ? OutputParser.readResults(content) : undefined;
    if (results) {
      return {
        role: 'tool',
        content: results.map(({ name, result }) => ({
          type: 'tool_response',
          name,
          response: { result },
        })),
      };
    }
    if (role !== 'assistant') return { role, content };
    const { text, calls } = OutputParser.readCalls(content);
    if (calls.length === 0) return { role, content };
    return {
      role,
      content: text,
      tool_calls: calls.map(({ name, arguments: args }) => ({
        type: 'function',
        function: { name, arguments: args as ToolCallFunction['arguments'] },
      })),
    };
  }

  /** The calls LiteRT-LM read in a streamed message, as `tool_call` blocks. */
  static blocks({ tool_calls: calls = [] }: Message): string[] {
    return calls.map(({ function: { name, arguments: args } }) =>
      OutputParser.toolCall(JSON.stringify({ name, arguments: args })),
    );
  }

  /**
   * The call in LiteRT-LM's error for a call it could not read, as a `tool_call` block: it
   * goes on as the model wrote it, to the repair. Undefined for any other error.
   */
  static unread(error: unknown): string | undefined {
    const call =
      error instanceof Error ? UNREAD_CALL.exec(error.message)?.[1] : undefined;
    return call === undefined ? undefined : OutputParser.toolCall(call);
  }
}
