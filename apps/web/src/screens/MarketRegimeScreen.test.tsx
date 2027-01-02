import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  MarketRegimeArtifact,
  MarketRegimeClose,
  SafeHarborsArtifact,
} from "@stockrank/core";
import { MarketRegimeScreen } from "./MarketRegimeScreen.js";

/** 200 completed closes at `base`, ending 2026-12-11, with the final
 * close overridden so the state lands where the test needs it. */
function closes(base: number, lastClose: number): MarketRegimeClose[] {
  const out: MarketRegimeClose[] = [];
  const end = Date.UTC(2026, 11, 11);
  for (let i = 0; i < 200; i += 1) {
    const d = new Date(end - (199 - i) * 86400000);
    out.push({
      date: d.toISOString().slice(0, 10),
      close: i === 199 ? lastClose : base,
    });
  }
  return out;
}

function artifact(overrides: Partial<MarketRegimeArtifact>): MarketRegimeArtifact {
  return {
    schemaVersion: 1,
    symbol: "^GSPC",
    retrievedAt: "2026-12-12T01:00:00.000Z",
    currentPrice: 6050,
    currentPriceTime: "2026-12-11T21:00:00.000Z",
    closes: closes(100, 120),
    ...overrides,
  };
}

function harborsFixture(
  overrides: Partial<SafeHarborsArtifact> = {},
): SafeHarborsArtifact {
  const entry = (symbol: string, yieldPct: number) => ({
    symbol,
    yieldPct,
    windowStart: "2026-10-01",
    windowEnd: "2026-12-31",
  });
  return {
    schemaVersion: 1,
    retrievedAt: "2027-01-02T15:00:00.000Z",
    funds: [
      entry("BIL", 4.31),
      entry("BOXX", 4.38),
      entry("SGOV", 4.29),
      entry("CLIP", 4.33),
      entry("USFR", 4.41),
      entry("TFLO", 4.4),
    ],
    ...overrides,
  };
}

describe("<MarketRegimeScreen /> — risk-on", () => {
  it("renders the three values, the chip, and the explanation", () => {
    // Last close 120 vs avg of (199×100 + 120)/200 = 100.1 → Risk On.
    render(
      <MarketRegimeScreen
        artifact={artifact({})}
        harbors={null}
        onSelectTab={() => {}}
      />,
    );

    expect(
      screen.getByText("Risk On", { selector: ".regime__chip" }),
    ).toBeInTheDocument();

    // 1. Current price with retrieval time.
    const current = screen.getByRole("group", { name: /current price/i });
    expect(within(current).getByText("$6050.00")).toBeInTheDocument();

    // 2. Last close with its date.
    const last = screen.getByRole("group", { name: /last close/i });
    expect(within(last).getByText("$120.00")).toBeInTheDocument();
    expect(within(last).getByText(/2026-12-11/)).toBeInTheDocument();

    // 3. The 200-day average.
    const avg = screen.getByRole("group", { name: /200-day average/i });
    expect(within(avg).getByText("$100.10")).toBeInTheDocument();

    // 4+5. The band's exact flip levels for the next completed close:
    // tail sum = 198×100 + 120 = 19920 → entry 1.005·19920/198.995,
    // exit 0.995·19920/199.005.
    const entry = screen.getByRole("group", { name: /enter above/i });
    expect(within(entry).getByText("$100.60")).toBeInTheDocument();
    const exit = screen.getByRole("group", { name: /exit below/i });
    expect(within(exit).getByText("$99.60")).toBeInTheDocument();
    expect(screen.getAllByText(/next completed close/i).length).toBeGreaterThan(0);

    // Signed distance for the last close, and the informational figure
    // for the current price.
    expect(screen.getByText("+19.88%")).toBeInTheDocument(); // 120 vs 100.1
    expect(screen.getByText(/informational/i)).toBeInTheDocument();

    // At-a-glance action line (the answer to "stocks or T-bills today"),
    // standalone and exact — not buried inside a longer sentence.
    expect(
      screen.getByText("Hold SPXL (3× daily S&P 500)"),
    ).toBeInTheDocument();
    // The other state's meaning stays visible as a muted legend line.
    expect(screen.getByText(/when risk off: BIL/i)).toBeInTheDocument();
    // The rule note describes the ±0.5% hysteresis band.
    expect(screen.getByText(/0\.5% above/i)).toBeInTheDocument();
    expect(screen.getByText(/state holds/i)).toBeInTheDocument();
    expect(screen.getByText(/next trading day/i)).toBeInTheDocument();
    expect(screen.getByText(/not investment advice/i)).toBeInTheDocument();
  });
});

describe("<MarketRegimeScreen /> — risk-off", () => {
  it("renders the Risk Off chip and the BIL guidance", () => {
    // Last close 80 vs avg 99.9 → Risk Off.
    render(
      <MarketRegimeScreen
        artifact={artifact({ closes: closes(100, 80) })}
        harbors={null}
        onSelectTab={() => {}}
      />,
    );
    expect(
      screen.getByText("Risk Off", { selector: ".regime__chip" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Hold BIL or another near-risk-free investment (T-bills, money market)",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/when risk on: SPXL/i)).toBeInTheDocument();
    // Distance renders with a minus sign.
    expect(screen.getByText("-19.92%")).toBeInTheDocument(); // 80 vs 99.9
    // Flip levels render in the off state too (tail sum 19880).
    const entry = screen.getByRole("group", { name: /enter above/i });
    expect(within(entry).getByText("$100.40")).toBeInTheDocument();
  });
});

describe("<MarketRegimeScreen /> — safe-harbor table", () => {
  it("lists every trusted fund with its note and trailing yield", () => {
    render(
      <MarketRegimeScreen
        artifact={artifact({})}
        harbors={harborsFixture()}
        onSelectTab={() => {}}
      />,
    );
    const table = screen.getByRole("table", { name: /safe-harbor funds/i });
    for (const symbol of ["BIL", "BOXX", "SGOV", "CLIP", "USFR", "TFLO"]) {
      expect(within(table).getByText(symbol)).toBeInTheDocument();
    }

    const bil = within(table).getByText("BIL").closest("tr")!;
    expect(
      within(bil).getByText(/1–3 month Treasury bills; pays monthly/i),
    ).toBeInTheDocument();
    expect(within(bil).getByText("4.31%")).toBeInTheDocument();

    const boxx = within(table).getByText("BOXX").closest("tr")!;
    expect(
      within(boxx).getByText(/accrues in price, no distributions/i),
    ).toBeInTheDocument();
    expect(within(boxx).getByText("4.38%")).toBeInTheDocument();

    // The yield is labeled as realized trailing, never as an SEC yield,
    // and carries the data's as-of date.
    expect(
      screen.getByText(/trailing 3-month total return, annualized/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/as of 2026-12-31/i)).toBeInTheDocument();
  });

  it("orders rows by yield, best first", () => {
    render(
      <MarketRegimeScreen
        artifact={artifact({})}
        harbors={harborsFixture()}
        onSelectTab={() => {}}
      />,
    );
    const table = screen.getByRole("table", { name: /safe-harbor funds/i });
    const symbols = within(table)
      .getAllByText(/^(BIL|BOXX|SGOV|CLIP|USFR|TFLO)$/)
      .map((el) => el.textContent);
    // Fixture yields: USFR 4.41 > TFLO 4.40 > BOXX 4.38 > CLIP 4.33 >
    // BIL 4.31 > SGOV 4.29.
    expect(symbols).toEqual(["USFR", "TFLO", "BOXX", "CLIP", "BIL", "SGOV"]);
  });

  it("renders the full fund list with em-dash yields when the artifact is unavailable", () => {
    render(
      <MarketRegimeScreen
        artifact={artifact({})}
        harbors={null}
        onSelectTab={() => {}}
      />,
    );
    const table = screen.getByRole("table", { name: /safe-harbor funds/i });
    expect(within(table).getByText("BOXX")).toBeInTheDocument();
    expect(within(table).getAllByText("—")).toHaveLength(6);
  });

  it("renders an em-dash for a fund whose yield is missing, values for the rest", () => {
    const fixture = harborsFixture();
    fixture.funds = fixture.funds.map((f) =>
      f.symbol === "CLIP"
        ? { ...f, yieldPct: null, windowStart: null, windowEnd: null }
        : f,
    );
    render(
      <MarketRegimeScreen
        artifact={artifact({})}
        harbors={fixture}
        onSelectTab={() => {}}
      />,
    );
    const table = screen.getByRole("table", { name: /safe-harbor funds/i });
    const clip = within(table).getByText("CLIP").closest("tr")!;
    expect(within(clip).getByText("—")).toBeInTheDocument();
    expect(within(table).getByText("4.31%")).toBeInTheDocument();
    // A fund without a yield sinks to the bottom.
    const symbols = within(table)
      .getAllByText(/^(BIL|BOXX|SGOV|CLIP|USFR|TFLO)$/)
      .map((el) => el.textContent);
    expect(symbols[symbols.length - 1]).toBe("CLIP");
  });
});

describe("<MarketRegimeScreen /> — degraded states", () => {
  it("says so plainly with fewer than 200 closes, without a signal chip", () => {
    render(
      <MarketRegimeScreen
        artifact={artifact({ closes: closes(100, 100).slice(0, 150) })}
        harbors={null}
        onSelectTab={() => {}}
      />,
    );
    expect(
      screen.getByText(/only 150 of the 200 daily closes/i),
    ).toBeInTheDocument();
    expect(screen.queryByText("Risk On")).toBeNull();
    expect(screen.queryByText("Risk Off")).toBeNull();
  });

  it("renders a data-not-available message when the artifact is null", () => {
    render(
      <MarketRegimeScreen artifact={null} harbors={null} onSelectTab={() => {}} />,
    );
    expect(
      screen.getByText(/market regime data is not available/i),
    ).toBeInTheDocument();
    expect(screen.queryByText("Risk On")).toBeNull();
  });
});

describe("<MarketRegimeScreen /> — navigation", () => {
  it("renders the sections nav with Market pressed and switches tabs", async () => {
    const user = userEvent.setup();
    const onSelectTab = vi.fn();
    render(
      <MarketRegimeScreen
        artifact={artifact({})}
        harbors={null}
        onSelectTab={onSelectTab}
      />,
    );
    const tabs = within(screen.getByRole("navigation", { name: /sections/i }));
    // The screen derives the tab dot from its own artifact (risk-on here).
    expect(
      tabs.getByRole("button", { name: /^market risk on$/i }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.click(tabs.getByRole("button", { name: /composite/i }));
    expect(onSelectTab).toHaveBeenCalledWith("composite");
  });
});
