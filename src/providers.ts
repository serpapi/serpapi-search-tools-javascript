import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  flightsSearch, hotelsSearch, imagesSearch, mapsSearch, newsSearch,
  shoppingSearch, travelExploreSearch, videosSearch, webCrawl, webFetch, webMap, webSearch,
} from './tools.js';
import type { SearchTool } from './tools.js';

export type AgentProvider = 'auto' | 'function' | 'openai-agents' | 'langchain' | 'langgraph' | 'ai' | 'vercel-ai' | 'mastra' | 'claude-agent-sdk' | 'google-adk' | 'tanstack-ai';

export type SearchToolAdapter<Tool> = (searchTool: SearchTool<any>) => Tool;

export type BoundSearchTools<Tool = any> = {
  webSearch: (...args: Parameters<typeof webSearch>) => Tool;
  newsSearch: (...args: Parameters<typeof newsSearch>) => Tool;
  mapsSearch: (...args: Parameters<typeof mapsSearch>) => Tool;
  imagesSearch: (...args: Parameters<typeof imagesSearch>) => Tool;
  shoppingSearch: (...args: Parameters<typeof shoppingSearch>) => Tool;
  videosSearch: (...args: Parameters<typeof videosSearch>) => Tool;
  hotelsSearch: (...args: Parameters<typeof hotelsSearch>) => Tool;
  flightsSearch: (...args: Parameters<typeof flightsSearch>) => Tool;
  travelExploreSearch: (...args: Parameters<typeof travelExploreSearch>) => Tool;
  webFetch: (...args: Parameters<typeof webFetch>) => Tool;
  webMap: (...args: Parameters<typeof webMap>) => Tool;
  webCrawl: (...args: Parameters<typeof webCrawl>) => Tool;
};

const providerPackages = {
  'claude-agent-sdk': ['@anthropic-ai/claude-agent-sdk'],
  'google-adk': ['@google/adk'],
  'tanstack-ai': ['@tanstack/ai'],
  'openai-agents': ['@openai/agents'],
  langchain: ['@langchain/core', '@langchain/langgraph', 'langchain'],
  ai: ['ai'],
  mastra: ['@mastra/core'],
} as const;

const providerAliases: Record<string, Exclude<AgentProvider, 'auto' | 'langgraph' | 'vercel-ai'>> = {
  function: 'function', plain: 'function', callable: 'function',
  'openai-agents': 'openai-agents', openai_agents: 'openai-agents', openai: 'openai-agents',
  langchain: 'langchain', langgraph: 'langchain',
  ai: 'ai', 'vercel-ai': 'ai', vercel: 'ai',
  mastra: 'mastra',
  'claude-agent-sdk': 'claude-agent-sdk', 'claude-sdk': 'claude-agent-sdk',
  'google-adk': 'google-adk', adk: 'google-adk',
  'tanstack-ai': 'tanstack-ai', tanstack: 'tanstack-ai',
};

function declaredDependencies(start: string): string[] {
  for (let directory = start; ; directory = dirname(directory)) {
    if (!directory.split(/[\\/]/).includes('node_modules')) {
      try {
        const manifest = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8')) as Record<string, unknown>;
        return ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].flatMap((section) => {
          const values = manifest[section];
          return values && typeof values === 'object' ? Object.keys(values) : [];
        });
      } catch {
        // Continue toward the project root when this directory has no package manifest.
      }
    }
    if (dirname(directory) === directory) return [];
  }
}

function isResolvable(packageName: string): boolean {
  try {
    import.meta.resolve(packageName);
    return true;
  } catch {
    return false;
  }
}

function normalizeProvider(provider: string): Exclude<AgentProvider, 'auto' | 'langgraph' | 'vercel-ai'> {
  const normalized = provider.trim().toLowerCase().replaceAll('_', '-');
  const selected = providerAliases[normalized];
  if (!selected) {
    throw new TypeError(`Unknown agent provider '${provider}'. Supported providers: auto, function, openai-agents, langchain, ai, mastra, claude-agent-sdk, google-adk, tanstack-ai.`);
  }
  return selected;
}

export function detectAgentProvider(): Exclude<AgentProvider, 'auto' | 'langgraph' | 'vercel-ai'> {
  // The startup folder can differ from the project (process managers, Docker WORKDIR), so also read the project this package is installed in.
  const declared = new Set([...declaredDependencies(process.cwd()), ...declaredDependencies(dirname(fileURLToPath(import.meta.url)))]);
  const installed = Object.entries(providerPackages).filter(([, packages]) => packages.some(isResolvable));
  const used = installed.filter(([, packages]) => packages.some((packageName) => declared.has(packageName))).map(([provider]) => provider);
  if (used.length > 1) {
    throw new Error(`Multiple supported agent SDKs are installed (${used.join(', ')}). Pass provider explicitly.`);
  }
  if (used.length === 1) return used[0] as Exclude<AgentProvider, 'auto' | 'langgraph' | 'vercel-ai'>;
  if (!installed.length) return 'function';
  throw new Error(`Agent SDKs are installed (${installed.map(([provider]) => provider).join(', ')}) but not listed in this project's package.json. Pass provider explicitly; use 'function' for plain tools.`);
}

function selectProvider(provider: AgentProvider): Exclude<AgentProvider, 'auto' | 'langgraph' | 'vercel-ai'> {
  if (provider === 'auto') return detectAgentProvider();
  return normalizeProvider(provider);
}

type SearchAdapter = (searchTool: SearchTool<any>) => any;

async function loadAdapter(provider: Exclude<AgentProvider, 'auto' | 'langgraph' | 'vercel-ai'>): Promise<SearchAdapter> {
  switch (provider) {
    case 'function':
      return (searchTool) => searchTool;
    case 'openai-agents':
      return (await import('./openai.js')).toOpenAIAgentsTool;
    case 'langchain':
      return (await import('./langchain.js')).toLangChainTool;
    case 'ai':
      return (await import('./ai.js')).toAISDKTool;
    case 'mastra':
      return (await import('./mastra.js')).toMastraTool;
    case 'claude-agent-sdk':
      return (await import('./claude-agent-sdk.js')).toClaudeAgentSDKTool;
    case 'google-adk':
      return (await import('./google-adk.js')).toGoogleADKTool;
    case 'tanstack-ai':
      return (await import('./tanstack-ai.js')).toTanStackAITool;
  }
}

/** Pass an adapter such as `toOpenAIAgentsTool` instead of a provider name to get fully typed tools. */
export async function createSearchTools<Tool = any>(provider: AgentProvider | SearchToolAdapter<Tool> = 'auto'): Promise<BoundSearchTools<Tool>> {
  const adapt: SearchToolAdapter<Tool> = typeof provider === 'function' ? provider : await loadAdapter(selectProvider(provider));
  return {
    webSearch: (options) => adapt(webSearch(options)),
    newsSearch: (options) => adapt(newsSearch(options)),
    mapsSearch: (options) => adapt(mapsSearch(options)),
    imagesSearch: (options) => adapt(imagesSearch(options)),
    shoppingSearch: (options) => adapt(shoppingSearch(options)),
    videosSearch: (options) => adapt(videosSearch(options)),
    hotelsSearch: (options) => adapt(hotelsSearch(options)),
    flightsSearch: (options) => adapt(flightsSearch(options)),
    travelExploreSearch: (options) => adapt(travelExploreSearch(options)),
    webFetch: (options) => adapt(webFetch(options)),
    webMap: (options) => adapt(webMap(options)),
    webCrawl: (options) => adapt(webCrawl(options)),
  };
}

async function adapt<Input>(searchTool: SearchTool<Input>, provider: Exclude<AgentProvider, 'auto' | 'langgraph' | 'vercel-ai'>): Promise<any> {
  return (await loadAdapter(provider))(searchTool);
}

export async function toAgentTool<Input>(searchTool: SearchTool<Input>, provider: AgentProvider = 'auto'): Promise<any> {
  return adapt(searchTool, selectProvider(provider));
}

export async function toAgentTools(searchTools: readonly SearchTool<any>[], provider: AgentProvider = 'auto'): Promise<any[]> {
  const selected = selectProvider(provider);
  return Promise.all(searchTools.map((searchTool) => adapt(searchTool, selected)));
}