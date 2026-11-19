import { tool } from 'ai';
import type { SearchTool } from './tools.js';

export function toAISDKTool<Input>(searchTool: SearchTool<Input>) {
  return tool({
    description: searchTool.description,
    inputSchema: searchTool.schema,
    execute: (input, { abortSignal }) => searchTool.execute(input, { signal: abortSignal }),
  });
}