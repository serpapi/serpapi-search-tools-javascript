import { tool } from '@anthropic-ai/claude-agent-sdk';
import type { ZodObject, ZodRawShape } from 'zod';
import { executeMcpTool } from './protocols.js';
import type { SearchTool } from './tools.js';

export function toClaudeAgentSDKTool<Input>(searchTool: SearchTool<Input>) {
  const schema = searchTool.schema as ZodObject<ZodRawShape>;
  return tool(
    searchTool.name,
    searchTool.description,
    schema.shape,
    (input, extra) => executeMcpTool(searchTool, input as Input, { signal: (extra as { signal?: AbortSignal } | undefined)?.signal }),
    { annotations: { readOnlyHint: true, openWorldHint: true } },
  );
}