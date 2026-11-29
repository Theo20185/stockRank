/**
 * Exclusion-band (hysteresis) state machine for the basket backtest
 * (scripts/backtest-band.ts).
 *
 * A policy is a pair of percentile lines over the eligible cohort's
 * composite scores:
 *
 *   exitPct  — a HELD name is sold when its composite falls into the
 *              bottom `exitPct` of the cohort.
 *   enterPct — an EXCLUDED name is bought back only when its composite
 *              rises OUT of the bottom `enterPct`. A name first seen
 *              (initial portfolio, index join, data reappearing) is
 *              held only if it is above the enter line — "buy only
 *              above X%".
 *
 * exitPct === enterPct degenerates to the memoryless single line —
 * production `bucketRows`' bottom-decile cut when both are 0.10.
 *
 * Cutoff semantics mirror packages/ranking/src/buckets.ts exactly:
 * cutoff value = ascending composites[ceil(n*pct) - 1]; a name is in
 * the zone when composite <= cutoff (ties at the line are out).
 *
 * Universe membership changes (index adds/drops, §4 floor
 * transitions, data gaps) are tracked as `universe-*` events and
 * deliberately NOT counted as policy churn: they hit every policy
 * identically, and the question under test is how much churn the
 * band lines themselves generate. A name that leaves the eligible
 * set loses its state; on reappearance it re-initializes via the
 * enter rule.
 */

export type BandPolicy = {
  name: string;
  /** Sell a held name when it falls into the bottom `exitPct`. */
  exitPct: number;
  /** Buy a name only when it is out of the bottom `enterPct`. */
  enterPct: number;
};

export type PanelDate = {
  date: string;
  /** Eligible cohort at this date (classifyRow !== "avoid", composite > 0). */
  eligible: Array<{ symbol: string; composite: number }>;
};

export type MembershipEventKind =
  | "policy-sell"
  | "policy-buy"
  | "universe-enter-held"
  | "universe-enter-excluded"
  | "universe-exit";

export type MembershipEvent = {
  date: string;
  symbol: string;
  kind: MembershipEventKind;
};

export type BandSimResult = {
  policy: BandPolicy;
  /** Held set per panel date (keyed by date, insertion order = panel order). */
  heldByDate: Map<string, Set<string>>;
  events: MembershipEvent[];
  policySells: number;
  policyBuys: number;
  /** Policy-buys of names that were previously policy-sold — each one
   * completes a sell→rebuy round trip. */
  reentries: number;
  /** Mean over dates of (eligible names not held) / (eligible names). */
  avgExcludedShare: number;
};

/**
 * Bottom-percentile cutoff value, mirroring bucketRows: the value at
 * index ceil(n*pct)-1 of the ascending composite list. Names with
 * composite <= cutoff are in the bottom-pct zone. Returns -Infinity
 * (empty zone) for pct <= 0 or an empty cohort.
 */
export function bottomCutoff(compositesAsc: number[], pct: number): number {
  if (compositesAsc.length === 0 || pct <= 0) return -Infinity;
  const idx = Math.max(0, Math.ceil(compositesAsc.length * pct) - 1);
  return compositesAsc[Math.min(idx, compositesAsc.length - 1)]!;
}

export function simulateBand(
  panel: PanelDate[],
  policy: BandPolicy,
): BandSimResult {
  if (policy.enterPct < policy.exitPct) {
    throw new Error(
      `${policy.name}: enterPct (${policy.enterPct}) must be >= exitPct (${policy.exitPct})`,
    );
  }
  const heldByDate = new Map<string, Set<string>>();
  const events: MembershipEvent[] = [];
  /** Current state per symbol: true = held, false = excluded.
   * Absent = not currently in the eligible universe. */
  const state = new Map<string, boolean>();
  /** Symbols with a past policy-sell — for round-trip counting. */
  const policySold = new Set<string>();

  let policySells = 0;
  let policyBuys = 0;
  let reentries = 0;
  let excludedShareSum = 0;

  for (const { date, eligible } of panel) {
    const asc = eligible.map((e) => e.composite).sort((a, b) => a - b);
    const exitCutoff = bottomCutoff(asc, policy.exitPct);
    const enterCutoff = bottomCutoff(asc, policy.enterPct);

    const present = new Set<string>();
    const held = new Set<string>();

    for (const { symbol, composite } of eligible) {
      present.add(symbol);
      const prev = state.get(symbol);
      let now: boolean;
      if (prev === undefined) {
        // First sight (or re-sight after a universe exit): enter rule.
        now = composite > enterCutoff;
        events.push({
          date,
          symbol,
          kind: now ? "universe-enter-held" : "universe-enter-excluded",
        });
      } else if (prev) {
        // Held: sell only through the exit line.
        now = composite > exitCutoff;
        if (!now) {
          events.push({ date, symbol, kind: "policy-sell" });
          policySells += 1;
          policySold.add(symbol);
        }
      } else {
        // Excluded: buy only above the enter line.
        now = composite > enterCutoff;
        if (now) {
          events.push({ date, symbol, kind: "policy-buy" });
          policyBuys += 1;
          if (policySold.has(symbol)) reentries += 1;
        }
      }
      state.set(symbol, now);
      if (now) held.add(symbol);
    }

    // Universe exits: symbols with state that are no longer eligible.
    for (const symbol of [...state.keys()]) {
      if (!present.has(symbol)) {
        events.push({ date, symbol, kind: "universe-exit" });
        state.delete(symbol);
      }
    }

    heldByDate.set(date, held);
    if (eligible.length > 0) {
      excludedShareSum += (eligible.length - held.size) / eligible.length;
    }
  }

  return {
    policy,
    heldByDate,
    events,
    policySells,
    policyBuys,
    reentries,
    avgExcludedShare: panel.length > 0 ? excludedShareSum / panel.length : 0,
  };
}
