import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RunContext } from '@openai/agents';
import { webFetch, webMap, webCrawl, webSearch, createSearchTools, executeMcpTool, SerpApiSearchError } from '../dist/index.js';
import { toOpenAIAgentsTool } from '../dist/openai.js';

const page = '---\ntitle: Page frontmatter\n---\n\n# Café 東京\n\n## Error\n\nThis heading is page content.\n\n| A | B |\n| - | - |\n| 1 | 2 |\n';
const payload = {
  search_metadata: { status: 'Success' }, page_information: { title: 'Café 東京' },
  markdown: page, inline_links: [{ link: 'https://example.com/next' }],
};

function capture(factory, options = {}, respond = (params) => (params.output === 'md' ? page : structuredClone(payload))) {
  const requests = [];
  const tool = factory({ ...options, client: { search(params) { requests.push(params); return respond(params); } } });
  return { tool, requests };
}

test('webFetch returns Markdown unchanged in both modes and sends only Extract parameters', async () => {
  for (const mode of ['compact', 'full']) {
    const { tool, requests } = capture(webFetch, { mode });
    assert.equal(await tool.execute({ url: 'https://example.com' }), page);
    assert.deepEqual(requests, [{ engine: 'extract', url: 'https://example.com', mode: 'scrape', output: 'md' }]);
  }
  for (const text of ['', ' \n']) {
    assert.equal(await capture(webFetch, {}, () => text).tool.execute({ url: 'https://example.com' }), text);
  }
});

test('compact JSON requests and returns only page Markdown; full JSON keeps the response and the defaults', async () => {
  const defaults = { include_tags: 'main', include_markdown: false, json_restrictor: 'page_information' };
  const compact = capture(webFetch, { responseFormat: 'json', defaultParams: defaults });
  const full = capture(webFetch, { responseFormat: 'json', mode: 'full', defaultParams: defaults });
  defaults.include_tags = 'article';
  const result = await compact.tool.execute({ url: 'https://example.com/a?b=1#c' });
  assert.deepEqual(JSON.parse(result), { markdown: page });
  assert.ok(result.includes('Café 東京'));
  assert.deepEqual(compact.requests[0], {
    include_tags: 'main', include_markdown: true, json_restrictor: 'markdown,error',
    engine: 'extract', url: 'https://example.com/a?b=1#c', mode: 'scrape',
  });
  assert.deepEqual(JSON.parse(await full.tool.execute({ url: 'https://example.com' })), payload);
  assert.deepEqual(full.requests[0], {
    include_tags: 'main', include_markdown: false, json_restrictor: 'page_information',
    engine: 'extract', url: 'https://example.com', mode: 'scrape',
  });
});

test('webMap and webCrawl select their operation and keep only the listed fields in compact JSON', async () => {
  for (const [factory, operation, key, settings, items, kept, restrictor] of [
    [webMap, 'map', 'urls', { include_sitemap: false },
      [{ url: 'https://example.com/a', source: 'sitemap', serpapi_extract_link: 'internal' }],
      [{ url: 'https://example.com/a', source: 'sitemap' }],
      'urls[].{url,title,source},error,search_parameters.engine,search_metadata.status'],
    [webCrawl, 'crawl', 'pages', { max_pages: 2, max_depth: 1 },
      [{ url: 'https://example.com/', depth: 0, markdown: 'Café', page_information: {} }, { url: 'https://example.com/b', depth: 1, error: 'Page unavailable' }],
      [{ url: 'https://example.com/', depth: 0, markdown: 'Café' }, { url: 'https://example.com/b', depth: 1, error: 'Page unavailable' }],
      'pages[].{url,depth,markdown,error},error,search_parameters.engine,search_metadata.status'],
  ]) {
    const response = { search_metadata: { status: 'Success' }, [key]: items };
    const expected = { ...settings, engine: 'extract', url: 'https://example.com/', mode: operation };
    const markdown = capture(factory, { defaultParams: settings }, () => '# Links\n');
    assert.equal(await markdown.tool.execute({ url: 'https://example.com/' }), '# Links\n');
    assert.deepEqual(markdown.requests[0], { ...expected, output: 'md' });
    const compact = capture(factory, { defaultParams: settings, responseFormat: 'json' }, () => structuredClone(response));
    assert.deepEqual(JSON.parse(await compact.tool.execute({ url: 'https://example.com/' })), { [key]: kept });
    assert.deepEqual(compact.requests[0], { ...expected, json_restrictor: restrictor, ...(operation === 'crawl' ? { include_markdown: true } : {}) });
    const full = capture(factory, { defaultParams: settings, responseFormat: 'json', mode: 'full' }, () => structuredClone(response));
    assert.deepEqual(JSON.parse(await full.tool.execute({ url: 'https://example.com/' })), response);
    assert.deepEqual(full.requests[0], expected);
  }
});

test('compact JSON accepts empty maps and crawls but rejects missing, redirected, or malformed content', async () => {
  for (const [factory, key] of [[webMap, 'urls'], [webCrawl, 'pages']]) {
    let response = { [key]: [] };
    const { tool } = capture(factory, { responseFormat: 'json' }, () => response);
    assert.deepEqual(JSON.parse(await tool.execute({ url: 'https://example.com' })), { [key]: [] });
    response = { search_metadata: { status: 'Success' }, search_parameters: { engine: 'extract' } };
    assert.deepEqual(JSON.parse(await tool.execute({ url: 'https://example.com' })), { [key]: [] });
    response = { search_metadata: { status: 'Success' }, search_parameters: { engine: 'google' }, organic_results: [{ title: 'Coffee' }] };
    await assert.rejects(tool.execute({ url: 'https://www.google.com/search?q=coffee' }), /redirected engine/);
    const full = capture(factory, { responseFormat: 'json', mode: 'full' }, () => response);
    assert.deepEqual(JSON.parse(await full.tool.execute({ url: 'https://www.google.com/search?q=coffee' })), response);
    response = { [key]: ['not an object'] };
    await assert.rejects(tool.execute({ url: 'https://example.com' }), /Expected an object/);
  }
  for (const response of [{}, { markdown: null }, { markdown: ' ' }, { organic_results: [{ title: 'Routed to search' }] }]) {
    const { tool } = capture(webFetch, { responseFormat: 'json' }, () => response);
    await assert.rejects(tool.execute({ url: 'https://example.com' }), (error) => error instanceof SerpApiSearchError && /no markdown/.test(error.message));
  }
});

test('Extract errors fail in every format and never expose the API key', async (context) => {
  const mocked = context.mock.method(globalThis, 'fetch', async () => Response.json({ search_metadata: { status: 'Success' }, error: 'Blocked for key test-secret.' }));
  for (const mode of ['compact', 'full']) {
    await assert.rejects(webFetch({ apiKey: 'test-secret', responseFormat: 'json', mode }).execute({ url: 'https://example.com' }),
      { message: 'SerpApi extraction failed: Blocked for key [redacted].' });
  }
  mocked.mock.mockImplementation(async () => new Response('## Error\n\nURL is disallowed by robots.txt.\n', { status: 400 }));
  await assert.rejects(webCrawl({ apiKey: 'test-secret' }).execute({ url: 'https://example.com' }),
    { message: 'SerpApi request failed (HTTP 400): URL is disallowed by robots.txt.' });
});

test('the built-in transport sends Extract parameters and allows 120 seconds by default', async (context) => {
  const timeout = AbortSignal.timeout;
  const timeouts = [];
  context.mock.method(AbortSignal, 'timeout', (milliseconds) => { timeouts.push(milliseconds); return timeout.call(AbortSignal, milliseconds); });
  let received;
  context.mock.method(globalThis, 'fetch', async (url) => { received = url; return new Response('# Page\n'); });
  assert.equal(await webFetch({ apiKey: 'test-secret' }).execute({ url: 'https://example.com/a?b=1' }), '# Page\n');
  assert.deepEqual(Object.fromEntries(received.searchParams), {
    engine: 'extract', url: 'https://example.com/a?b=1', mode: 'scrape', output: 'md', api_key: 'test-secret',
  });
  await webCrawl({ apiKey: 'test-secret', timeout: 300_000, defaultParams: { max_pages: 3 } }).execute({ url: 'https://example.com' });
  assert.equal(received.searchParams.get('max_pages'), '3');
  await webSearch({ apiKey: 'test-secret' }).execute({ query: 'coffee' });
  assert.deepEqual(timeouts, [120_000, 300_000, 30_000]);
});

test('invalid URLs never reach the client', async () => {
  const { tool, requests } = capture(webFetch);
  for (const url of ['', '  ', 'example.com', 'ftp://example.com', 'https:///path', 'https://[bad', 'https://exa mple.com', 'https://example.com/\npath', 'http://', 'javascript:alert(1)']) {
    await assert.rejects(tool.execute({ url }), /url must be an absolute http\(s\) URL without whitespace/, url);
  }
  for (const input of [{}, { url: 123 }, { url: null }, { url: 'https://example.com', extra: true }]) await assert.rejects(tool.execute(input));
  assert.equal(requests.length, 0);
  await tool.execute({ url: ' HTTPS://Example.com/a?b=1#c ' });
  assert.equal(requests[0].url, 'HTTPS://Example.com/a?b=1#c');
});

test('constructors reject a different Extract mode and out-of-range crawl limits', () => {
  for (const [factory, defaultParams, pattern] of [
    [webFetch, { mode: 'crawl' }, /web_fetch supports only mode='scrape'/],
    [webFetch, { mode: 'map' }, /web_fetch supports only mode='scrape'/],
    [webMap, { mode: 'crawl' }, /web_map supports only mode='map'/],
    [webCrawl, { mode: 'map' }, /web_crawl supports only mode='crawl'/],
    [webCrawl, { max_pages: 0 }, /max_pages must be an integer from 1 to 100/],
    [webCrawl, { max_pages: 101 }, /max_pages/],
    [webCrawl, { max_pages: true }, /max_pages/],
    [webCrawl, { max_pages: '3' }, /max_pages/],
    [webCrawl, { max_depth: 4 }, /max_depth must be an integer from 0 to 3/],
    [webCrawl, { max_depth: -1 }, /max_depth/],
    [webCrawl, { max_depth: 1.5 }, /max_depth/],
    [webFetch, { engine: 'google' }, /transport-controlled/],
  ]) {
    assert.throws(() => factory({ defaultParams }), pattern);
  }
  webCrawl({ defaultParams: { mode: 'crawl', max_pages: 100, max_depth: 0 } });
  webFetch({ defaultParams: { mode: 'scrape' } });
});

test('Extract tools expose one url input and work through createSearchTools, agent adapters, and MCP', async () => {
  for (const [factory, name] of [[webFetch, 'web_fetch'], [webMap, 'web_map'], [webCrawl, 'web_crawl']]) {
    const tool = factory();
    assert.equal(tool.name, name);
    assert.deepEqual(tool.inputSchema.required, ['url']);
    assert.deepEqual(Object.keys(tool.inputSchema.properties), ['url']);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.description.endsWith("Example: url='https://example.com'."));
    assert.ok(!factory({ includeExamples: false }).description.includes('Example:'));
  }
  const search = await createSearchTools(toOpenAIAgentsTool);
  const agentTool = search.webFetch({ name: 'read_page', client: { search: () => page } });
  assert.equal(agentTool.name, 'read_page');
  assert.equal(await agentTool.invoke(new RunContext(), JSON.stringify({ url: 'https://example.com' })), page);
  assert.match(await agentTool.invoke(new RunContext(), JSON.stringify({ url: 'example.com' })), /^Invalid search input:[\s\S]*at url/);
  const failure = await executeMcpTool(webCrawl({ client: { search() { throw new Error('secret'); } } }), { url: 'https://example.com' });
  assert.deepEqual(failure, { content: [{ type: 'text', text: 'Custom search client request failed.' }], isError: true });
  const controller = new AbortController();
  let signal;
  await webMap({ client: { search(_params, callOptions) { signal = callOptions?.signal; return '# Links\n'; } } })
    .execute({ url: 'https://example.com' }, { signal: controller.signal });
  assert.equal(signal, controller.signal);
});
