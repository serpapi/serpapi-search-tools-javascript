import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { RunContext } from '@openai/agents';
import { webSearch, flightsSearch, toOpenAIChatTool, toAnthropicTool, toMcpTool, executeMcpTool, detectAgentProvider, toAgentTool, toAgentTools, createSearchTools } from '../dist/index.js';
import { toOpenAIAgentsTool } from '../dist/openai.js';
import { toLangChainTool } from '../dist/langchain.js';
import { toAISDKTool } from '../dist/ai.js';
import { toMastraTool } from '../dist/mastra.js';
import { toClaudeAgentSDKTool } from '../dist/claude-agent-sdk.js';
import { toTanStackAITool } from '../dist/tanstack-ai.js';

const options = { client: { search: () => 'Search result' } };

test('provider detection rejects ambiguous SDK installs and supports explicit selection', async () => {
  assert.throws(detectAgentProvider, /Multiple supported agent SDKs are installed/);
  const search = webSearch(options);
  const tool = await toAgentTool(search, 'function');
  assert.equal(tool, search);
  const [langchainTool] = await toAgentTools([search], 'langgraph');
  assert.equal(langchainTool.name, 'web_search');
  await assert.rejects(toAgentTool(search, 'unsupported'), /Unknown agent provider/);
});

test('provider detection reads the installed project even when started from another folder', () => {
  const original = process.cwd();
  process.chdir(tmpdir());
  try {
    assert.throws(detectAgentProvider, /Multiple supported agent SDKs are installed/);
  } finally {
    process.chdir(original);
  }
});

test('toAgentTools converts tools with different inputs, and createSearchTools accepts an adapter', async () => {
  const tools = await toAgentTools([webSearch(options), flightsSearch(options)], 'langchain');
  assert.deepEqual(tools.map((tool) => tool.name), ['web_search', 'flights_search']);
  const search = await createSearchTools(toOpenAIAgentsTool);
  assert.equal(search.hotelsSearch(options).name, 'hotels_search');
  assert.equal(search.hotelsSearch(options).type, 'function');
});

test('createSearchTools binds framework loading once and returns synchronous constructors', async () => {
  const search = await createSearchTools('tanstack-ai');
  const tool = search.webSearch(options);
  assert.equal(tool.name, 'web_search');
  assert.equal(await tool.execute({ query: 'coffee' }), 'Search result');
  await assert.rejects(tool.execute({ query: ' ' }));
});

test('provider factory dynamically loads each optional SDK adapter', async () => {
  const search = webSearch(options);
  const openaiTool = await toAgentTool(search, 'openai');
  const aiTool = await toAgentTool(search, 'vercel-ai');
  const mastraTool = await toAgentTool(search, 'mastra');
  const claudeTool = await toAgentTool(search, 'claude-agent-sdk');
  const tanstackTool = await toAgentTool(search, 'tanstack-ai');
  assert.equal(tanstackTool.name, 'web_search');
  assert.equal(openaiTool.name, 'web_search');
  assert.equal(await aiTool.execute({ query: 'coffee' }, { toolCallId: 'test', messages: [] }), 'Search result');
  assert.equal(mastraTool.id, 'web_search');
  assert.equal(claudeTool.name, 'web_search');
});

test('OpenAI Agents native tool returns readable errors to the model instead of ending the run', async () => {
  const tool = toOpenAIAgentsTool(webSearch(options));
  assert.equal(tool.type, 'function');
  assert.equal(tool.strict, false);
  assert.equal(await tool.invoke(new RunContext(), JSON.stringify({ query: 'coffee' })), 'Search result');
  assert.match(await tool.invoke(new RunContext(), JSON.stringify({ query: ' ' })), /^Invalid search input:[\s\S]*at query/);
  const failing = toOpenAIAgentsTool(webSearch({ client: { search() { throw new Error('secret'); } } }));
  assert.equal(await failing.invoke(new RunContext(), JSON.stringify({ query: 'coffee' })), 'Custom search client request failed.');
});

test('LangChain native tool invokes the validated search function', async () => {
  const tool = toLangChainTool(webSearch(options));
  assert.equal(tool.name, 'web_search');
  assert.equal(await tool.invoke({ query: 'coffee' }), 'Search result');
  await assert.rejects(tool.invoke({ query: ' ' }));
});

test('AI SDK native tool retains schema and execution', async () => {
  const tool = toAISDKTool(webSearch(options));
  assert.ok(tool.inputSchema);
  assert.equal(await tool.execute({ query: 'coffee' }, { toolCallId: 'test', messages: [] }), 'Search result');
  await assert.rejects(tool.execute({ query: ' ' }, { toolCallId: 'test', messages: [] }));
});

test('Mastra native tool retains schema and executes the validated search function', async () => {
  const tool = toMastraTool(webSearch(options));
  assert.equal(tool.id, 'web_search');
  assert.equal(tool.description.includes('Search general web pages'), true);
  assert.throws(() => tool.inputSchema.parse({ query: ' ' }));
  assert.equal(await tool.execute({ query: 'coffee' }, {}), 'Search result');
});

test('Claude Agent SDK native MCP tool returns validated text content and readable input errors', async () => {
  const tool = toClaudeAgentSDKTool(webSearch(options));
  assert.equal(tool.name, 'web_search');
  assert.equal((await tool.handler({ query: 'coffee' }, {})).content[0].text, 'Search result');
  const failure = await tool.handler({ query: ' ' }, {});
  assert.equal(failure.isError, true);
  assert.match(failure.content[0].text, /Invalid search input:[\s\S]*at query/);
});

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
const supportsGoogleADK = nodeMajor > 24 || (nodeMajor === 24 && nodeMinor >= 13);

test('Google ADK native function tool validates and executes through runAsync', { skip: !supportsGoogleADK }, async () => {
  const { toGoogleADKTool } = await import('../dist/google-adk.js');
  const tool = toGoogleADKTool(webSearch(options));
  assert.equal(tool.name, 'web_search');
  assert.equal(tool.description.includes('Search general web pages'), true);
  assert.equal(tool.parameters.safeParse({ query: 'coffee' }).success, true);
  assert.equal(tool.parameters.safeParse({ query: ' ' }).success, false);
  assert.equal(await tool.runAsync({ args: { query: 'coffee' }, toolContext: {} }), 'Search result');
  await assert.rejects(tool.runAsync({ args: { query: ' ' }, toolContext: {} }));
});

test('TanStack AI native server tool executes the validated search function', async () => {
  const tool = toTanStackAITool(webSearch(options));
  assert.equal(tool.name, 'web_search');
  assert.equal(await tool.execute({ query: 'coffee' }), 'Search result');
  await assert.rejects(tool.execute({ query: ' ' }));
});

test('native SDK adapters forward the run cancellation signal to the search client', async () => {
  const controller = new AbortController();
  const signal = controller.signal;
  const received = [];
  const search = () => webSearch({ client: { search(_params, callOptions) { received.push(callOptions?.signal); return 'Search result'; } } });
  const input = { query: 'coffee' };
  await toOpenAIAgentsTool(search()).invoke(new RunContext(), JSON.stringify(input), { signal });
  await toLangChainTool(search()).invoke(input, { signal });
  await toAISDKTool(search()).execute(input, { toolCallId: 'test', messages: [], abortSignal: signal });
  await toMastraTool(search()).execute(input, { abortSignal: signal });
  await toClaudeAgentSDKTool(search()).handler(input, { signal });
  await toTanStackAITool(search()).execute(input, { abortSignal: signal });
  if (supportsGoogleADK) {
    const { toGoogleADKTool } = await import('../dist/google-adk.js');
    await toGoogleADKTool(search()).runAsync({ args: input, toolContext: { abortSignal: signal } });
  }
  assert.equal(received.length, supportsGoogleADK ? 7 : 6);
  controller.abort();
  assert.deepEqual(received.map((value) => value instanceof AbortSignal && value.aborted), received.map(() => true));
});

test('native SDK adapters preserve travel defaults and airport normalization', async () => {
  for (const adapter of ['openai', 'langchain', 'ai']) {
    let received;
    const search = flightsSearch({ client: { search(params) { received = params; return 'Flight result'; } } });
    const input = { departureId: 'jfk', arrivalId: 'lhr', outboundDate: '2027-05-01' };
    if (adapter === 'openai') await toOpenAIAgentsTool(search).invoke(new RunContext(), JSON.stringify(input));
    if (adapter === 'langchain') await toLangChainTool(search).invoke(input);
    if (adapter === 'ai') await toAISDKTool(search).execute(input, { toolCallId: 'test', messages: [] });
    assert.equal(received.departure_id, 'JFK');
    assert.equal(received.type, 2);
    assert.equal(received.adults, 1);
  }
});

test('protocol descriptors use each API schema shape', () => {
  const search = webSearch(options);
  assert.equal(toOpenAIChatTool(search).function.parameters.additionalProperties, false);
  assert.equal(toAnthropicTool(search).input_schema.type, 'object');
  assert.equal(toMcpTool(search).inputSchema.type, 'object');
  assert.equal(toMcpTool(search).annotations.readOnlyHint, true);
});

test('MCP execution returns text content and sanitized tool failures', async () => {
  const search = webSearch(options);
  assert.deepEqual(await executeMcpTool(search, { query: 'coffee' }), { content: [{ type: 'text', text: 'Search result' }], isError: false });
  const failure = await executeMcpTool(search, { query: '' });
  assert.equal(failure.isError, true);
  assert.match(failure.content[0].text, /^Invalid search input:\n.*\n  → at query$/);
  const conflict = await executeMcpTool(flightsSearch(options), { departureId: 'JFK', arrivalId: 'LHR', outboundDate: '2027-05-01', infantsOnLap: 2 });
  assert.equal(conflict.content[0].text, 'infantsOnLap cannot exceed adults.');
  const broken = webSearch({ client: { search() { throw new Error('secret'); } } });
  assert.equal((await executeMcpTool(broken, { query: 'coffee' })).content[0].text, 'Custom search client request failed.');
});