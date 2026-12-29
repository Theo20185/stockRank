import { describe, expect, it } from "vitest";
import {
  mapChartToMarketRegimeArtifact,
  type RegimeChartResult,
} from "./mapper.js";

/**
 * Synthetic yahoo-finance2 chart results. NYSE regular session:
 * 09:30–16:00 ET. gmtoffset is −18000 (EST, UTC−5) in these fixtures,
 * so exchange-local day = UTC epoch shifted back 5 hours.
 */
const EST = -18000;

/** A daily bar as yahoo-finance2 returns it: date = session open. */
function bar(dateUtc: string, close: number | null) {
  return { date: new Date(dateUtc), close };
}

function chart(
  quotes: Array<{ date: Date; close: number | null }>,
  meta: Partial<RegimeChartResult["meta"]> = {},
): RegimeChartResult {
  return {
    quotes,
    meta: {
      regularMarketPrice: 6000,
      regularMarketTime: new Date("2026-12-11T21:00:00Z"), // 16:00 ET Fri
      gmtoffset: EST,
      currentTradingPeriod: {
        regular: { end: new Date("2026-12-11T21:00:00Z") },
      },
      ...meta,
    },
  };
}

const RETRIEVED = new Date("2026-12-12T01:00:00Z");

describe("mapChartToMarketRegimeArtifact — bar mapping", () => {
  it("maps bars to exchange-local dates using gmtoffset", () => {
    // 14:30 UTC = 09:30 ET on Dec 10; 02:00 UTC Dec 11 = 21:00 ET Dec 10.
    const result = mapChartToMarketRegimeArtifact(
      chart([bar("2026-12-10T14:30:00Z", 5900), bar("2026-12-11T02:00:00Z", 5910)]),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.closes.map((c) => c.date)).toEqual(["2026-12-10"]);
    // Same exchange-local day: the later bar wins.
    expect(result.closes[0]!.close).toBe(5910);
  });

  it("drops bars with null closes and sorts ascending", () => {
    const result = mapChartToMarketRegimeArtifact(
      chart([
        bar("2026-12-10T14:30:00Z", 5900),
        bar("2026-12-08T14:30:00Z", 5800),
        bar("2026-12-09T14:30:00Z", null),
      ]),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.closes.map((c) => c.date)).toEqual([
      "2026-12-08",
      "2026-12-10",
    ]);
  });

  it("keeps only the most recent maxBars completed closes", () => {
    const quotes = Array.from({ length: 10 }, (_, i) =>
      bar(`2026-11-${String(10 + i).padStart(2, "0")}T14:30:00Z`, 5000 + i),
    );
    const result = mapChartToMarketRegimeArtifact(
      chart(quotes),
      "^GSPC",
      RETRIEVED,
      { maxBars: 3 },
    );
    expect(result.closes.map((c) => c.close)).toEqual([5007, 5008, 5009]);
  });

  it("carries symbol, retrievedAt, and the quote fields", () => {
    const result = mapChartToMarketRegimeArtifact(
      chart([bar("2026-12-10T14:30:00Z", 5900)], {
        regularMarketPrice: 6123.45,
        regularMarketTime: new Date("2026-12-11T20:59:58Z"),
      }),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.schemaVersion).toBe(1);
    expect(result.symbol).toBe("^GSPC");
    expect(result.retrievedAt).toBe("2026-12-12T01:00:00.000Z");
    expect(result.currentPrice).toBe(6123.45);
    expect(result.currentPriceTime).toBe("2026-12-11T20:59:58.000Z");
  });

  it("nulls the quote fields when meta lacks them", () => {
    const result = mapChartToMarketRegimeArtifact(
      chart([bar("2026-12-10T14:30:00Z", 5900)], {
        regularMarketPrice: undefined,
        regularMarketTime: undefined,
      }),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.currentPrice).toBeNull();
    expect(result.currentPriceTime).toBeNull();
  });
});

describe("mapChartToMarketRegimeArtifact — partial current-day bar", () => {
  it("marks the trailing bar partial while the session is in progress", () => {
    // Fetch mid-session Friday: last trade 14:00 ET < 16:00 ET close.
    const result = mapChartToMarketRegimeArtifact(
      chart(
        [
          bar("2026-12-10T14:30:00Z", 5900),
          bar("2026-12-11T14:30:00Z", 5950), // today's in-progress bar
        ],
        {
          regularMarketTime: new Date("2026-12-11T19:00:00Z"), // 14:00 ET
          currentTradingPeriod: {
            regular: { end: new Date("2026-12-11T21:00:00Z") },
          },
        },
      ),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.closes).toEqual([
      { date: "2026-12-10", close: 5900 },
      { date: "2026-12-11", close: 5950, complete: false },
    ]);
  });

  it("keeps the trailing bar complete after the session close", () => {
    // Last regular trade stamped at/after the session end.
    const result = mapChartToMarketRegimeArtifact(
      chart(
        [bar("2026-12-10T14:30:00Z", 5900), bar("2026-12-11T14:30:00Z", 5950)],
        {
          regularMarketTime: new Date("2026-12-11T21:00:02Z"),
          currentTradingPeriod: {
            regular: { end: new Date("2026-12-11T21:00:00Z") },
          },
        },
      ),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.closes[1]).toEqual({ date: "2026-12-11", close: 5950 });
  });

  it("keeps a Friday bar complete when fetched on the weekend", () => {
    // Saturday fetch: regularMarketTime is Friday's close, ≥ regular.end.
    const result = mapChartToMarketRegimeArtifact(
      chart([bar("2026-12-11T14:30:00Z", 5950)], {
        regularMarketTime: new Date("2026-12-11T21:00:00Z"),
        currentTradingPeriod: {
          regular: { end: new Date("2026-12-11T21:00:00Z") },
        },
      }),
      "^GSPC",
      new Date("2026-12-12T18:00:00Z"),
    );
    expect(result.closes[0]).toEqual({ date: "2026-12-11", close: 5950 });
  });

  it("keeps the prior-day bar complete when fetched premarket the next morning", () => {
    // 07:41 ET Tue fetch: Monday's bar trails, regularMarketTime is
    // Monday's final print (16:36 ET), but Yahoo has rolled
    // currentTradingPeriod to TUESDAY's session. Monday's session is
    // provably over. (2026-12-29 incident: the first premarket refresh
    // marked Dec 28 partial and the page fell back to Dec 24.)
    const result = mapChartToMarketRegimeArtifact(
      chart(
        [
          bar("2026-12-24T14:30:00Z", 7430.93),
          bar("2026-12-28T14:30:00Z", 7418.97),
        ],
        {
          regularMarketTime: new Date("2026-12-28T21:36:52Z"), // 16:36 ET Mon
          currentTradingPeriod: {
            regular: { end: new Date("2026-12-29T21:00:00Z") }, // Tuesday
          },
        },
      ),
      "^GSPC",
      new Date("2026-12-29T12:41:11Z"),
    );
    expect(result.closes[1]).toEqual({ date: "2026-12-28", close: 7418.97 });
  });

  it("keeps a Friday bar complete when the weekend fetch advertises Monday's session", () => {
    const result = mapChartToMarketRegimeArtifact(
      chart([bar("2026-12-11T14:30:00Z", 5950)], {
        regularMarketTime: new Date("2026-12-11T21:00:00Z"),
        currentTradingPeriod: {
          regular: { end: new Date("2026-12-14T21:00:00Z") }, // Monday
        },
      }),
      "^GSPC",
      new Date("2026-12-12T18:00:00Z"),
    );
    expect(result.closes[0]).toEqual({ date: "2026-12-11", close: 5950 });
  });

  it("is conservative when regular.end is missing: same-day bar is partial", () => {
    const result = mapChartToMarketRegimeArtifact(
      chart([bar("2026-12-11T14:30:00Z", 5950)], {
        regularMarketTime: new Date("2026-12-11T19:00:00Z"),
        currentTradingPeriod: undefined,
      }),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.closes[0]!.complete).toBe(false);
  });

  it("is conservative when the trading period predates the bar: same-day bar stays partial", () => {
    // Session-end metadata older than the trailing bar proves nothing
    // about that bar's session.
    const result = mapChartToMarketRegimeArtifact(
      chart([bar("2026-12-11T14:30:00Z", 5950)], {
        regularMarketTime: new Date("2026-12-11T19:00:00Z"),
        currentTradingPeriod: {
          regular: { end: new Date("2026-12-10T21:00:00Z") },
        },
      }),
      "^GSPC",
      RETRIEVED,
    );
    expect(result.closes[0]!.complete).toBe(false);
  });

  it("a partial trailing bar does not consume a maxBars slot", () => {
    const quotes = [
      ...Array.from({ length: 4 }, (_, i) =>
        bar(`2026-12-${String(7 + i).padStart(2, "0")}T14:30:00Z`, 5000 + i),
      ),
      bar("2026-12-11T14:30:00Z", 5999), // in-progress
    ];
    const result = mapChartToMarketRegimeArtifact(
      chart(quotes, {
        regularMarketTime: new Date("2026-12-11T19:00:00Z"),
      }),
      "^GSPC",
      RETRIEVED,
      { maxBars: 3 },
    );
    // 3 completed closes kept, plus the trailing partial bar.
    expect(result.closes.map((c) => c.close)).toEqual([5001, 5002, 5003, 5999]);
    expect(result.closes[3]!.complete).toBe(false);
  });
});
