import { createTool } from '@mastra/core/tools';
import type { SearchTool } from './tools.js';

export function toMastraTool<Input>(searchTool: SearchTool<Input>) {
  return createTool({
    id: searchTool.name,
    description: searchTool.description,
    inputSchema: searchTool.schema,
    execute: (input, context) => searchTool.execute(input as Input, { signal: context?.abortSignal }),
  });
}