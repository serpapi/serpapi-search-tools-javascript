import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SearchRuntime, SerpApiSearchError } from '../dist/index.js';

test('runtime owns transport options and typed inputs override defaults', async () => {
  for (const key of ['api_key', 'async', 'engine', 'output']) {
    assert.throws(() => new SearchRuntime({ defaultParams: { [key]: 'bad' } }), /transport-controlled/);
  }
  let received;
  const runtime = new SearchRuntime({
    defaultParams: { q: 'default', hl: 'en', children_ages: '5' },
    client: { search(params) { received = params; return '# Results'; } },
  });
  assert.equal(await runtime.execute('google_light', { q: 'coffee', children_ages: null }), '# Results');
  assert.deepEqual(received, { q: 'coffee', hl: 'en', engine: 'google_light', output: 'md' });
});

test('custom client errors are sanitized', async () => {
  const runtime = new SearchRuntime({ client: { search() { throw new Error('secret-api-key'); } } });
  await assert.rejects(runtime.execute('google', { q: 'coffee' }), (error) => {
    assert.ok(error instanceof SerpApiSearchError);
    assert.equal(error.message, 'Custom search client request failed.');
    assert.equal(error.cause, undefined);
    return true;
  });
});

test('built-in transport sends authentication, defaults, format, and a timeout signal', async (context) => {
  let received;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    received = { url, options };
    return new Response('## Organic Results\n\nResult', { status: 200 });
  });
  const runtime = new SearchRuntime({ apiKey: 'test-secret', timeout: 5000, defaultParams: { hl: 'en', safe: true } });
  const result = await runtime.execute('google_light', { q: 'coffee & tea' });
  assert.ok(result.includes('Result'));
  assert.equal(received.url.origin, 'https://serpapi.com');
  assert.equal(received.url.pathname, '/search');
  assert.equal(received.url.searchParams.get('api_key'), 'test-secret');
  assert.equal(received.url.searchParams.get('q'), 'coffee & tea');
  assert.equal(received.url.searchParams.get('hl'), 'en');
  assert.equal(received.url.searchParams.get('safe'), 'true');
  assert.equal(received.url.searchParams.get('output'), 'md');
  assert.ok(received.options.signal instanceof AbortSignal);
});

test('built-in JSON transport parses payloads and omits Markdown output selection', async (context) => {
  context.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url.searchParams.has('output'), false);
    return Response.json({ organic_results: [{ title: 'Coffee' }] });
  });
  const runtime = new SearchRuntime({ apiKey: 'test-secret', responseFormat: 'json' });
  assert.deepEqual(JSON.parse(await runtime.execute('google_light', { q: 'coffee' })), { organic_results: [{ title: 'Coffee' }] });
});

test('transport errors never expose API keys, URLs, raw response bodies, or causes', async (context) => {
  const mocked = context.mock.method(globalThis, 'fetch', async () => {
    throw new Error('https://serpapi.com/search?api_key=test-secret');
  });
  const runtime = new SearchRuntime({ apiKey: 'test-secret' });
  await assert.rejects(runtime.execute('google', { q: 'coffee' }), (error) => {
    assert.ok(error instanceof SerpApiSearchError);
    assert.equal(error.message, 'SerpApi request failed or timed out.');
    assert.equal(error.cause, undefined);
    return true;
  });
  mocked.mock.mockImplementation(async () => new Response('test-secret', { status: 401 }));
  await assert.rejects(runtime.execute('google', { q: 'coffee' }), { message: 'SerpApi request failed (HTTP 401).' });
  mocked.mock.mockImplementation(async () => Response.json({ error: 'Invalid key test-secret' }, { status: 401 }));
  await assert.rejects(runtime.execute('google', { q: 'coffee' }), { message: 'SerpApi request failed (HTTP 401): Invalid key [redacted]' });
  mocked.mock.mockImplementation(async () => Response.json({ error: 'test-secret' }));
  await assert.rejects(new SearchRuntime({ apiKey: 'test-secret', responseFormat: 'json' }).execute('google', { q: 'coffee' }), { message: 'SerpApi returned a search error: [redacted]' });
});

test('SerpApi failure reasons reach the caller so agents can correct their input', async (context) => {
  const mocked = context.mock.method(globalThis, 'fetch', async () => Response.json({ error: "outbound_date can't be in the past." }, { status: 400 }));
  const runtime = new SearchRuntime({ apiKey: 'test-secret' });
  await assert.rejects(runtime.execute('google_flights', {}), { message: "SerpApi request failed (HTTP 400): outbound_date can't be in the past." });
  mocked.mock.mockImplementation(async () => new Response('## Error\n\nUnsupported `xx` location.\n', { status: 400 }));
  await assert.rejects(runtime.execute('google', { q: 'coffee' }), { message: 'SerpApi request failed (HTTP 400): Unsupported `xx` location.' });
  mocked.mock.mockImplementation(async () => Response.json({ error: 'x'.repeat(1000) }, { status: 400 }));
  await assert.rejects(runtime.execute('google', { q: 'coffee' }), (error) => error.message.length < 360);
});

test('a cancelled caller signal aborts the request and is reported as cancelled', async (context) => {
  let fetchSignal;
  context.mock.method(globalThis, 'fetch', (_url, init) => {
    fetchSignal = init.signal;
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  });
  const controller = new AbortController();
  const pending = new SearchRuntime({ apiKey: 'test-secret' }).execute('google', { q: 'coffee' }, undefined, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { message: 'SerpApi request was cancelled.' });
  assert.equal(fetchSignal.aborted, true);
});

test('JSON empty searches return no_results while key, quota, and other errors still throw', async (context) => {
  const mocked = context.mock.method(globalThis, 'fetch', async () => Response.json({
    search_metadata: { status: 'Success' },
    search_information: { organic_results_state: 'Fully empty' },
    error: "Google hasn't returned any results for this query.",
  }));
  const runtime = new SearchRuntime({ apiKey: 'test-secret', responseFormat: 'json' });
  assert.deepEqual(JSON.parse(await runtime.execute('google', { q: 'zzzz' })), {
    search_information: { organic_results_state: 'Fully empty' }, search_metadata: { status: 'Success' }, no_results: true,
  });
  for (const status of [401, 429, 400]) {
    mocked.mock.mockImplementation(async () => Response.json({ error: 'Invalid API key.' }, { status }));
    await assert.rejects(runtime.execute('google', { q: 'coffee' }), { message: `SerpApi request failed (HTTP ${status}): Invalid API key.` });
  }
  mocked.mock.mockImplementation(async () => Response.json({ search_metadata: { status: 'Error' }, error: 'Search failed.' }));
  await assert.rejects(runtime.execute('google', { q: 'coffee' }), { message: 'SerpApi returned a search error: Search failed.' });
});

test('API key precedence is explicit key, SERPAPI_API_KEY, then SERPAPI_KEY', async (context) => {
  const originalPrimary = process.env.SERPAPI_API_KEY;
  const originalLegacy = process.env.SERPAPI_KEY;
  let key;
  context.mock.method(globalThis, 'fetch', async (url) => {
    key = url.searchParams.get('api_key');
    return new Response('Result');
  });
  try {
    process.env.SERPAPI_API_KEY = 'primary';
    process.env.SERPAPI_KEY = 'legacy';
    await new SearchRuntime({ apiKey: 'explicit' }).execute('google', { q: 'coffee' });
    assert.equal(key, 'explicit');
    await new SearchRuntime().execute('google', { q: 'coffee' });
    assert.equal(key, 'primary');
    delete process.env.SERPAPI_API_KEY;
    await new SearchRuntime().execute('google', { q: 'coffee' });
    assert.equal(key, 'legacy');
    delete process.env.SERPAPI_KEY;
    await assert.rejects(new SearchRuntime().execute('google', { q: 'coffee' }), /Set SERPAPI_API_KEY/);
  } finally {
    if (originalPrimary === undefined) delete process.env.SERPAPI_API_KEY;
    else process.env.SERPAPI_API_KEY = originalPrimary;
    if (originalLegacy === undefined) delete process.env.SERPAPI_KEY;
    else process.env.SERPAPI_KEY = originalLegacy;
  }
});

test('output type and constructor settings are validated', async () => {
  for (const options of [{ resultLimit: 0 }, { resultLimit: true }, { resultLimit: 1.5 }, { timeout: 0 }, { timeout: Infinity }, { mode: 'unknown' }, { responseFormat: 'html' }]) {
    assert.throws(() => new SearchRuntime(options), TypeError);
  }
  await assert.rejects(new SearchRuntime({ client: { search: () => ({}) } }).execute('google', {}), /must return a string/);
  await assert.rejects(new SearchRuntime({ responseFormat: 'json', client: { search: () => 'text' } }).execute('google', {}), /must return an object/);
});