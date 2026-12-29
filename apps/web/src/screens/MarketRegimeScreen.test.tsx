import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MarketRegimeArtifact, MarketRegimeClose } from "@stockrank/core";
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

describe("<MarketRegimeScreen /> — risk-on", () => {
  it("renders the three values, the chip, and the explanation", () => {
    // Last close 120 vs avg of (199×100 + 120)/200 = 100.1 → Risk On.
    render(<MarketRegimeScreen artifact={artifact({})} onSelectTab={() => {}} />);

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

describe("<MarketRegimeScreen /> — degraded states", () => {
  it("says so plainly with fewer than 200 closes, without a signal chip", () => {
    render(
      <MarketRegimeScreen
        artifact={artifact({ closes: closes(100, 100).slice(0, 150) })}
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
    render(<MarketRegimeScreen artifact={null} onSelectTab={() => {}} />);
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
      <MarketRegimeScreen artifact={artifact({})} onSelectTab={onSelectTab} />,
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
