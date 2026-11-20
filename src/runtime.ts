import { formatJson, formatMarkdown } from './results.js';

export type SearchParams = Record<string, unknown>;
export type ExtractOperation = 'scrape' | 'map' | 'crawl';

// Fields compact JSON keeps for each map URL or crawled page.
const extractLists = {
  map: ['urls', ['url', 'title', 'source']],
  crawl: ['pages', ['url', 'depth', 'markdown', 'error']],
} as const;

export interface SearchCallOptions {
  /** Cancels the request, for example when the agent run is aborted. */
  signal?: AbortSignal | undefined;
}

export interface SearchClient {
  search(params: SearchParams, options?: SearchCallOptions): unknown | Promise<unknown>;
}

export interface SearchOptions {
  apiKey?: string;
  client?: SearchClient;
  defaultParams?: SearchParams;
  /** Request timeout in milliseconds. Defaults to 30 seconds, or 120 seconds for the Extract tools. */
  timeout?: number;
  mode?: 'compact' | 'full';
  responseFormat?: 'markdown' | 'json';
  resultLimit?: number | null;
}

export class SerpApiSearchError extends Error {
  override name = 'SerpApiSearchError';
}

// SerpApi explains failures in a JSON `error` field or a Markdown "## Error" section; agents need that reason to self-correct.
function errorReason(body: unknown, secret: string | undefined): string {
  let reason: unknown;
  if (typeof body === 'string') {
    try {
      reason = (JSON.parse(body) as SearchParams).error;
    } catch {
      reason = body.match(/^## Error\s*\n+(.+)/m)?.[1];
    }
  } else if (body && typeof body === 'object') {
    reason = (body as SearchParams).error;
  }
  if (typeof reason !== 'string' || !reason.trim()) return '';
  const text = reason.trim().slice(0, 300);
  return `: ${secret ? text.replaceAll(secret, '[redacted]') : text}`;
}

export class SearchRuntime {
  readonly options: SearchOptions;

  constructor(options: SearchOptions = {}) {
    this.options = { ...options, defaultParams: structuredClone(options.defaultParams ?? {}) };
    for (const key of ['api_key', 'async', 'engine', 'output']) {
      if (Object.hasOwn(this.options.defaultParams!, key)) {
        throw new TypeError(`defaultParams cannot set transport-controlled parameter: ${key}.`);
      }
    }
    if (options.mode !== undefined && !['compact', 'full'].includes(options.mode)) {
      throw new TypeError('mode must be compact or full.');
    }
    if (options.responseFormat !== undefined && !['markdown', 'json'].includes(options.responseFormat)) {
      throw new TypeError('responseFormat must be markdown or json.');
    }
    if (options.resultLimit !== undefined && options.resultLimit !== null &&
        (!Number.isInteger(options.resultLimit) || options.resultLimit < 1)) {
      throw new TypeError('resultLimit must be a positive integer or null.');
    }
    if (options.timeout !== undefined && (!Number.isFinite(options.timeout) || options.timeout <= 0)) {
      throw new TypeError('timeout must be a positive number of milliseconds.');
    }
  }

  async execute(engine: string, typedParams: SearchParams, validate?: (params: SearchParams) => void, callOptions?: SearchCallOptions): Promise<string> {
    const params = structuredClone(this.options.defaultParams ?? {});
    for (const [key, value] of Object.entries(typedParams)) {
      if (value === undefined || value === null) delete params[key];
      else params[key] = value;
    }
    params.engine = engine;
    validate?.(params);
    if ((this.options.responseFormat ?? 'markdown') === 'markdown') params.output = 'md';
    const apiKey = this.apiKey();
    const result = await this.request(params, apiKey, callOptions);
    const compact = this.options.mode !== 'full';
    const limit = this.options.resultLimit === undefined ? 10 : this.options.resultLimit;
    if (typeof result === 'string') return formatMarkdown(result, engine, compact, limit);
    // SerpApi reports empty searches as `error` with a Success status; real failures never have that status.
    const metadata = result.search_metadata as SearchParams | undefined;
    if (result.error && metadata?.status !== 'Success') {
      throw new SerpApiSearchError(`SerpApi returned a search error${errorReason(result, apiKey) || '.'}`);
    }
    return formatJson(result, engine, compact, limit);
  }

  /** Runs one Extract API request: `scrape` reads a page, `map` lists a site's URLs, and `crawl` reads linked pages. */
  async extract(operation: ExtractOperation, url: string, callOptions?: SearchCallOptions): Promise<string> {
    const params: SearchParams = { ...structuredClone(this.options.defaultParams ?? {}), engine: 'extract', url, mode: operation };
    const markdown = (this.options.responseFormat ?? 'markdown') === 'markdown';
    const compact = !markdown && this.options.mode !== 'full';
    if (markdown) params.output = 'md';
    if (compact) {
      // Ask SerpApi for only the fields compact JSON keeps.
      if (operation !== 'map') params.include_markdown = true;
      params.json_restrictor = operation === 'scrape' ? 'markdown,error'
        : `${extractLists[operation][0]}[].{${extractLists[operation][1].join(',')}},error,search_parameters.engine,search_metadata.status`;
    }
    const apiKey = this.apiKey();
    const result = await this.request(params, apiKey, callOptions);
    if (typeof result === 'string') return result;
    if (result.error) throw new SerpApiSearchError(`SerpApi extraction failed${errorReason(result, apiKey) || '.'}`);
    return JSON.stringify(compact ? compactExtract(result, operation) : result);
  }

  private apiKey(): string | undefined {
    return this.options.apiKey ?? process.env.SERPAPI_API_KEY ?? process.env.SERPAPI_KEY;
  }

  // Returns Markdown text when `params.output` is 'md', otherwise a JSON object.
  private async request(params: SearchParams, apiKey: string | undefined, callOptions?: SearchCallOptions): Promise<string | SearchParams> {
    const markdown = params.output === 'md';
    const callerSignal = callOptions?.signal;
    let result: unknown;
    if (this.options.client) {
      try {
        result = await this.options.client.search(params, { signal: callerSignal });
      } catch {
        throw new SerpApiSearchError('Custom search client request failed.');
      }
    } else {
      if (!apiKey?.trim()) throw new SerpApiSearchError('Set SERPAPI_API_KEY or supply apiKey.');
      const url = new URL('https://serpapi.com/search');
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
      }
      url.searchParams.set('api_key', apiKey);
      const timeout = AbortSignal.timeout(this.options.timeout ?? 30_000);
      try {
        const response = await fetch(url, { signal: callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout });
        if (!response.ok) {
          const body = await response.text().catch(() => '');
          throw new SerpApiSearchError(`SerpApi request failed (HTTP ${response.status})${errorReason(body, apiKey) || '.'}`);
        }
        result = markdown ? await response.text() : await response.json();
      } catch (error) {
        if (error instanceof SerpApiSearchError) throw error;
        if (callerSignal?.aborted) throw new SerpApiSearchError('SerpApi request was cancelled.');
        throw new SerpApiSearchError('SerpApi request failed or timed out.');
      }
    }
    if (markdown) {
      if (typeof result !== 'string') throw new TypeError('Search client must return a string for Markdown output.');
      return result;
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new TypeError('Search client must return an object for JSON output.');
    }
    return result as SearchParams;
  }
}

function compactExtract(result: SearchParams, operation: ExtractOperation): SearchParams {
  if (operation === 'scrape') {
    if (typeof result.markdown !== 'string' || !result.markdown.trim()) {
      throw new SerpApiSearchError('SerpApi extraction returned no markdown. The page may have no extractable content or use a dedicated search engine.');
    }
    return { markdown: result.markdown };
  }
  const [key, fields] = extractLists[operation];
  const parameters = result.search_parameters as SearchParams | undefined;
  const metadata = result.search_metadata as SearchParams | undefined;
  // A successful map or crawl that finds nothing omits its list.
  if (!Object.hasOwn(result, key) && parameters?.engine === 'extract' && metadata?.status === 'Success') return { [key]: [] };
  const items = result[key];
  if (!Array.isArray(items)) {
    throw new SerpApiSearchError(`Expected a list of ${key} from Extract ${operation}. Use full JSON to inspect the response; it may be malformed or from a redirected engine.`);
  }
  return {
    [key]: items.map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new SerpApiSearchError(`Expected an object in Extract ${operation}'s ${key} list.`);
      }
      return Object.fromEntries(fields.filter((field) => Object.hasOwn(item, field)).map((field) => [field, (item as SearchParams)[field]]));
    }),
  };
}