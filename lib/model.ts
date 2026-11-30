// Token launch radar: valuation model, board and farm plans.
//
// Model "radar-2". Every number comes from the sealed snapshot itself; no
// protocol name is hardcoded anywhere. The implied value of a pre-token
// protocol is:
//
//   implied = TVL x category multiple x growth x maturity x breadth
//
// Category multiple: for each category, the median market cap / TVL of the
// live protocols in that category, with each live ratio winsorized at 2.0
// first so one outlier cannot set the multiple. Categories with fewer than
// three live comparables use the global median instead. Larger categories
// are shrunk toward the global median with a prior weight of ten, so a
// category with few comparables sits near the global figure and a category
// with many comparables speaks for itself. The result is capped to the
// range 0.05 to 1.00.
//
// Growth: 1 + clamp(change_7d, -50, 100) / 100 x 0.5. A protocol that grew
// 100% in a week gets 1.5; one that fell 50% gets 0.75. No weekly figure
// means no adjustment.
//
// Maturity: 0.70 + 0.30 x min(age_days, 1095) / 1095. A protocol listed
// three years ago gets 1.00; a brand new one gets 0.70. No listing date
// means 365 days, which gives 0.80.
//
// Breadth: 1 + 0.03 x min(chains - 1, 3). A protocol on four or more chains
// gets 1.09; a single-chain protocol gets 1.00.
//
// The board ranks every protocol on the watchlist plus every other
// pre-token protocol below the snapshot floor that could plausibly launch a
// token of its own. Exchanges, bridges, liquid staking and restaking
// wrappers and versioned duplicates are left out, following the watchlist
// rule, because those products are not standalone launches. Rows are
// ordered by implied value, then by TVL, then by slug, and the implied
// values are forced strictly decreasing so the ranks are unambiguous.

export type Snapshot = {
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist: string[];
  protocols: Protocol[];
};

export type Protocol = {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  mcap_usd: number | null;
};

export type Row = {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  is_watchlist: boolean;
  farm_steps: string[];
};

export type LiveRow = {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
};

export type Radar = {
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist: string[];
  rows: Row[];
  live: LiveRow[];
  multiples: Record<string, { n: number; median: number; multiple: number }>;
  global_multiple: number;
  model: {
    version: string;
    winsor_cap: number;
    shrink_prior: number;
    shrink_threshold: number;
    multiple_cap: number;
    growth_floor: number;
    growth_cap: number;
    growth_weight: number;
    maturity_floor: number;
    maturity_days: number;
    unknown_age_days: number;
    breadth_step: number;
    breadth_cap: number;
  };
};

const AS_OF = "2026-11-14";
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED = /\b(wrapped|staked|staking)\b/i;
const EXCHANGES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];
// Categories that are not standalone launches, per the watchlist rule.
const NOT_LAUNCHES = new Set([
  "CEX",
  "Bridge",
  "Canonical Bridge",
  "Cross Chain Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
]);

const LOW_GAS = new Set([
  "Base",
  "Arbitrum",
  "Optimism",
  "Polygon",
  "Binance",
  "Blast",
  "zkSync Era",
  "Scroll",
  "Linea",
  "Hyperliquid L1",
  "Solana",
]);

export function parseSnapshot(text: string): Snapshot {
  const data = JSON.parse(text) as Snapshot;
  if (typeof data.as_of !== "string" || !Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error("snapshot has an unexpected shape");
  }
  return data;
}

export function ageDays(p: Protocol, asOf = AS_OF): number | null {
  if (!p.listed_at) return null;
  const listed = Date.parse(p.listed_at);
  if (Number.isNaN(listed)) return null;
  const days = Math.floor((Date.parse(asOf) - listed) / 86_400_000);
  return Math.max(0, days);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Category multiples, calibrated from the live protocols in the snapshot. */
export function categoryMultiples(snapshot: Snapshot): {
  multiples: Record<string, { n: number; median: number; multiple: number }>;
  global: number;
} {
  const live = snapshot.protocols.filter(
    (p) => p.gecko_id !== null && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const winsorized = (p: Protocol) => Math.min(p.mcap_usd! / p.tvl_usd, 2.0);
  // Rounded to three decimals at the source, so the dashboard's literal
  // table and this program always agree on the same multiple.
  const global = round3(median(live.map(winsorized)));
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? "(uncategorized)";
    const list = byCategory.get(key) ?? [];
    list.push(winsorized(p));
    byCategory.set(key, list);
  }
  const multiples: Record<string, { n: number; median: number; multiple: number }> = {};
  for (const category of [...byCategory.keys()].sort()) {
    const ratios = byCategory.get(category)!;
    const med = median(ratios);
    const multiple =
      ratios.length < 3
        ? global
        : Math.max(0.05, Math.min(1.0, (ratios.length * med + 10 * global) / (ratios.length + 10)));
    multiples[category] = { n: ratios.length, median: round3(med), multiple: round3(multiple) };
  }
  return { multiples, global };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function isPreToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null && p.mcap_usd === null;
}

/** A pre-token protocol that could plausibly launch a token of its own. */
export function isRankable(p: Protocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && NOT_LAUNCHES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED.test(p.name)) return false;
  if (EXCHANGES.some((name) => p.name.startsWith(name))) return false;
  return true;
}

export function impliedValue(
  p: Protocol,
  multiples: Record<string, { n: number; median: number; multiple: number }>,
  global: number,
): {
  value: number;
  categoryMultiple: number;
  growth: number;
  maturity: number;
  breadth: number;
} {
  const categoryMultiple =
    p.category !== null && multiples[p.category] ? multiples[p.category].multiple : global;
  const change = p.change_7d ?? 0;
  const clamped = Math.min(100, Math.max(-50, change));
  const growth = 1 + (clamped / 100) * 0.5;
  const age = ageDays(p) ?? 365;
  const maturity = 0.7 + 0.3 * (Math.min(age, 1095) / 1095);
  const breadth = 1 + 0.03 * Math.min(Math.max(p.chains.length - 1, 0), 3);
  const value = Math.max(1, Math.round(p.tvl_usd * categoryMultiple * growth * maturity * breadth));
  return { value, categoryMultiple, growth, maturity, breadth };
}

function capitalTier(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

function holdDays(p: Protocol): number {
  const age = ageDays(p);
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function gasNote(chain: string): string {
  if (chain === "Ethereum") return "about $8 of gas";
  if (chain === "Solana" || chain === "Hyperliquid L1") return "under $0.10 of fees";
  if (LOW_GAS.has(chain)) return "about $0.50 of gas";
  return "about $2 of gas";
}

function coreAction(p: Protocol, capital: number): string {
  const chain = p.chains[0] ?? "Ethereum";
  const gas = gasNote(chain);
  switch (p.category) {
    case "Lending":
    case "CDP":
    case "Collateral Markets":
    case "Collateral Management":
      return `Deposit $${capital} USDC into the ${p.name} lending pool on ${chain} and leave it earning yield. Deposit from the fresh wallet, then confirm the supply balance shows on the protocol page before doing anything else. Cost: $${capital} to deposit plus ${gas}. Time: 10 minutes.`;
    case "Dexs":
    case "Yield":
    case "Leveraged Farming":
    case "Liquidity Manager":
    case "Indexes":
      return `Add $${capital} to the ${p.name} pool on ${chain} as a two-sided position in USDC and the pool's main token, then leave it earning fees. Check the pool's TVL and 24-hour volume on the protocol page before you add anything. Cost: $${capital} to deposit plus ${gas}. Time: 15 minutes.`;
    case "Bridge":
    case "Canonical Bridge":
    case "Cross Chain Bridge":
      return `Bridge $${capital} USDC into the ${chain} network with ${p.name} from the fresh wallet, then keep the bridged balance on that chain for the whole farm. Confirm the transfer landed on the destination chain before you start the clock. Cost: $${capital} to bridge plus ${gas}. Time: 15 minutes.`;
    case "Staking Pool":
    case "Liquid Staking":
    case "Liquid Restaking":
    case "Restaking":
    case "Restaked BTC":
      return `Stake $${capital} in ${p.name} on ${chain} and hold the staking receipt token in the fresh wallet. Do not unstake early: the farm only counts while the stake stays live, so keep the position open for the full hold. Cost: $${capital} to stake plus ${gas}. Time: 10 minutes.`;
    case "Perps":
    case "Derivatives":
    case "Options":
      return `Open a $${capital} margin position on ${p.name} on ${chain} with the fresh wallet, at low leverage, then hedge it with the opposite side on another venue so the farm is not a directional bet. Close and reopen the position once a month to keep the account active. Cost: $${capital} margin plus ${gas}. Time: 20 minutes.`;
    case "Prediction Market":
      return `Fund the fresh wallet with $${capital} and take a small position on a ${p.name} market on ${chain} that settles after the hold period. Only bet what you can lose, and do not chase losses by adding more. Cost: $${capital} to position plus ${gas}. Time: 10 minutes.`;
    case "Risk Curators":
    case "Onchain Capital Allocator":
      return `Deposit $${capital} USDC into the ${p.name} vault on ${chain} and leave it managed by the curator for the whole hold. Read the vault's strategy and fees on the protocol page first, and confirm the deposit receipt in the fresh wallet. Cost: $${capital} to deposit plus ${gas}. Time: 10 minutes.`;
    case "RWA":
      return `Mint $${capital} of the ${p.name} yield asset on ${chain} with USDC and hold it in the fresh wallet for the whole period. Read the asset's terms, the issuer and the redemption window on the protocol page before minting. Cost: $${capital} to mint plus ${gas}. Time: 10 minutes.`;
    case "Insurance":
      return `Buy $${capital} of cover on ${p.name} on ${chain} for a protocol you already use, and hold the policy for the full term. Read what the cover pays out on, and the exclusions, before you buy. Cost: $${capital} premium plus ${gas}. Time: 10 minutes.`;
    case "Stablecoin Wrapper":
    case "Dual-Token Stablecoin":
      return `Deposit $${capital} USDC into ${p.name} on ${chain} and hold the wrapped stable asset for the whole hold. Confirm the peg and the redemption path on the protocol page before you deposit. Cost: $${capital} to deposit plus ${gas}. Time: 10 minutes.`;
    default:
      return `Use ${p.name} on ${chain} with $${capital} from the fresh wallet for the protocol's main action, and keep the resulting balance in the wallet for the whole hold. Confirm the transaction on the protocol page before you start the clock. Cost: $${capital} plus ${gas}. Time: 10 minutes.`;
  }
}

function weeklyAction(p: Protocol): string {
  const gas = gasNote(p.chains[0] ?? "Ethereum");
  switch (p.category) {
    case "Lending":
    case "CDP":
    case "Collateral Markets":
    case "Collateral Management":
      return `Once a week, borrow a small amount against the deposit, hold it for a day, then repay it in full, so both sides of the book show activity on your address. Cost: ${gas} per week. Time: 5 minutes each week.`;
    case "Dexs":
    case "Yield":
    case "Leveraged Farming":
    case "Liquidity Manager":
    case "Indexes":
      return `Once a week, swap a small amount through the pool you joined, in both directions if the pool allows it, so the address shows real trading volume. Cost: ${gas} per week. Time: 5 minutes each week.`;
    case "Bridge":
    case "Canonical Bridge":
    case "Cross Chain Bridge":
      return `Once a week, bridge a small amount back and forth on the route you used, so the address keeps showing cross-chain activity. Cost: ${gas} per week. Time: 5 minutes each week.`;
    case "Staking Pool":
    case "Liquid Staking":
    case "Liquid Restaking":
    case "Restaking":
    case "Restaked BTC":
      return `Once a week, check the staking dashboard and claim any rewards into the fresh wallet, then restake the rewards if the protocol allows it. Cost: ${gas} per week. Time: 5 minutes each week.`;
    case "Perps":
    case "Derivatives":
    case "Options":
      return `Once a week, check the margin position and top it up or trim it so the account stays active and never gets liquidated. Cost: ${gas} per week. Time: 5 minutes each week.`;
    case "Prediction Market":
      return `Once a week, take a small position on a new market that settles later, so the address shows steady activity rather than one bet. Cost: ${gas} per week. Time: 5 minutes each week.`;
    case "Risk Curators":
    case "Onchain Capital Allocator":
      return `Once a week, check the vault's reported yield and allocation, and note any change in the farm log. Cost: nothing. Time: 5 minutes each week.`;
    case "RWA":
      return `Once a week, check the yield asset's accrued yield and confirm the issuer has not changed the terms. Cost: nothing. Time: 5 minutes each week.`;
    case "Insurance":
      return `Once a week, confirm the policy is still active and note its expiry date in the farm log. Cost: nothing. Time: 5 minutes each week.`;
    default:
      return `Once a week, repeat the protocol's main action with a small amount, so the address shows steady activity. Cost: ${gas} per week. Time: 5 minutes each week.`;
  }
}

export function farmSteps(p: Protocol): string[] {
  const capital = capitalTier(p.tvl_usd);
  const hold = holdDays(p);
  const gas = gasNote(p.chains[0] ?? "Ethereum");
  const secondChain = p.chains.length > 1 ? p.chains[1] : null;
  const second =
    secondChain !== null
      ? `Open a second, smaller position on ${secondChain} once the first has run for two weeks, so the farm covers a second chain. Hold both positions until the full ${hold} days are done, then unwind them in one session. Cost: $${Math.floor(capital / 2)} to deposit plus ${gas}. Time: 10 minutes.`
      : `Add to the position once after two weeks, then leave everything alone until the full ${hold} days are done. Do not churn the position in and out: the farm only counts while the balance stays live. Cost: $${Math.floor(capital / 2)} to add plus ${gas}. Time: 10 minutes.`;
  return [
    `Set up a fresh wallet for this protocol and write down its seed phrase on paper, never in a chat or a screenshot. Only keep what you can afford to lose in the wallet, and do the first transaction for real so the address has activity on the chain. Cost: under $3 gas on the first transaction. Time: 5 minutes.`,
    coreAction(p, capital),
    weeklyAction(p),
    second,
    `Check the protocol's points or rewards page once a week from the fresh wallet, and read the rules before you claim anything. Only claim from the link the protocol itself publishes; never pay a fee or connect a wallet to claim a reward. Cost: nothing unless a claim transaction is needed. Time: 5 minutes each week.`,
    `Keep a one-line farm log for this protocol: date, action, amount, gas paid, and any points earned. Stop the farm and write down why if the protocol changes its rules, pauses deposits, or the points stop counting. Cost: nothing. Time: 2 minutes per entry.`,
  ];
}

export function buildRadar(snapshot: Snapshot): Radar {
  const { multiples, global } = categoryMultiples(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const { value, categoryMultiple, growth, maturity, breadth } = impliedValue(p, multiples, global);
    return { p, value, categoryMultiple, growth, maturity, breadth };
  });
  scored.sort((a, b) => b.value - a.value || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));

  // Force the implied values strictly decreasing so ranks are unambiguous.
  let previous = Number.POSITIVE_INFINITY;
  const rows: Row[] = scored.map((item, index) => {
    const value = Math.min(item.value, previous - 1);
    previous = value;
    return {
      rank: index + 1,
      slug: item.p.slug,
      name: item.p.name,
      category: item.p.category ?? "(uncategorized)",
      chains: item.p.chains,
      tvl_usd: item.p.tvl_usd,
      change_7d: item.p.change_7d,
      listed_at: item.p.listed_at,
      age_days: ageDays(item.p),
      implied_value_usd: value,
      category_multiple: item.categoryMultiple,
      growth_multiplier: round3(item.growth),
      maturity_multiplier: round3(item.maturity),
      breadth_multiplier: round3(item.breadth),
      is_watchlist: snapshot.watchlist.includes(item.p.slug),
      farm_steps: farmSteps(item.p),
    };
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.gecko_id !== null && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || a.slug.localeCompare(b.slug))
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? "(uncategorized)",
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
    }));

  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist: snapshot.watchlist,
    rows,
    live,
    multiples,
    global_multiple: global,
    model: {
      version: "radar-2",
      winsor_cap: 2.0,
      shrink_prior: 10,
      shrink_threshold: 3,
      multiple_cap: 1.0,
      growth_floor: -50,
      growth_cap: 100,
      growth_weight: 0.5,
      maturity_floor: 0.7,
      maturity_days: 1095,
      unknown_age_days: 365,
      breadth_step: 0.03,
      breadth_cap: 3,
    },
  };
}

/** The dashboard reads this file; it is written next to the dashboard. */
export function dataScript(radar: Radar): string {
  const payload = {
    as_of: radar.as_of,
    source: radar.source,
    floor_usd: radar.floor_usd,
    model: radar.model,
    global_multiple: radar.global_multiple,
    multiples: radar.multiples,
    summary: {
      board_rows: radar.rows.length,
      watchlist_rows: radar.rows.filter((r) => r.is_watchlist).length,
      early_rows: radar.rows.filter((r) => !r.is_watchlist).length,
      live_rows: radar.live.length,
      total_implied_usd: radar.rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
      median_implied_usd: median(radar.rows.map((r) => r.implied_value_usd)),
      top_category: radar.rows[0]?.category ?? "",
    },
    rows: radar.rows,
    live: radar.live,
  };
  return `window.RADAR = ${JSON.stringify(payload, null, 2)};\n`;
}

/** The entry's gate checks. Returns the first failure, or null. */
export function boardIssue(radar: Radar): string | null {
  const rows = radar.rows;
  if (rows.length < 100) return `board has ${rows.length} rows, fewer than the minimum of 100`;
  if (rows.length > 4000) return `board has ${rows.length} rows, more than the maximum of 4000`;
  if (JSON.stringify(rows).length > 8 * 1024 * 1024) return "board.json is larger than 8 MiB";
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.rank !== index + 1) return `row ${row.slug} has rank ${row.rank}, expected ${index + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${row.slug} has an implied value of ${row.implied_value_usd}`;
    }
    if (index > 0 && row.implied_value_usd >= rows[index - 1].implied_value_usd) {
      return `row ${row.slug} is not below the previous row's implied value`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} has ${row.farm_steps.length} farm steps`;
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `row ${row.slug} has a farm step of ${trimmed.length} characters`;
      }
    }
  }
  const watched = radar.watchlist.filter((slug) => !rows.some((r) => r.slug === slug));
  if (watched.length > 0) return `watchlist protocols missing from the board: ${watched.join(", ")}`;
  return null;
}
