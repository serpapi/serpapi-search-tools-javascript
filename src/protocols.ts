import { toolErrorMessage } from './errors.js';
import type { SearchCallOptions } from './runtime.js';
import type { SearchTool } from './tools.js';

export function toOpenAIChatTool<Input>(searchTool: SearchTool<Input>) {
  return {
    type: 'function' as const,
    function: {
      name: searchTool.name, description: searchTool.description,
      parameters: searchTool.inputSchema, strict: false,
    },
  };
}

export function toAnthropicTool<Input>(searchTool: SearchTool<Input>) {
  return {
    name: searchTool.name, description: searchTool.description,
    input_schema: { ...searchTool.inputSchema, type: 'object' as const },
  };
}

export function toMcpTool<Input>(searchTool: SearchTool<Input>) {
  return {
    name: searchTool.name, description: searchTool.description,
    inputSchema: { ...searchTool.inputSchema, type: 'object' as const },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  };
}

export async function executeMcpTool<Input>(searchTool: SearchTool<Input>, input: Input, options?: SearchCallOptions) {
  try {
    return { content: [{ type: 'text' as const, text: await searchTool.execute(input, options) }], isError: false };
  } catch (error) {
    return { content: [{ type: 'text' as const, text: toolErrorMessage(error) }], isError: true };
  }
}