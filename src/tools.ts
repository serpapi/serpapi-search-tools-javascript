import { z } from 'zod';
import { SearchRuntime } from './runtime.js';
import type { ExtractOperation, SearchCallOptions, SearchOptions, SearchParams } from './runtime.js';

export const WebSearchEngine = {
  GOOGLE: 'google', GOOGLE_LIGHT: 'google_light', BING: 'bing', YAHOO: 'yahoo', DUCKDUCKGO: 'duckduckgo', SEARCH_INDEX: 'search_index',
} as const;
export const ShoppingSearchEngine = {
  GOOGLE_SHOPPING: 'google_shopping', AMAZON: 'amazon', WALMART: 'walmart', EBAY: 'ebay',
} as const;
export const TravelClass = {
  ECONOMY: 'economy', PREMIUM_ECONOMY: 'premium_economy', BUSINESS: 'business', FIRST: 'first',
} as const;
export const SearchResultMode = { COMPACT: 'compact', FULL: 'full' } as const;
export const SearchResultFormat = { MARKDOWN: 'markdown', JSON: 'json' } as const;
export type WebSearchEngine = typeof WebSearchEngine[keyof typeof WebSearchEngine];
export type ShoppingSearchEngine = typeof ShoppingSearchEngine[keyof typeof ShoppingSearchEngine];
export type TravelClass = typeof TravelClass[keyof typeof TravelClass];

export interface ToolOptions extends SearchOptions {
  name?: string;
  includeExamples?: boolean;
}

export interface MultiEngineOptions<Engine extends string> extends ToolOptions {
  allowedEngines?: Engine | readonly Engine[];
  defaultEngine?: Engine;
}

/** Extract tools return whole pages, so `resultLimit` does not apply; bound crawls with `defaultParams.max_pages`. */
export type ExtractToolOptions = Omit<ToolOptions, 'resultLimit'>;

export interface SearchTool<Input = unknown> {
  name: string;
  description: string;
  schema: z.ZodType<Input>;
  inputSchema: Record<string, unknown>;
  execute(input: Input, options?: SearchCallOptions): Promise<string>;
}

function makeTool<Schema extends z.ZodType>(
  options: ToolOptions, name: string, description: string, schema: Schema,
  run: (input: z.output<Schema>, runtime: Pick<SearchRuntime, 'execute' | 'extract'>) => Promise<string>, limit: number | null,
  example: string,
): SearchTool<z.input<Schema>> {
  const toolName = options.name ?? name;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(toolName)) throw new TypeError('Tool name must contain 1-64 letters, digits, underscores, or hyphens.');
  const runtime = new SearchRuntime({ resultLimit: limit, ...options });
  return {
    name: toolName,
    description: description + (options.includeExamples === false ? '' : ` Example: ${example}.`),
    schema: schema as z.ZodType<z.input<Schema>>,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    execute: async (input, callOptions) => run(schema.parse(input), {
      execute: (engine, params, validate) => runtime.execute(engine, params, validate, callOptions),
      extract: (operation, url) => runtime.extract(operation, url, callOptions),
    }),
  };
}

const query = z.string().trim().min(1).describe('The search query.');
const has = (params: SearchParams, key: string) => Object.hasOwn(params, key);

function conflict(params: SearchParams, first: string, others: string[]): void {
  if (has(params, first) && others.some((key) => has(params, key))) {
    throw new TypeError(`${first} cannot be combined with ${others.join(', ')}.`);
  }
}

function pair(params: SearchParams, first: string, second: string): void {
  if (has(params, first) !== has(params, second)) throw new TypeError(`${first} and ${second} must be supplied together.`);
}

function validateEngine(engine: string, params: SearchParams): void {
  if (['google', 'google_light', 'google_shopping', 'google_images'].includes(engine)) {
    conflict(params, 'location', engine === 'google' ? ['uule', 'lat', 'lon'] : ['uule']);
  }
  if (engine === 'google') pair(params, 'lat', 'lon');
  if (engine === 'duckduckgo') {
    conflict(params, 'search_assist', ['m']);
    if (typeof params.q === 'string' && params.q.length > 500) throw new TypeError('DuckDuckGo query must be 500 characters or fewer.');
  }
  if (engine === 'amazon' && has(params, 'node')) throw new TypeError('Amazon keyword search cannot be combined with node.');
  if (engine === 'google_news') {
    conflict(params, 'q', ['topic_token', 'kgmid', 'publication_token', 'section_token', 'story_token', 'so']);
  }
  if (engine === 'google_images') {
    conflict(params, 'period_unit', ['start_date', 'end_date']);
    conflict(params, 'period_value', ['start_date', 'end_date']);
  }
}

function multiEngine<Engine extends string>(
  options: MultiEngineOptions<Engine>, name: string, description: string,
  mapping: Record<Engine, string>, preferred: Engine, limit: number,
) {
  const allowed = options.allowedEngines === undefined ? Object.keys(mapping) as Engine[]
    : typeof options.allowedEngines === 'string' ? [options.allowedEngines] : [...options.allowedEngines];
  const engines = [...new Set(allowed)];
  if (!engines.length || engines.some((engine) => !has(mapping, engine))) throw new TypeError(`Invalid allowedEngines for ${name}. Supported: ${Object.keys(mapping).join(', ')}.`);
  const selected = options.defaultEngine ?? (engines.includes(preferred) ? preferred : engines[0]!);
  if (!engines.includes(selected)) throw new TypeError('defaultEngine must be in allowedEngines.');
  const schema = z.strictObject({ query, engine: z.enum(engines as [Engine, ...Engine[]]).default(selected) });
  return makeTool(options, name, `${description} Supported engines: ${engines.join(', ')}.`, schema,
    ({ query: text, engine }, runtime) => runtime.execute(engine, { [mapping[engine]]: text }, (params) => validateEngine(engine, params)),
    limit, `query='coffee', engine='${selected}'`);
}

export function webSearch(options: MultiEngineOptions<WebSearchEngine> = {}) {
  return multiEngine(options, 'web_search', 'Search general web pages with SerpApi.',
    { google: 'q', google_light: 'q', bing: 'q', yahoo: 'p', duckduckgo: 'q', search_index: 'q' }, 'google_light', 10);
}

export function shoppingSearch(options: MultiEngineOptions<ShoppingSearchEngine> = {}) {
  return multiEngine(options, 'shopping_search', 'Search products, prices, and merchants.',
    { google_shopping: 'q', amazon: 'k', walmart: 'query', ebay: '_nkw' }, 'google_shopping', 60);
}

function fixedQuery(options: ToolOptions, name: string, engine: string, parameter: string, description: string, limit: number) {
  return makeTool(options, name, description, z.strictObject({ query }),
    ({ query: text }, runtime) => runtime.execute(engine, { [parameter]: text }, (params) => validateEngine(engine, params)), limit, "query='coffee'");
}

export function newsSearch(options: ToolOptions = {}) {
  return fixedQuery(options, 'news_search', 'google_news', 'q', 'Search current news articles with Google News query mode.', 20);
}

export function imagesSearch(options: ToolOptions = {}) {
  return fixedQuery(options, 'images_search', 'google_images', 'q', 'Search Google Images for image URLs and source pages.', 50);
}

export function videosSearch(options: ToolOptions = {}) {
  return fixedQuery(options, 'videos_search', 'youtube', 'search_query', 'Search YouTube for videos, Shorts, channels, and playlists.', 10);
}

export function mapsSearch(options: ToolOptions = {}) {
  const schema = z.strictObject({
    query, location: z.string().trim().min(1).optional().describe('Search origin; omit when the query names the area.'),
    zoom: z.int().min(3).max(30).default(14),
    nearby: z.boolean().default(false).describe('Use for near-me intent; requires location.'),
  }).refine((input) => !input.nearby || !!input.location, { message: 'nearby=true requires location.' });
  return makeTool(options, 'maps_search', 'Search Google Maps for places, businesses, and local discovery.', schema,
    ({ query: text, location, zoom, nearby }, runtime) => runtime.execute('google_maps', {
      q: text, type: 'search', location, z: location ? zoom : undefined, nearby: location && nearby ? true : undefined,
    }, (params) => {
      if (has(params, 'place_id') || has(params, 'data_cid')) throw new TypeError('Maps place_id and data_cid require a separate place-details tool.');
      conflict(params, 'location', ['ll', 'lat', 'lon']);
      pair(params, 'lat', 'lon');
      conflict(params, 'open_state', ['open_on_day']);
    }), 10, "query='coffee', location='Austin, Texas'");
}

function isCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// A short pattern instead of z.iso.date(), whose ~450-character regex is sent to the model in every tool definition.
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCalendarDate, { message: 'Invalid calendar date.' })
  .describe('Date in YYYY-MM-DD format.');
// Example dates track today so models are not shown (and do not copy) dates that have already passed.
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const positive = z.int().min(1);
const nonnegative = z.int().min(0);
const airport = z.string().trim().min(1).transform((value) => value.split(',').map((segment) => {
  const trimmed = segment.trim();
  return /^[a-zA-Z]{3}$/.test(trimmed) ? trimmed.toUpperCase() : trimmed;
}).join(','));
const airportDescription = 'Specific airport IATA code or exact user-supplied city KGMID (/m/ or /g/); comma-separate multiple values. Never infer IDs or use metropolitan codes.';
const passengers = {
  travelClass: z.enum(['economy', 'premium_economy', 'business', 'first']).default('economy'),
  adults: positive.default(1), children: nonnegative.default(0),
  infantsInSeat: nonnegative.default(0), infantsOnLap: nonnegative.default(0),
};

export function hotelsSearch(options: ToolOptions = {}) {
  const schema = z.strictObject({
    query, checkInDate: date, checkOutDate: date, adults: positive.default(2),
    children: nonnegative.default(0), childrenAges: z.array(z.int().min(1).max(17)).default([]),
  }).refine((input) => input.checkOutDate > input.checkInDate, { message: 'checkOutDate must be after checkInDate.' })
    .refine((input) => input.childrenAges.length === input.children, { message: 'childrenAges must contain one age (1-17) per child.' });
  return makeTool(options, 'hotels_search', 'Search Google Hotels for properties and rates with explicit stay dates.', schema,
    (input, runtime) => runtime.execute('google_hotels', {
      q: input.query, check_in_date: input.checkInDate, check_out_date: input.checkOutDate,
      adults: input.adults, children: input.children, children_ages: input.childrenAges.length ? input.childrenAges.join(',') : undefined,
    }), 20, `query='Kyoto', checkInDate='${daysFromNow(30)}', checkOutDate='${daysFromNow(34)}'`);
}

type PassengerInput = z.output<z.ZodObject<typeof passengers>>;

function passengerParams(input: PassengerInput): SearchParams {
  if (input.infantsOnLap > input.adults) throw new TypeError('infantsOnLap cannot exceed adults.');
  return {
    travel_class: ['economy', 'premium_economy', 'business', 'first'].indexOf(input.travelClass) + 1,
    adults: input.adults, children: input.children, infants_in_seat: input.infantsInSeat, infants_on_lap: input.infantsOnLap,
  };
}

function validateFlight(params: SearchParams): void {
  if (has(params, 'q')) throw new TypeError('Flight and travel-explore tools do not support q.');
  conflict(params, 'include_airlines', ['exclude_airlines']);
  conflict(params, 'departure_token', ['booking_token']);
  if (has(params, 'return_times') && params.type !== 1) throw new TypeError('return_times requires a round trip.');
  if (params.exclude_basic && (params.gl !== 'us' || params.travel_class !== 1)) throw new TypeError("exclude_basic requires gl='us' and economy travelClass.");
  if (has(params, 'bags')) {
    const bags = params.bags;
    if (typeof bags !== 'number' || !Number.isInteger(bags) || bags < 0 || bags > Number(params.adults) + Number(params.children) + Number(params.infants_in_seat)) {
      throw new TypeError('bags must be a nonnegative integer no greater than seated passengers.');
    }
  }
}

export function flightsSearch(options: ToolOptions = {}) {
  const schema = z.strictObject({
    departureId: airport.describe(airportDescription), arrivalId: airport.describe(airportDescription),
    outboundDate: date, returnDate: date.optional(), ...passengers,
  }).refine((input) => !input.returnDate || input.returnDate >= input.outboundDate, { message: 'returnDate must not be before outboundDate.' });
  return makeTool(options, 'flights_search', 'Search Google Flights for a known one-way or round-trip route. Ask for a specific airport when only a city name is given; never infer city IDs.', schema,
    (input, runtime) => runtime.execute('google_flights', {
      departure_id: input.departureId, arrival_id: input.arrivalId, outbound_date: input.outboundDate,
      return_date: input.returnDate, type: input.returnDate ? 1 : 2, ...passengerParams(input),
    }, validateFlight), 10, `departureId='JFK', arrivalId='LHR', outboundDate='${daysFromNow(30)}'`);
}

export function travelExploreSearch(options: ToolOptions = {}) {
  const schema = z.strictObject({
    departureId: airport.describe(airportDescription), arrivalId: airport.optional(),
    arrivalAreaId: z.string().trim().min(1).optional().describe('Region or country KGMID; mutually exclusive with arrivalId.'),
    outboundDate: date.optional(), returnDate: date.optional(), ...passengers,
  }).refine((input) => !(input.arrivalId && input.arrivalAreaId), { message: 'arrivalId and arrivalAreaId cannot be combined.' })
    .refine((input) => !input.returnDate || (!!input.outboundDate && input.returnDate >= input.outboundDate), { message: 'returnDate requires outboundDate and must not precede it.' });
  return makeTool(options, 'travel_explore_search', 'Explore destinations and fares from a departure airport with optional destination, regional, and date constraints.', schema,
    (input, runtime) => runtime.execute('google_travel_explore', {
      departure_id: input.departureId, arrival_id: input.arrivalId, arrival_area_id: input.arrivalAreaId,
      outbound_date: input.outboundDate, return_date: input.returnDate,
      type: input.outboundDate ? (input.returnDate ? 1 : 2) : undefined, ...passengerParams(input),
    }, (params) => { validateFlight(params); conflict(params, 'travel_mode', ['interest']); }),
    50, "departureId='JFK', arrivalAreaId='/m/02j9z'");
}

// WHATWG parsing alone accepts `https:///path` and drops embedded newlines, so check the shape first.
const isHttpUrl = (value: string) => /^https?:\/\/[^\s/?#]/i.test(value) && !/\s/.test(value) && URL.canParse(value);
const pageUrl = z.string().trim().refine(isHttpUrl, { message: 'url must be an absolute http(s) URL without whitespace.' })
  .describe('The absolute http(s) URL to extract.');

function extractTool(options: ExtractToolOptions, operation: ExtractOperation, name: string, description: string) {
  const params = options.defaultParams ?? {};
  if (Object.hasOwn(params, 'mode') && params.mode !== operation) throw new TypeError(`${name} supports only mode='${operation}' in defaultParams.`);
  if (operation === 'crawl') {
    for (const [field, min, max] of [['max_pages', 1, 100], ['max_depth', 0, 3]] as const) {
      const value = params[field];
      if (Object.hasOwn(params, field) && !(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max)) {
        throw new TypeError(`${field} must be an integer from ${min} to ${max}.`);
      }
    }
  }
  // SerpApi fetches the page(s) during the request, so allow more time than a search.
  return makeTool({ ...options, timeout: options.timeout ?? 120_000 }, name, description, z.strictObject({ url: pageUrl }),
    ({ url }, runtime) => runtime.extract(operation, url), null, "url='https://example.com'");
}

export function webFetch(options: ExtractToolOptions = {}) {
  return extractTool(options, 'scrape', 'web_fetch', 'Extract the content of a public web page from its absolute http(s) URL.');
}

export function webMap(options: ExtractToolOptions = {}) {
  return extractTool(options, 'map', 'web_map', 'Discover URLs on a public website from its links and sitemaps.');
}

export function webCrawl(options: ExtractToolOptions = {}) {
  return extractTool(options, 'crawl', 'web_crawl',
    'Follow links on a public website and read multiple pages. Each successfully extracted page costs one search credit.');
}