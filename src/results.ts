import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { SearchParams } from './runtime.js';

const sections: Record<string, readonly string[]> = {
  google: ['answer_box', 'knowledge_graph', 'ai_overview', 'organic_results'],
  google_light: ['answer_box', 'knowledge_graph', 'organic_results', 'related_questions', 'related_searches', 'top_stories'],
  bing: ['answer_box', 'knowledge_graph', 'copilot_answer', 'organic_results'],
  yahoo: ['answer_box', 'knowledge_graph', 'organic_results'],
  duckduckgo: ['knowledge_graph', 'organic_results'],
  search_index: ['knowledge_graph', 'organic_results'],
  google_news: ['news_results'], google_maps: ['local_results', 'place_results'],
  google_images: ['images_results'], google_shopping: ['shopping_results'],
  amazon: ['organic_results'], walmart: ['organic_results'], ebay: ['organic_results'],
  youtube: ['video_results', 'shorts_results', 'channel_results', 'playlist_results', 'movie_results', 'category_results'],
  google_hotels: ['properties'], google_flights: ['best_flights', 'other_flights'],
  google_travel_explore: ['destinations'],
};

const dropped: Record<string, readonly string[]> = {
  google_images: ['related_content_id', 'serpapi_related_content_link', 'source_logo'],
  google_shopping: ['immersive_product_page_token', 'serpapi_immersive_product_api', 'serpapi_thumbnail', 'source_icon'],
  amazon: ['link_clean', 'purchase_options', 'serpapi_link'],
  walmart: ['muliple_options_available', 'seller_id', 'serpapi_product_page_url', 'variant_swatches'],
  ebay: ['buying_format_text', 'serpapi_link', 'watchers'],
  google_hotels: ['nearby_places', 'reviews_breakdown', 'serpapi_google_hotels_photos_link', 'serpapi_google_hotels_reviews_link', 'serpapi_property_details_link'],
  google_travel_explore: ['serpapi_link'],
};

const droppedColumns: Record<string, readonly string[]> = {
  google_images: ['Related Content Id'], walmart: ['Seller Id'], ebay: ['Buying Format Text'],
};
// SerpApi heading casing varies (e.g. "Ai Overview"), so headings are compared lowercased.
const headingKey = (key: string) => key.replaceAll('_', ' ');
const processor = unified().use(remarkParse).use(remarkGfm);

function isRecord(value: unknown): value is SearchParams {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function formatJson(result: SearchParams, engine: string, compact: boolean, limit: number | null): string {
  const limited = structuredClone(result);
  for (const key of sections[engine] ?? []) {
    const value = limited[key];
    if (Array.isArray(value) && limit !== null) limited[key] = value.slice(0, limit);
  }
  if (!compact) return JSON.stringify(limited);
  const output: SearchParams = {};
  let found = false;
  for (const key of sections[engine] ?? []) {
    if (!Object.hasOwn(limited, key)) continue;
    found = true;
    const value = limited[key];
    output[key] = Array.isArray(value) ? value.map((item: unknown) => {
      if (!isRecord(item)) return item;
      const clean = Object.fromEntries(Object.entries(item).filter(([field]) => !(dropped[engine] ?? []).includes(field)));
      if (engine === 'amazon' && typeof item.link_clean === 'string' && item.link_clean) clean.link = item.link_clean;
      if (engine === 'google_hotels' && Array.isArray(clean.images)) clean.images = clean.images.slice(0, 1);
      return clean;
    }) : value;
  }
  if (!found) {
    const info = limited.search_information;
    if (isRecord(info)) {
      const safe = Object.fromEntries(['query_displayed', 'total_results', 'time_taken_displayed', 'organic_results_state']
        .filter((key) => Object.hasOwn(info, key)).map((key) => [key, info[key]]));
      if (Object.keys(safe).length) output.search_information = safe;
    }
    if (isRecord(limited.search_metadata) && Object.hasOwn(limited.search_metadata, 'status')) {
      output.search_metadata = { status: limited.search_metadata.status };
    }
    output.no_results = true;
  }
  return JSON.stringify(output);
}

function dropCells(line: string, indices: ReadonlySet<number>): string {
  const parts = line.split(/(?<!\\)\|/);
  const offset = line.trimStart().startsWith('|') ? 1 : 0;
  return parts.filter((_, index) => !indices.has(index - offset)).join('|');
}

// Search Index can return plain title/URL/snippet blocks instead of headed tables.
function searchIndexBlockEnd(body: string, start: number, limit: number | null): number | undefined {
  const entry = /(?!#{1,6}[ \t])\S[^\r\n]*\r?\nhttps?:\/\/\S+[ \t]*(?=\r?\n|$)/y;
  entry.lastIndex = start;
  if (!entry.test(body)) return undefined;
  if (limit === null) return body.length;

  const separators = /(?<=\n)(?:[ \t]*\r?\n)+/g;
  separators.lastIndex = entry.lastIndex;
  let remaining = limit;
  let separator: RegExpExecArray | null;
  while ((separator = separators.exec(body)) !== null) {
    entry.lastIndex = separators.lastIndex;
    if (entry.test(body) && --remaining === 0) return separator.index;
  }
  return body.length;
}

// Slices SerpApi's original text instead of re-serializing, so URLs and cells reach the model unchanged.
export function formatMarkdown(result: string, engine: string, compact: boolean, limit: number | null): string {
  if (!compact && limit === null) return result;
  const frontmatter = result.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)?.[0] ?? '';
  const body = result.slice(frontmatter.length);
  if (engine === 'search_index') {
    const start = /^(?:[ \t]*\r?\n)*/.exec(body)![0].length;
    const end = searchIndexBlockEnd(body, start, limit);
    if (end !== undefined) return compact ? body.slice(start, end) : result.slice(0, frontmatter.length + end);
  }
  const tree = processor.parse(body);
  const wanted = new Set((sections[engine] ?? []).map(headingKey));
  const limited = new Set([...wanted].filter((heading) => !['answer box', 'knowledge graph', 'ai overview', 'copilot answer', 'place results'].includes(heading)));
  const columns = compact ? droppedColumns[engine] ?? [] : [];
  let keep = !compact;
  let found = false;
  let heading = '';
  let tableLimited = false;
  let detail = false;
  let output = '';
  let previousEnd: number | undefined;
  const inlineText = (node: { value?: string; children?: readonly unknown[] }): string => {
    if (typeof node.value === 'string') return node.value;
    return (node.children ?? []).map((child) => inlineText(child as Parameters<typeof inlineText>[0])).join('');
  };
  for (const node of tree.children) {
    if (node.type === 'heading' && node.depth === 2) {
      heading = inlineText(node).trim().toLowerCase();
      tableLimited = false;
      detail = false;
      keep = !compact || wanted.has(heading) || heading === 'error';
      found ||= keep;
    } else if (node.type === 'heading' && node.depth > 2) {
      detail = true;
    }
    if (!keep) {
      previousEnd = undefined;
      continue;
    }
    const start = node.position!.start.offset!;
    const end = node.position!.end.offset!;
    let text = body.slice(start, end);
    if (node.type === 'table') {
      if (limit !== null && limited.has(heading) && !tableLimited && !detail) {
        tableLimited = true;
        text = body.slice(start, node.children[Math.min(limit, node.children.length - 1)]!.position!.end.offset!);
      }
      const indices = new Set(node.children[0]?.children.flatMap((cell, index) => columns.includes(inlineText(cell)) ? [index] : []) ?? []);
      if (indices.size) text = text.split('\n').map((line) => dropCells(line, indices)).join('\n');
    }
    output += previousEnd === undefined ? (output ? '\n\n' : '') : body.slice(previousEnd, start);
    output += text;
    previousEnd = end;
  }
  if (compact && !found) return body.replace(/^\n+/, '');
  output += '\n';
  return compact ? output : frontmatter + output;
}