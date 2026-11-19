import { FunctionTool } from '@google/adk';
import type { ZodObject, ZodRawShape } from 'zod';
import type { SearchTool } from './tools.js';

export function toGoogleADKTool<Input>(searchTool: SearchTool<Input>) {
  return new FunctionTool({
    name: searchTool.name,
    description: searchTool.description,
    parameters: searchTool.schema as ZodObject<ZodRawShape>,
    execute: (input, toolContext) => searchTool.execute(input as Input, { signal: toolContext?.abortSignal }),
  });
}