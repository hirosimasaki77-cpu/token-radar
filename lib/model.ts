// Token Radar — the ranking engine ("radar-2").
//
// A sealed snapshot goes in, a ranked board comes out. The board always holds
// every slug the snapshot's watchlist names (that list is a floor, not a
// ceiling), plus the early radar: pre-token protocols under the floor, taken
// by TVL. Anything whose token already trades is put to one side as the live
// set, where the market's own capitalisation is shown instead of a guess.
//
// One formula scores every protocol, built only from the snapshot's numbers:
//
//   base       = tvl_usd * BASE
//   growth     = change_7d pinned inside [GROWTH_LO, GROWTH_HI]
//   growthMul  = 1 + (growth / 100) * GROWTH_W
//   season     = SEASON_LO + min(age_days, SEASON_SPAN) / SEASON_SPAN * SEASON_W
//                (age_days unknown: FALLBACK_AGE)
//   reach      = 1 + REACH_STEP * min(max(chains - 1, 0), REACH_MAX)
//   implied    = max(1, round(base * growthMul * season * reach))
//
// Four inputs, each with a reason. TVL is the size of the business a token
// would price. Seven-day growth is which way that business is heading. Age
// with no token is how long the launch has been held back — a longer wait
// with the protocol still standing counts as seasoning. Chain count is
// distribution: a protocol already on several chains reaches more wallets.
// Bigger, growing, seasoned, widely spread — that launch is worth more.
//
// Farm plans come from the same record, not from a hand-written list: the
// category chooses the move, TVL chooses the stake, age chooses the hold,
// chains choose the venue. No protocol name is ever special-cased.

/** A single protocol as the sealed snapshot records it. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot document, whole. */
export interface SnapshotDoc {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/** The radar-2 tuning numbers, exactly as the dashboard prints them. */
export interface RadarParams {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_step: number;
  breadth_cap: number;
}

export const PARAMS: RadarParams = {
  base_multiple: 0.3, // TVL is priced at thirty cents on the dollar
  growth_weight: 0.6, // only sixty percent of the weekly move is trusted
  growth_floor: -50, // weekly moves are pinned to this band
  growth_cap: 150,
  maturity_floor: 0.55, // a newborn protocol still keeps over half its base
  maturity_range: 0.45, // seasoning can add the other forty-five percent
  maturity_days: 730, // seasoning stops accruing after two years
  unknown_age_days: 365, // no listing date: assume one year old
  breadth_step: 0.02, // each extra chain adds two percent
  breadth_cap: 5, // breadth stops counting after six chains
};

/** The label the dashboard shows next to the formula. */
export const MODEL_LABEL = 'radar-2';

/** How many early rows the radar may carry at most. */
export const EARLY_LIMIT = 200;

/** How many live-token protocols the dashboard's Live tab may carry. */
export const LIVE_LIMIT = 24;

/** One farm step: the move, what it costs, and how long it takes. */
export interface FarmAction {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json. */
export interface BoardEntry {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** A board row trimmed down for the dashboard's data.js. */
export interface CompactEntry {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
}

/** A live-token protocol, for the dashboard's Live tab. */
export interface LiveEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs, in one payload. */
export interface DashboardPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  model: RadarParams;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: CompactEntry[];
  live: LiveEntry[];
}

/** Thrown when a snapshot file is not one this engine can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MS_PER_DAY = 86_400_000;

/** `value` when it is a finite number, `fallback` otherwise. */
function asFinite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Four-decimal rounding, for the multipliers the board prints. */
function to4dp(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/** Slug order as a tiebreak: the smaller slug wins, deterministically. */
function slugOrder(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Whole days from `listedAt` to `asOf`, never below zero; null when either
 * date is missing or unparseable.
 */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(asOf + 'T00:00:00Z');
  const start = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / MS_PER_DAY));
}

/** The score breakdown for one protocol: value, multipliers, age. */
export interface ScoreBreakdown {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
}

/** Score one protocol with the radar-2 formula. */
export function scoreProtocol(
  protocol: ProtocolRecord,
  asOf: string,
  params: RadarParams,
): ScoreBreakdown {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = asFinite(protocol.change_7d, 0);
  const growthPct = Math.max(params.growth_floor, Math.min(params.growth_cap, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * params.growth_weight;
  const seasonAge = age === null ? params.unknown_age_days : age;
  const cappedAge = Math.max(0, Math.min(seasonAge, params.maturity_days));
  const maturityMult = params.maturity_floor + (cappedAge / params.maturity_days) * params.maturity_range;
  const extraChains = Math.max(0, Math.min(protocol.chains.length - 1, params.breadth_cap));
  const breadthMult = 1 + params.breadth_step * extraChains;
  const base = protocol.tvl_usd * params.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, age };
}

/**
 * A name ending in a release marker is a versioned pool of some other
 * protocol, not a protocol of its own — DefiLlama's own convention.
 */
const VERSION_SUFFIX = new RegExp('\\s(V\\d+(\\.\\d+)?|v\\d+(\\.\\d+)?|\\d+\\.\\d+)$');

/** True when the record shows no token at all: no cap, no id, no symbol. */
export function hasNoToken(p: ProtocolRecord): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** True when a protocol may be ranked: pre-token, not an exchange, not a versioned pool. */
export function canRank(p: ProtocolRecord): boolean {
  return hasNoToken(p) && p.category !== 'CEX' && !VERSION_SUFFIX.test(p.name);
}

/** Index the snapshot's protocols by slug for the watchlist lookup. */
function indexBySlug(protocols: ProtocolRecord[]): Map<string, ProtocolRecord> {
  const index = new Map<string, ProtocolRecord>();
  for (const p of protocols) index.set(p.slug, p);
  return index;
}

/** The ranked board, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: SnapshotDoc, params: RadarParams = PARAMS): BoardEntry[] {
  const index = indexBySlug(snapshot.protocols);
  const picked = new Map<string, ProtocolRecord>();
  // The watchlist is the floor: every slug it names gets ranked, no exceptions.
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  // The early radar: rankable pre-token protocols under the floor, by TVL.
  // Anything already picked stays picked; early rows only add to the floor.
  const early = snapshot.protocols
    .filter((p) => !picked.has(p.slug) && canRank(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || slugOrder(a.slug, b.slug))
    .slice(0, EARLY_LIMIT);
  for (const p of early) picked.set(p.slug, p);

  const scored = [...picked.values()].map((proto) => {
    const score = scoreProtocol(proto, snapshot.as_of, params);
    return { proto, score };
  });
  scored.sort((a, b) => b.score.implied - a.score.implied || slugOrder(a.proto.slug, b.proto.slug));
  return scored.map((item, i) => {
    const place = i + 1;
    const proto = item.proto;
    const score = item.score;
    const entry: BoardEntry = {
      rank: place, slug: proto.slug, name: proto.name, category: proto.category,
      chains: proto.chains, tvl_usd: proto.tvl_usd, change_7d: proto.change_7d,
      mcap_usd: proto.mcap_usd, listed_at: proto.listed_at, gecko_id: proto.gecko_id,
      symbol: proto.symbol, token_status: 'pre-token', age_days: score.age,
      implied_value_usd: score.implied,
      model: {
        base_multiple: params.base_multiple, growth_pct: score.growthPct,
        growth_multiplier: to4dp(score.growthMult), maturity_multiplier: to4dp(score.maturityMult),
        breadth_multiplier: to4dp(score.breadthMult), age_days: score.age,
      },
      farm_steps: farmPlan(proto, score.age).map(joinStep),
    };
    return entry;
  });
}

/**
 * One farm step flattened to a single string — action, cost, time — kept
 * inside the gate's 20..600 characters.
 */
export function joinStep(step: FarmAction): string {
  let flat = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (flat.length > 600) flat = flat.slice(0, 596) + '...';
  if (flat.length < 20) flat += ' Keep the position open and check the protocol\u2019s own page.';
  return flat;
}

/** The first chain a protocol names, or a neutral fallback. */
function firstChain(p: ProtocolRecord): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The stake one farm position needs, sized from the protocol's own TVL. */
function stakeFor(p: ProtocolRecord): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/**
 * How long to hold, from the protocol's age: a younger protocol needs a
 * longer qualifying window before the position counts.
 */
function holdFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

interface ActionRule {
  match: (category: string) => boolean;
  write: (name: string, stake: number, chain: string) => string;
}

/**
 * The category's one move, as a table checked top to bottom — first match
 * wins. Each entry only reads the category; the protocol name is never
 * special-cased.
 */
const ACTION_TABLE: ActionRule[] = [
  {
    match: (c) => c.includes('lend') || c.includes('cdp') || c.includes('collateral'),
    write: (name, stake, chain) =>
      'Lend $' + stake + ' of USDC into ' + name + ' on ' + chain + ' and leave the supply position open.',
  },
  {
    match: (c) => c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'),
    write: (name, stake, chain) =>
      'Add $' + stake + ' of liquidity to ' + name + "'s deepest pool on " + chain + ' and hold the LP position.',
  },
  {
    match: (c) => c.includes('bridge'),
    write: (name, stake, chain) =>
      'Bridge $' + stake + ' of USDC into ' + chain + ' through ' + name + ', then use the bridged funds inside its app.',
  },
  {
    match: (c) => c.includes('staking') || c.includes('restak'),
    write: (name, stake, chain) =>
      'Stake $' + stake + ' of the chain\'s staking asset through ' + name + ' and keep the receipt token.',
  },
  {
    match: (c) => c.includes('perpetual') || c.includes('derivative'),
    write: (name, stake, chain) =>
      'Post $' + stake + ' of USDC as margin on ' + name + ' and open one small hedged position.',
  },
  {
    match: (c) => c.includes('prediction'),
    write: (name, stake) => 'Fund an account with $' + stake + ' and take one market position on ' + name + '.',
  },
  {
    match: (c) => c.includes('curator') || c.includes('allocator'),
    write: (name, stake, chain) =>
      'Deposit $' + stake + ' into a ' + name + ' vault on ' + chain + ' and hold the vault shares.',
  },
  {
    match: (c) => c.includes('stable'),
    write: (name, stake, chain) =>
      'Mint or deposit $' + stake + ' of the stable asset through ' + name + ' on ' + chain + '.',
  },
  {
    match: (c) => c.includes('rwa'),
    write: (name, stake, chain) =>
      'Mint $' + stake + ' of the protocol\'s yield-bearing asset on ' + chain + ' and hold it.',
  },
  {
    match: (c) => c.includes('insurance'),
    write: (name, stake, chain) =>
      'Buy $' + stake + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.',
  },
  {
    match: (c) => c.includes('liquid'),
    write: (name, stake, chain) =>
      'Deposit $' + stake + ' of the liquid staking asset into ' + name + ' on ' + chain + ' and hold the receipt.',
  },
];

/** The category's one action, falling back to a plain deposit. */
function actionFor(p: ProtocolRecord, stake: number, chain: string): string {
  const category = (p.category ?? '').toLowerCase();
  for (const rule of ACTION_TABLE) {
    if (rule.match(category)) return rule.write(p.name, stake, chain);
  }
  return 'Deposit $' + stake + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.';
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time,
 * derived from the protocol's own record (category, chains, TVL, age).
 */
export function farmPlan(p: ProtocolRecord, age: number | null): FarmAction[] {
  const chain = firstChain(p);
  const stake = stakeFor(p);
  const hold = holdFor(age);
  const move = actionFor(p, stake, chain);
  const gas = stake >= 150 ? 8 : 4;
  return [
    {
      text: 'Open a fresh wallet that holds only the funds you plan to farm, and store its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: move,
      cost: '$' + stake + ' of capital and about $' + gas + ' of gas',
      time: '15 minutes to set up',
    },
    {
      text: 'Do one qualifying action each week \u2014 a deposit, a borrow, a swap, or a vote \u2014 so the wallet stays active.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: 'Hold the position for at least ' + hold + ' days, so the activity is counted in more than one snapshot.',
      cost: 'the $' + stake + ' stays in the position',
      time: hold + ' days',
    },
    {
      text: 'Before withdrawing, open the protocol\u2019s own points or rewards page and claim only from the link it publishes.',
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Log the wallet, the dates, and every transaction, so you can repeat the position or unwind it cleanly.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, biggest market cap first, for the Live tab. */
export function liveEntries(snapshot: SnapshotDoc): LiveEntry[] {
  return snapshot.protocols
    .filter((p) => !hasNoToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_LIMIT)
    .map((p) => ({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
    }));
}

/** A board row trimmed to the compact form data.js carries. */
export function compactRow(row: BoardEntry): CompactEntry {
  return {
    rank: row.rank, slug: row.slug, name: row.name, category: row.category,
    chains: row.chains, tvl_usd: row.tvl_usd, change_7d: row.change_7d,
    mcap_usd: row.mcap_usd, listed_at: row.listed_at, age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
  };
}

/** Everything the dashboard renders, built from the snapshot. */
export function buildRadar(
  snapshot: SnapshotDoc,
  params: RadarParams = PARAMS,
): { board: BoardEntry[]; radar: DashboardPayload } {
  const board = buildBoard(snapshot, params);
  const live = liveEntries(snapshot);
  const onWatchlist = new Set(snapshot.watchlist);
  let early = 0;
  for (const row of board) {
    if (!onWatchlist.has(row.slug)) early += 1;
  }
  const radar: DashboardPayload = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model: params, model_version: MODEL_LABEL, watchlist_size: snapshot.watchlist.length,
    board_size: board.length, early_size: early, live_size: live.length,
    rows: board.map(compactRow), live,
  };
  return { board, radar };
}

/** A field that must be an object, or the snapshot is refused. */
function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SnapshotError('snapshot.json: ' + what + ' is not an object');
  }
  return value as Record<string, unknown>;
}

/** A string field, or null when it is absent or not a string. */
function asText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** A finite-number field, or null when it is absent or not finite. */
function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The snapshot out of a file's text, refused unless it has the shape the engine scores. */
export function parseSnapshot(text: string): SnapshotDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  const doc = asRecord(raw, 'the snapshot');
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof doc.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = doc.protocols.map((value, i) => {
    const p = asRecord(value, 'protocol ' + i);
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError('snapshot.json: protocol ' + i + ' lacks a slug, a name or a TVL');
    }
    const record: ProtocolRecord = {
      slug: p.slug, name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd, change_7d: asNumber(p.change_7d), mcap_usd: asNumber(p.mcap_usd),
      listed_at: asText(p.listed_at), gecko_id: asText(p.gecko_id), symbol: asText(p.symbol),
    };
    return record;
  });
  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

/**
 * Why a board is not one the gate will take, or null when it passes:
 * watchlist coverage, ranks 1..n, strongest first, values that actually
 * differ, and farm steps inside 3..12 steps of 20..600 characters.
 */
export function boardIssue(board: BoardEntry[], snapshot: SnapshotDoc): string | null {
  const present = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !present.has(s));
  if (missing.length > 0) {
    const shown = missing.slice(0, 5).join(', ');
    return 'the board misses ' + missing.length + ' watchlist slug' + (missing.length === 1 ? '' : 's') + ': ' + shown;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return 'rank ' + (i + 1) + ' is ' + ranks[i];
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return 'row ' + (i + 1) + ' outranks row ' + i + ' on implied value';
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all ' + board.length + ' rows share the same implied value $' + board[0]!.implied_value_usd + ': a board that ranks nothing by value is not a ranking';
  }
  for (const row of board) {
    const steps = row.farm_steps;
    if (steps.length < 3 || steps.length > 12) return row.slug + ' has ' + steps.length + ' farm steps';
    for (const step of steps) {
      if (step.length < 20 || step.length > 600) return row.slug + ' has a farm step of ' + step.length + ' characters';
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return row.slug + ' has implied value ' + row.implied_value_usd;
    }
  }
  return null;
}

/**
 * data.js: the dashboard's whole dataset as one script — a single global,
 * no fetch, no network.
 */
export function dataScript(radar: DashboardPayload): string {
  return 'window.RADAR=' + JSON.stringify(radar) + ';\n';
}
