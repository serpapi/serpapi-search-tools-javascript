import { z } from 'zod';
import { SerpApiSearchError } from './runtime.js';

// Messages are written for the model: specific enough to self-correct, never exposing keys, URLs, or causes.
export function toolErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) return `Invalid search input:\n${z.prettifyError(error)}`;
  if (error instanceof SerpApiSearchError || error instanceof TypeError) return error.message;
  return 'Search tool execution failed.';
}
