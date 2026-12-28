import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as tools from '../dist/index.js';

function capture(factory, options = {}) {
  const requests = [];
  const tool = factory({ ...options, client: { search(params) { requests.push(params); return '# Results'; } } });
  return { tool, requests };
}

test('all query engines map their native query parameter', async () => {
  for (const [factory, mapping] of [
    [tools.webSearch, { google: 'q', google_light: 'q', bing: 'q', yahoo: 'p', duckduckgo: 'q', search_index: 'q' }],
    [tools.shoppingSearch, { google_shopping: 'q', amazon: 'k', walmart: 'query', ebay: '_nkw' }],
  ]) {
    const { tool, requests } = capture(factory);
    for (const [engine, parameter] of Object.entries(mapping)) {
      await tool.execute({ query: ' coffee ', engine });
      assert.deepEqual(requests.at(-1), { [parameter]: 'coffee', engine, output: 'md' });
    }
  }
  for (const [factory, engine, parameter] of [
    [tools.newsSearch, 'google_news', 'q'], [tools.imagesSearch, 'google_images', 'q'], [tools.videosSearch, 'youtube', 'search_query'],
  ]) {
    const { tool, requests } = capture(factory);
    await tool.execute({ query: 'coffee' });
    assert.deepEqual(requests[0], { [parameter]: 'coffee', engine, output: 'md' });
  }
});

test('web search defaults to Google Light unless configured to use Search Index', async () => {
  const standard = capture(tools.webSearch);
  const searchIndex = capture(tools.webSearch, { defaultEngine: tools.WebSearchEngine.SEARCH_INDEX });
  await standard.tool.execute({ query: 'coffee' });
  await searchIndex.tool.execute({ query: 'coffee' });
  assert.equal(standard.requests[0].engine, 'google_light');
  assert.equal(searchIndex.requests[0].engine, 'search_index');
});

test('engine selection is constrained in schemas and at execution', async () => {
  const { tool, requests } = capture(tools.webSearch, { allowedEngines: ['bing', 'yahoo'] });
  assert.deepEqual(tool.inputSchema.properties.engine.enum, ['bing', 'yahoo']);
  await tool.execute({ query: 'coffee' });
  assert.equal(requests[0].engine, 'bing');
  await assert.rejects(tool.execute({ query: 'coffee', engine: 'google' }));
  assert.throws(() => tools.webSearch({ allowedEngines: [] }));
  assert.throws(() => tools.webSearch({ allowedEngines: ['bing'], defaultEngine: 'google' }));
});

test('maps handles origin, nearby, zoom, and clears stale typed defaults', async () => {
  const { tool, requests } = capture(tools.mapsSearch, { defaultParams: { location: 'Paris', z: 8, nearby: true } });
  await tool.execute({ query: 'coffee in Austin' });
  assert.deepEqual(requests[0], { q: 'coffee in Austin', type: 'search', engine: 'google_maps', output: 'md' });
  await tool.execute({ query: 'coffee', location: ' Austin ', nearby: true, zoom: 15 });
  assert.equal(requests[1].location, 'Austin');
  assert.equal(requests[1].z, 15);
  assert.equal(requests[1].nearby, true);
  for (const input of [{ query: 'x', nearby: true }, { query: 'x', zoom: 31 }, { query: 'x', zoom: true }]) {
    await assert.rejects(tool.execute(input));
  }
});

test('hotels validate dates and children and map occupancy', async () => {
  const { tool, requests } = capture(tools.hotelsSearch);
  await tool.execute({ query: 'Kyoto', checkInDate: '2027-05-01', checkOutDate: '2027-05-05', children: 2, childrenAges: [1, 8] });
  assert.equal(requests[0].children_ages, '1,8');
  assert.equal(requests[0].adults, 2);
  const base = { query: 'Kyoto', checkInDate: '2027-05-01', checkOutDate: '2027-05-05' };
  for (const input of [{ ...base, checkInDate: '2027-02-30' }, { ...base, checkOutDate: base.checkInDate }, { ...base, children: 1 }, { ...base, children: 1, childrenAges: [0] }]) {
    await assert.rejects(tool.execute(input));
  }
});

test('flights normalize airport IDs, cabin, passengers, and round-trip type', async () => {
  const { tool, requests } = capture(tools.flightsSearch, { defaultParams: { return_date: '2027-06-01', type: 1 } });
  const base = { departureId: ' jfk, /m/02_286 ', arrivalId: 'lhr', outboundDate: '2027-05-01' };
  await tool.execute({ ...base, travelClass: 'business' });
  assert.equal(requests[0].departure_id, 'JFK,/m/02_286');
  assert.equal(requests[0].arrival_id, 'LHR');
  assert.equal(requests[0].travel_class, 3);
  assert.equal(requests[0].type, 2);
  assert.ok(!('return_date' in requests[0]));
  assert.ok(!('q' in requests[0]));
  await tool.execute({ ...base, returnDate: '2027-05-10' });
  assert.equal(requests[1].type, 1);
  await assert.rejects(tool.execute({ ...base, returnDate: '2027-04-30' }));
  await assert.rejects(tool.execute({ ...base, infantsOnLap: 2 }));
});

test('travel explore supports flexible dates and mutually exclusive destinations', async () => {
  const { tool, requests } = capture(tools.travelExploreSearch, { defaultParams: { type: 1 } });
  await tool.execute({ departureId: 'jfk' });
  assert.equal(requests[0].departure_id, 'JFK');
  assert.ok(!('type' in requests[0]));
  await assert.rejects(tool.execute({ departureId: 'JFK', arrivalId: 'LHR', arrivalAreaId: '/m/02j9z' }));
  await assert.rejects(tool.execute({ departureId: 'JFK', returnDate: '2027-05-01' }));
});

test('invalid inputs and conflicting filters never reach the client', async () => {
  for (const [factory, defaults, input] of [
    [tools.newsSearch, { topic_token: 'x' }, { query: 'coffee' }],
    [tools.imagesSearch, { location: 'Austin', uule: 'x' }, { query: 'coffee' }],
    [tools.shoppingSearch, { node: 'x' }, { query: 'coffee', engine: 'amazon' }],
    [tools.mapsSearch, { place_id: 'x' }, { query: 'coffee' }],
    [tools.webSearch, {}, { query: ' ' }],
    [tools.webSearch, {}, { query: 'coffee', unexpected: true }],
    [tools.flightsSearch, { bags: 2 }, { departureId: 'JFK', arrivalId: 'LHR', outboundDate: '2027-05-01' }],
  ]) {
    const { tool, requests } = capture(factory, { defaultParams: defaults });
    await assert.rejects(tool.execute(input));
    assert.equal(requests.length, 0);
  }
});

test('all nine tools expose closed input schemas and customizable metadata', () => {
  for (const factory of [tools.webSearch, tools.newsSearch, tools.mapsSearch, tools.imagesSearch, tools.shoppingSearch, tools.videosSearch, tools.hotelsSearch, tools.flightsSearch, tools.travelExploreSearch]) {
    const { tool } = capture(factory, { name: 'custom_search', includeExamples: false });
    assert.equal(tool.name, 'custom_search');
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(!tool.description.includes('Example:'));
  }
});

test('travel date fields stay compact for the model and examples never show past dates', async () => {
  const today = new Date().toISOString().slice(0, 10);
  for (const factory of [tools.hotelsSearch, tools.flightsSearch, tools.travelExploreSearch]) {
    const { tool } = capture(factory);
    for (const [field, schema] of Object.entries(tool.inputSchema.properties).filter(([field]) => field.endsWith('Date'))) {
      assert.equal(schema.pattern, '^\\d{4}-\\d{2}-\\d{2}$', field);
      assert.equal(schema.format, undefined, field);
    }
    for (const example of tool.description.match(/\d{4}-\d{2}-\d{2}/g) ?? []) assert.ok(example > today, `${example} is in the future`);
  }
  const { tool } = capture(tools.flightsSearch);
  for (const outboundDate of ['2027-02-29', '2027-13-01', '2027-1-01', '2027-01-01T00:00']) {
    await assert.rejects(tool.execute({ departureId: 'JFK', arrivalId: 'LHR', outboundDate }), outboundDate);
  }
  await tool.execute({ departureId: 'JFK', arrivalId: 'LHR', outboundDate: '2028-02-29' });
});