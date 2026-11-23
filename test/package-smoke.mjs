import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporary = mkdtempSync(join(tmpdir(), 'serpapi-search-tools-'));
try {
  const packed = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', temporary], { cwd: root, encoding: 'utf8' }));
  const artifact = packed[0];
  assert.ok(artifact.files.some((file) => file.path === 'dist/index.d.ts'));
  assert.ok(artifact.files.some((file) => file.path === 'LICENSE'));
  assert.ok(!artifact.files.some((file) => file.path.startsWith('test/') || file.path.startsWith('.env')));
  writeFileSync(join(temporary, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', join(temporary, artifact.filename)], { cwd: temporary, stdio: 'pipe' });
  for (const sdk of ['@anthropic-ai/claude-agent-sdk', '@google/adk', '@mastra/core', '@openai/agents', '@langchain/core', '@tanstack/ai', 'ai']) {
    assert.equal(existsSync(join(temporary, 'node_modules', sdk)), false, `${sdk} must remain optional`);
  }
  execFileSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { webSearch, flightsSearch, webFetch, toMcpTool, detectAgentProvider, toAgentTool, createSearchTools } from 'serpapi-search-tools';
    const tool = webSearch({ client: { search: () => 'Installed package works' } });
    assert.equal(await tool.execute({ query: 'coffee' }), 'Installed package works');
    assert.equal(await webFetch({ client: { search: () => 'Fetched page' } }).execute({ url: 'https://example.com' }), 'Fetched page');
    assert.equal(toMcpTool(flightsSearch()).inputSchema.type, 'object');
    assert.equal(detectAgentProvider(), 'function');
    assert.equal(await toAgentTool(tool), tool);
    const search = await createSearchTools();
    assert.equal(await search.webSearch({ client: { search: () => 'Bound factory works' } }).execute({ query: 'coffee' }), 'Bound factory works');
  `], { cwd: temporary, stdio: 'pipe' });
  writeFileSync(join(temporary, 'consumer.ts'), `
    import { webSearch, flightsSearch, webFetch, webCrawl, createSearchTools, toAgentTools } from 'serpapi-search-tools';
    const client = { search: async () => 'Result' };
    await webSearch({ client }).execute({ query: 'coffee' });
    await webSearch({ client }).execute({ query: 'coffee' }, { signal: new AbortController().signal });
    await flightsSearch({ client }).execute({ departureId: 'JFK', arrivalId: 'LHR', outboundDate: '2027-05-01' });
    await webFetch({ client }).execute({ url: 'https://example.com' });
    const search = await createSearchTools('function');
    await search.webSearch({ client }).execute({ query: 'coffee' });
    await search.webCrawl({ client, defaultParams: { max_pages: 3 } }).execute({ url: 'https://example.com' });
    await toAgentTools([webSearch({ client }), flightsSearch({ client }), webFetch({ client })], 'function');
    const typed = await createSearchTools((tool) => ({ label: tool.name }));
    const label: string = typed.hotelsSearch({ client }).label;
    // @ts-expect-error adapter-typed tools reject unknown properties
    typed.hotelsSearch({ client }).missing;
    // @ts-expect-error query is required
    await webSearch({ client }).execute({});
    // @ts-expect-error unknown engines are not accepted
    webSearch({ allowedEngines: ['not-an-engine'] });
    // @ts-expect-error Extract tools have no resultLimit; crawls are bounded by max_pages
    webCrawl({ resultLimit: 5 });
    export { label };
  `);
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--skipLibCheck', '--target', 'es2022', '--module', 'nodenext', 'consumer.ts'], { cwd: temporary, stdio: 'pipe' });
  console.log(`Package smoke passed: ${artifact.filename}, ${artifact.files.length} files, ${artifact.unpackedSize} unpacked bytes. Base import and TypeScript types work without optional SDKs.`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}