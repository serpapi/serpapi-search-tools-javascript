import { toolDefinition } from '@tanstack/ai';
import type { SearchTool } from './tools.js';

export function toTanStackAITool<Input>(searchTool: SearchTool<Input>) {
  return toolDefinition({
    name: searchTool.name,
    description: searchTool.description,
    inputSchema: searchTool.schema,
  }).server((input, context) => searchTool.execute(input as Input, { signal: context?.abortSignal }));
}