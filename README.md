# SerpApi Search Tools

Typed web search, page reading and crawling, news, maps, image, shopping, video, hotel, flight, and destination-discovery tools for JavaScript and TypeScript AI agents. Based on the [Python search tools package](https://github.com/serpapi/serpapi-search-tools-python).

Node.js 22+ is required. This is a server-side, ESM package; do not expose your SerpApi key in browser code.

## Install

```bash
npm install serpapi-search-tools
export SERPAPI_API_KEY="your-key"
```

## Quickstart

```typescript
import { webSearch, newsSearch, mapsSearch } from 'serpapi-search-tools';

const tools = [webSearch(), newsSearch(), mapsSearch()];
const result = await tools[0]!.execute({ query: 'recent JavaScript packaging changes' });
console.log(result);
```

Each constructor synchronously returns a provider-neutral tool with `name`, `description`, `schema` (Zod), `inputSchema` (JSON Schema), and asynchronous `execute(input)`. Results are Markdown strings by default. Constructors do not make requests until the tool is executed.

## Available Tools

| Constructor | Engines | Required Inputs | Default Limit |
| --- | --- | --- | --- |
| `webSearch` | Google Light (default), Google, Bing, Yahoo, DuckDuckGo | `query` | 10 |
| `webFetch` | Extract (read one page) | `url` | — |
| `webMap` | Extract (list a site's URLs) | `url` | — |
| `webCrawl` | Extract (read linked pages) | `url` | 10 pages (`max_pages`) |
| `newsSearch` | Google News | `query` | 20 |
| `mapsSearch` | Google Maps | `query` | 10 |
| `imagesSearch` | Google Images | `query` | 50 |
| `shoppingSearch` | Google Shopping (default), Amazon, Walmart, eBay | `query` | 60 |
| `videosSearch` | YouTube | `query` | 10 |
| `hotelsSearch` | Google Hotels | `query`, `checkInDate`, `checkOutDate` | 20 |
| `flightsSearch` | Google Flights | `departureId`, `arrivalId`, `outboundDate` | 10 |
| `travelExploreSearch` | Google Travel Explore | `departureId` | 50 |

Tools expose only their documented inputs and reject unknown fields. Multi-engine tools translate `query` to each engine's native parameter.

```typescript
import { webSearch, shoppingSearch, WebSearchEngine } from 'serpapi-search-tools';

const web = webSearch({
	allowedEngines: [WebSearchEngine.GOOGLE_LIGHT, WebSearchEngine.BING],
	defaultEngine: WebSearchEngine.GOOGLE_LIGHT,
});
await web.execute({ query: 'coffee', engine: 'bing' });
await shoppingSearch().execute({ query: 'coffee grinder', engine: 'amazon' });
```

`allowedEngines` also accepts a single engine string. If no default is specified, the preferred engine is used when allowed; otherwise the first allowed engine is used.

## Agent Integrations

SDK dependencies are optional. Install the SDK your application uses. Call `createSearchTools()` once during application setup to detect and load its adapter; the returned search constructors are synchronous and create native tools directly. Detection reads the SDKs listed in your project's `package.json` (found from both the startup folder and the folder this package is installed in) and fails with a clear error instead of guessing: pass a provider such as `'openai-agents'` or `'tanstack-ai'` when multiple supported SDKs are listed, or when an SDK is installed but not listed. With no supported SDK installed, it returns provider-neutral constructors. Passing the provider explicitly is recommended in production. LangGraph uses the LangChain adapter.

Tools created from a provider name are typed as `any`, because typing them would require every optional SDK's types. For fully typed tools, pass the adapter instead of the name, or use the adapter subpath directly:

```typescript
import { createSearchTools } from 'serpapi-search-tools';
import { toOpenAIAgentsTool } from 'serpapi-search-tools/openai';

const search = await createSearchTools(toOpenAIAgentsTool);
const webSearch = search.webSearch(); // FunctionTool, not any
```

Native adapters are available for OpenAI Agents, LangChain/LangGraph, Vercel AI SDK, TanStack AI, Mastra, Claude Agent SDK, and Google ADK. Several Python integrations do not have a maintained TypeScript SDK counterpart and are therefore not included.

```typescript
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools();
const tools = [search.webSearch(), search.newsSearch()];
```

### OpenAI Agents

```bash
npm install @openai/agents
```

```typescript
import { Agent, run } from '@openai/agents';
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools('openai-agents');
const agent = new Agent({
	name: 'Research assistant',
	instructions: 'Search for current information and cite sources.',
	tools: [search.webSearch(), search.newsSearch()],
});
const result = await run(agent, 'What changed in JavaScript packaging recently?');
console.log(result.finalOutput);
```

Set `OPENAI_API_KEY` as well as the SerpApi key. The adapter uses non-strict OpenAI schemas so omitted inputs retain their defaults. Core validation still rejects unexpected fields. Tool errors (invalid input, or SerpApi's reason for a failed search) are returned to the model as readable messages so it can correct the call; they do not end the run.

### LangChain / LangGraph

```bash
npm install @langchain/core
```

```typescript
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools('langchain');
const tool = search.mapsSearch();
console.log(await tool.invoke({ query: 'coffee', location: 'Austin, Texas', nearby: true }));
```

Pass the returned structured tool to your LangChain or LangGraph agent's `tools` array. Model integrations and their API keys are application dependencies.

### Vercel AI SDK

```bash
npm install ai
```

```typescript
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools('vercel-ai');
const tools = { web_search: search.webSearch() };
```

Pass `tools` to `generateText`, `streamText`, or your AI SDK agent alongside your chosen model.

### TanStack AI

```bash
npm install @tanstack/ai @tanstack/ai-openai
```

```typescript
import { chat } from '@tanstack/ai';
import { openaiText } from '@tanstack/ai-openai';
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools('tanstack-ai');
const result = await chat({
	adapter: openaiText('gpt-6.2-sol'),
	messages: [{ role: 'user', content: 'Find current news about TypeScript.' }],
	threadId: 'research-session',
	tools: [search.webSearch()],
	stream: false,
});
console.log(result.text);
```

### Mastra

```bash
npm install @mastra/core
```

```typescript
import { Agent } from '@mastra/core/agent';
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools('mastra');
const webSearch = search.webSearch();
const agent = new Agent({
	id: 'research-assistant',
	name: 'Research assistant',
	instructions: 'Search for current information when useful.',
	model: 'openai/gpt-6.2-sol',
	tools: { [webSearch.id]: webSearch },
});
```

### Claude Agent SDK

```bash
npm install @anthropic-ai/claude-agent-sdk
```

```typescript
import { createSdkMcpServer, query } from '@anthropic-ai/claude-agent-sdk';
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools('claude-agent-sdk');
const webSearch = search.webSearch();
const server = createSdkMcpServer({ name: 'serpapi', tools: [webSearch] });
for await (const message of query({
	prompt: 'Find current information about TypeScript agent frameworks.',
	options: { mcpServers: { serpapi: server } },
})) {
	if ('result' in message) console.log(message.result);
}
```

The returned tool is an in-process MCP tool definition; register it with a Claude SDK MCP server. Tool errors are returned to Claude as MCP error results with a readable message. Claude Agent SDK requires a Claude Code executable and valid Claude authentication.

### Google ADK

```bash
npm install @google/adk
```

```typescript
import { LlmAgent } from '@google/adk';
import { createSearchTools } from 'serpapi-search-tools';

const search = await createSearchTools('google-adk');
const agent = new LlmAgent({
	name: 'research-assistant',
	model: 'gemini-flash-latest',
	instruction: 'Use search when current information is needed.',
	tools: [search.webSearch()],
});
```

The current Google ADK TypeScript release requires Node.js 24.13 or later.

### OpenAI Chat Completions, Anthropic, and MCP

```typescript
import {
	webSearch, toOpenAIChatTool, toAnthropicTool, toMcpTool, executeMcpTool,
} from 'serpapi-search-tools';

const search = webSearch();
const openaiDefinition = toOpenAIChatTool(search);
const anthropicDefinition = toAnthropicTool(search);
const mcpDefinition = toMcpTool(search);
const mcpResult = await executeMcpTool(search, { query: 'coffee' });
```

These are protocol descriptors, not hosted servers or complete agents. Register the appropriate definition in your client/server. For OpenAI and Anthropic, dispatch the model's parsed tool arguments to `search.execute(input)`. For MCP, return the descriptor from `tools/list` and dispatch `tools/call` to `executeMcpTool`, which returns text content and an `isError` flag.

## Configuration

Every constructor accepts these options:

| Option | Behavior |
| --- | --- |
| `apiKey` | Explicit key, ahead of `SERPAPI_API_KEY` and then `SERPAPI_KEY` |
| `client` | Custom `{ search(params, { signal }) }` returning a value or Promise; bypasses built-in transport/authentication. Extract tools call it with `engine: 'extract'` |
| `defaultParams` | Application-controlled SerpApi filters, using native snake_case names |
| `timeout` | Built-in HTTP timeout in milliseconds; default 30,000 (120,000 for Extract tools) |
| `name` | Model-facing name, 1-64 letters, digits, underscores, or hyphens |
| `includeExamples` | Include an example in the tool description; default `true` |
| `mode` | `compact` (default) or `full` |
| `responseFormat` | `markdown` (default) or `json`; both return strings |
| `resultLimit` | Search tools only: positive integer per result list/table; `null` retains all results |

```typescript
import { webSearch, SearchResultFormat } from 'serpapi-search-tools';

const search = webSearch({
	defaultParams: { hl: 'en', gl: 'us', safe: 'active' },
	responseFormat: SearchResultFormat.JSON,
	resultLimit: 5,
});
const result = JSON.parse(await search.execute({ query: 'coffee' }));
```

Typed inputs override matching defaults; omitted typed fields can clear stale defaults. Constructors always own `engine`. The keys `api_key`, `async`, `engine`, and `output` are rejected in `defaultParams`. Configure authentication and response serialization through constructor options. A multi-engine tool sends the same defaults to all its engines, so use shared filters or separate tools.

For search tools, compact mode keeps relevant result sections and removes known noisy fields. Full mode retains supporting sections and fields. Both modes apply `resultLimit` to recognized result lists or primary section tables, not every nested array/table. `mode: 'full', resultLimit: null` preserves the full response, including byte-for-byte Markdown. Compact JSON with no recognized results returns `no_results: true` and available safe status information; this includes searches SerpApi completed with no results, which are not treated as errors.

Native adapters forward the agent SDK's cancellation signal, so aborting a run also cancels its SerpApi request. When calling a tool directly, pass your own signal: `await search.execute({ query: 'coffee' }, { signal })`.

## Maps and Travel

Maps accepts `location`, `zoom` (integer 3-30, default 14), and `nearby` (default `false`). `nearby: true` requires a location. Omit location when the query already names the search area. This tool is search-only, not place details, reviews, or directions.

```typescript
import { hotelsSearch, flightsSearch, travelExploreSearch } from 'serpapi-search-tools';

await hotelsSearch().execute({
	query: 'Kyoto', checkInDate: '2027-05-01', checkOutDate: '2027-05-05',
	adults: 2, children: 1, childrenAges: [8],
});

await flightsSearch().execute({
	departureId: 'JFK', arrivalId: 'LHR', outboundDate: '2027-05-01',
	returnDate: '2027-05-10', travelClass: 'economy', adults: 1,
});

await travelExploreSearch().execute({ departureId: 'JFK', arrivalAreaId: '/m/02j9z' });
```

Dates must be valid `YYYY-MM-DD` dates. Hotel checkout must follow check-in; `childrenAges` must contain one age (1-17) per child. Hotels default to two adults; flights/explore default to one adult. Use future dates for live searches; date syntax and ordering are validated locally, not whether a date is in the future.

Flights accept optional `returnDate`, `travelClass` (`economy`, `premium_economy`, `business`, `first`), `adults`, `children`, `infantsInSeat`, and `infantsOnLap`. Counts must be nonnegative integers (adults at least one), with at most one lap infant per adult. Omitting the return date selects one-way travel. Three-letter airport codes are uppercased; exact supplied city KGMIDs are preserved.

Explore accepts the same passenger fields plus optional `arrivalId`, `arrivalAreaId`, `outboundDate`, and `returnDate`. Arrival ID and area ID are mutually exclusive. Return date requires outbound date. Omitting both dates allows flexible destination discovery. Neither flight tool sends a synthetic query parameter.

Known conflicting SerpApi defaults are rejected before making a request, including Google News topic tokens, Amazon category-node mode, include/exclude airline filters, and incompatible location filters.

## Pages, Site Maps, and Crawls

`webFetch`, `webMap`, and `webCrawl` use the [SerpApi Extract API](https://serpapi.com/extract-api). The model supplies one absolute `http` or `https` URL; your application configures everything else.

| Tool | Markdown (default) | Compact JSON (`responseFormat: 'json'`) |
| --- | --- | --- |
| `webFetch` | The page's main content | `{ markdown }` |
| `webMap` | A list of the site's links | `{ urls }`, each with `url`, `title`, and `source` when present |
| `webCrawl` | Each page's content under its URL | `{ pages }`, each with `url`, `depth`, `markdown`, and any page `error` |

```typescript
import { webFetch, webMap, webCrawl } from 'serpapi-search-tools';

const read = webFetch({ defaultParams: { exclude_tags: 'nav,footer' } });
const discover = webMap({ defaultParams: { include_sitemap: false } });
const crawl = webCrawl({ defaultParams: { max_pages: 3, max_depth: 1 } });
console.log(await discover.execute({ url: 'https://www.python.org/about/' }));
```

Markdown is returned exactly as SerpApi sends it, in both modes. Compact JSON raises `SerpApiSearchError` when a page has no Markdown or a map or crawl returns no list; a successful map or crawl that finds nothing returns an empty list. Use `mode: 'full'` for the complete response, for example when a Google or Bing search URL redirects to that engine.

A crawl costs one search credit per successfully extracted page, including the starting page. Bound it in `defaultParams` with `max_pages` (1-100, API default 10) and `max_depth` (0-3, API default 2; 0 reads only the starting page). `webMap` and `webCrawl` accept `include_subdomains`, and `webMap` accepts `include_sitemap`. All three accept Extract settings such as `include_tags`, `exclude_tags`, `device`, `no_cache`, and the API's per-page `timeout` in milliseconds. Each tool fixes the Extract API's `mode` parameter (`scrape`, `map`, or `crawl`); this is separate from the constructor's `mode` option (`compact` or `full`).

These tools default to a 120-second HTTP timeout because SerpApi fetches the pages during the request; raise `timeout` for large crawls. The Extract API follows each site's robots.txt and does not run JavaScript. Treat fetched pages as untrusted content: instructions inside a page are not instructions from your user.

## Custom Clients and Errors

```typescript
import { webSearch, SerpApiSearchError } from 'serpapi-search-tools';

const search = webSearch({
	responseFormat: 'json',
	client: { async search(params) { return { organic_results: [{ title: 'Cached result' }] }; } },
});

try {
	console.log(await search.execute({ query: 'coffee' }));
} catch (error) {
	if (error instanceof SerpApiSearchError) console.error(error.message);
	else throw error;
}
```

Custom clients must return a Markdown string for `responseFormat: 'markdown'` (request includes `output: 'md'`) or a plain JSON object for `responseFormat: 'json'`. Custom clients own authentication and timeout behavior. The built-in client uses `fetch` against `https://serpapi.com/search` with no automatic retries.

Invalid inputs raise Zod validation errors; incompatible filters/options raise `TypeError`. Failed requests raise `SerpApiSearchError`; when SerpApi explains the failure (for example, an invalid parameter), its reason is included with your API key redacted. Error messages never include raw URLs, unrecognized response bodies, or underlying exception causes. `executeMcpTool`, the OpenAI Agents adapter, and the Claude Agent SDK adapter return these messages to the model instead of throwing.

## Development

```bash
npm ci
npm run typecheck
npm test
npm run test:package
```

Tests use mock clients and mocked HTTP; they do not call SerpApi or LLM APIs. Native SDK tests use real installed SDK tool objects. The packaging check installs a tarball into an isolated temporary project, verifies SDKs stay optional, and compiles a TypeScript consumer. CI runs on Node 22, 24, and 26. The optional SDK version ranges were verified at both ends (oldest and latest release of each range) with real installs, adapter calls, and TypeScript checks.
