import { tool } from '@langchain/core/tools';
import type { SearchTool } from './tools.js';

export function toLangChainTool<Input>(searchTool: SearchTool<Input>) {
  return tool((input, config) => searchTool.execute(input as Input, { signal: config?.signal }), {
    name: searchTool.name,
    description: searchTool.description,
    schema: searchTool.inputSchema,
  });
}