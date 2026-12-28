import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webSearch, hotelsSearch, shoppingSearch, imagesSearch } from '../dist/index.js';

test('JSON compact keeps engine-specific sections, limits results, and does not mutate responses', async () => {
  const response = { search_metadata: { secret: 'internal' }, organic_results: [{ title: 'One' }, { title: 'Two' }], related_searches: [{ query: 'related' }] };
  const tool = webSearch({ responseFormat: 'json', resultLimit: 1, client: { search: () => response } });
  assert.deepEqual(JSON.parse(await tool.execute({ query: 'coffee' })), { organic_results: [{ title: 'One' }], related_searches: [{ query: 'related' }] });
  assert.equal(response.organic_results.length, 2);
});

test('Search Index compact JSON keeps the knowledge graph and limits organic results', async () => {
  const knowledgeGraph = { title: 'Coffee', description: 'A brewed drink.' };
  const response = {
    search_metadata: { status: 'Success' },
    knowledge_graph: knowledgeGraph,
    organic_results: [{ title: 'One' }, { title: 'Two' }],
    related_searches: [{ query: 'related' }],
  };
  const tool = webSearch({ defaultEngine: 'search_index', responseFormat: 'json', resultLimit: 1, client: { search: () => response } });
  assert.deepEqual(JSON.parse(await tool.execute({ query: 'coffee' })), {
    knowledge_graph: knowledgeGraph,
    organic_results: [{ title: 'One' }],
  });
});

test('full JSON keeps metadata and supporting fields but still limits result lists', async () => {
  const response = { search_metadata: { status: 'Success' }, organic_results: [{ title: 'One' }, { title: 'Two' }] };
  const options = { responseFormat: 'json', mode: 'full', client: { search: () => response } };
  const bounded = webSearch({ ...options, resultLimit: 1 });
  assert.equal(JSON.parse(await bounded.execute({ query: 'coffee' })).organic_results.length, 1);
  const unlimited = webSearch({ ...options, resultLimit: null });
  assert.deepEqual(JSON.parse(await unlimited.execute({ query: 'coffee' })), response);
});

test('compact JSON returns safe no-results metadata', async () => {
  const tool = webSearch({ responseFormat: 'json', client: { search: () => ({ search_metadata: { status: 'Success', raw_html_file: 'private' }, search_information: { total_results: 0, private: 'hidden' } }) } });
  assert.deepEqual(JSON.parse(await tool.execute({ query: 'coffee' })), { search_metadata: { status: 'Success' }, search_information: { total_results: 0 }, no_results: true });
});

test('compact marketplace and hotel JSON removes noisy fields and keeps clean links', async () => {
  const amazon = shoppingSearch({ responseFormat: 'json', client: { search: () => ({ organic_results: [{ title: 'One', link: 'tracking', link_clean: 'https://amazon.com/item', serpapi_link: 'internal' }] }) } });
  assert.deepEqual(JSON.parse(await amazon.execute({ query: 'coffee', engine: 'amazon' })), { organic_results: [{ title: 'One', link: 'https://amazon.com/item' }] });
  const hotels = hotelsSearch({ responseFormat: 'json', client: { search: () => ({ properties: [{ name: 'Hotel', images: ['one', 'two'], nearby_places: ['noise'] }] }) } });
  assert.deepEqual(JSON.parse(await hotels.execute({ query: 'Kyoto', checkInDate: '2027-05-01', checkOutDate: '2027-05-05' })), { properties: [{ name: 'Hotel', images: ['one'] }] });
});

const markdown = `---
engine: google_light
---
# Search

## Search Metadata
Private metadata

## Organic Results
| Title | Link |
| --- | --- |
| One | [One](https://example.com/1) |
| Two | [Two](https://example.com/2) |

### Details
| Field | Value |
| --- | --- |
| A | 1 |
| B | 2 |

## Related Searches
| Query |
| --- |
| Alpha |
| Beta |
`;

test('compact Markdown filters sections and limits top-level tables without truncating nested details', async () => {
  const tool = webSearch({ resultLimit: 1, client: { search: () => markdown } });
  const result = await tool.execute({ query: 'coffee' });
  assert.ok(result.includes('[One](https://example.com/1)'));
  assert.ok(!result.includes('https://example.com/2'));
  assert.ok(result.includes('Alpha'));
  assert.ok(!result.includes('Beta'));
  assert.ok(result.includes('B'));
  assert.ok(!result.includes('Private metadata'));
  assert.ok(!result.includes('engine:'));
});

test('Search Index compact Markdown keeps the knowledge graph and limits organic results', async () => {
  const knowledgeGraph = '## Knowledge Graph\nCoffee is a brewed drink.';
  const firstResult = '## Organic Results\n| Title |\n| --- |\n| One |';
  const response = `## Search Metadata\nPrivate metadata\n\n${knowledgeGraph}\n\n${firstResult}\n| Two |\n\n## Related Searches\nRelated`;
  const tool = webSearch({ defaultEngine: 'search_index', responseFormat: 'markdown', resultLimit: 1, client: { search: () => response } });
  assert.equal(await tool.execute({ query: 'coffee' }), `${knowledgeGraph}\n\n${firstResult}\n`);
});

test('Search Index Markdown limits plain result blocks in compact and full modes', async () => {
  const frontmatter = '---\r\nengine: search_index\r\n---\r\n';
  const firstTwo = [
    'One', 'https://example.com/one', 'First snippet.', '',
    'Another paragraph of the first snippet.', '',
    'Two', 'https://example.com/two', 'Second snippet.', '',
  ].join('\r\n');
  const response = `${frontmatter}\r\n${firstTwo}\r\nThree\r\nhttps://example.com/three\r\nThird snippet.\r\n`;
  const options = { defaultEngine: 'search_index', responseFormat: 'markdown', resultLimit: 2, client: { search: () => response } };
  assert.equal(await webSearch(options).execute({ query: 'coffee' }), firstTwo);
  assert.equal(await webSearch({ ...options, mode: 'full' }).execute({ query: 'coffee' }), `${frontmatter}\r\n${firstTwo}`);
});

test('full Markdown preserves metadata, and unlimited mode is byte-for-byte unchanged', async () => {
  const tool = webSearch({ mode: 'full', resultLimit: null, client: { search: () => markdown } });
  assert.equal(await tool.execute({ query: 'coffee' }), markdown);
  const limited = webSearch({ mode: 'full', resultLimit: 1, client: { search: () => markdown } });
  const result = await limited.execute({ query: 'coffee' });
  assert.ok(result.startsWith('---\nengine: google_light\n---\n'));
  assert.ok(result.includes('Private metadata'));
  assert.ok(!result.includes('https://example.com/2'));
});

test('Markdown parser handles escaped table pipes and fenced content', async () => {
  const text = '## Organic Results\n\n| Title |\n| --- |\n| A \\| B |\n| C |\n\n```text\n## Search Metadata\n```\n';
  const tool = webSearch({ resultLimit: 1, client: { search: () => text } });
  const result = await tool.execute({ query: 'coffee' });
  assert.ok(result.includes('A \\| B'));
  assert.ok(!result.includes('| C'));
  assert.ok(result.includes('```text\n## Search Metadata\n```'));
});

test('compact Markdown drops engine-specific noisy columns', async () => {
  const tool = imagesSearch({ client: { search: () => '## Images Results\n\n| Title | Related Content Id |\n| --- | --- |\n| One | internal |\n' } });
  const result = await tool.execute({ query: 'coffee' });
  assert.ok(result.includes('One'));
  assert.ok(!result.includes('Related Content Id'));
  assert.ok(!result.includes('internal'));
});

test('Markdown keeps SerpApi text verbatim: no padding, escaping, or autolink rewriting', async () => {
  const rows = '| Title | Link |\n| --- | --- |\n| A_b *c* | https://x.com/a_(b)?q=coffee maker&y=2 |\n| Long title that would force padding | https://x.com/2 |\n';
  const text = `## Shopping Results\n\n${rows}\n## Filters\n\nNoise\n`;
  const result = await shoppingSearch({ resultLimit: 1, client: { search: () => text } }).execute({ query: 'coffee' });
  assert.equal(result, '## Shopping Results\n\n| Title | Link |\n| --- | --- |\n| A_b *c* | https://x.com/a_(b)?q=coffee maker&y=2 |\n');
  const full = await shoppingSearch({ mode: 'full', resultLimit: 5, client: { search: () => text } }).execute({ query: 'coffee' });
  assert.equal(full, text);
});

test('compact Markdown column removal leaves other cells untouched', async () => {
  const text = '## Images Results\n\n| Title | Related Content Id | Link |\n| --- | --- | --- |\n| A \\| B | x | https://e.com/a_(b) |\n';
  const result = await imagesSearch({ client: { search: () => text } }).execute({ query: 'coffee' });
  assert.equal(result, '## Images Results\n\n| Title | Link |\n| --- | --- |\n| A \\| B | https://e.com/a_(b) |\n');
});

test('compact Markdown keeps Google "Ai Overview" as SerpApi titles it, without row limits', async () => {
  const aiOverview = '## Ai Overview\n\n### Text Blocks\n\n| Snippet | Reference Indexes |\n| --- | --- |\n| First block | 0, 1 |\n| Second block |  |\n';
  const organic = '## Organic Results\n\n| Title | Link |\n| --- | --- |\n| One | https://e.com/1 |\n| Two | https://e.com/2 |\n';
  const text = `## Search Information\n\n- Total Results: 2\n\n${aiOverview}\n${organic}\n## Pagination\n\n- Next\n`;
  const result = await webSearch({ resultLimit: 1, client: { search: () => text } }).execute({ query: 'coffee', engine: 'google' });
  assert.equal(result, `${aiOverview}\n## Organic Results\n\n| Title | Link |\n| --- | --- |\n| One | https://e.com/1 |\n`);
});