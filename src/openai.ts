import { tool } from '@openai/agents';
import type { FunctionTool } from '@openai/agents';
import { toolErrorMessage } from './errors.js';
import type { SearchTool } from './tools.js';

type OpenAIParameters = {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required: string[];
  additionalProperties: true;
};

export function toOpenAIAgentsTool<Input>(searchTool: SearchTool<Input>): FunctionTool<unknown, OpenAIParameters, string> {
  return tool<OpenAIParameters, unknown, string>({
    name: searchTool.name,
    description: searchTool.description,
    parameters: {
      type: 'object',
      properties: searchTool.inputSchema.properties as OpenAIParameters['properties'],
      required: searchTool.inputSchema.required as string[],
      additionalProperties: true,
    },
    strict: false,
    errorFunction: (_context, error) => toolErrorMessage(error),
    execute: (input, _context, details) => searchTool.execute(input as Input, { signal: details?.signal }),
  });
}