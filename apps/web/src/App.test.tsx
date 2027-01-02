import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App.js";
import { makeTestSnapshot } from "./snapshot/test-snapshot.js";

beforeEach(() => {
  // Reset hash so each test starts on the results screen.
  window.location.hash = "";
});

describe("<App /> — results screen (default route)", () => {
  it("renders the StockRank heading and snapshot summary", () => {
    render(<App initialSnapshot={makeTestSnapshot()} />);
    expect(
      screen.getByRole("heading", { level: 1, name: /stockrank/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/2026-04-20/)).toBeInTheDocument();
  });

  it("renders the ranked table", () => {
    render(<App initialSnapshot={makeTestSnapshot()} />);
    expect(screen.getByRole("table", { name: /ranked stocks/i })).toBeInTheDocument();
  });

  it("renders Composite, Portfolio, and Market tabs", () => {
    render(<App initialSnapshot={makeTestSnapshot()} />);
    const tabs = within(screen.getByRole("navigation", { name: /sections/i }));
    expect(tabs.getByRole("button", { name: /composite/i })).toBeInTheDocument();
    expect(tabs.getByRole("button", { name: /portfolio/i })).toBeInTheDocument();
    expect(tabs.getByRole("button", { name: /^market$/i })).toBeInTheDocument();
    // Turnaround section was removed 2026-04-26.
    expect(tabs.queryByRole("button", { name: /turnaround/i })).toBeNull();
    // Capital Plan tab was removed with the options layer 2026-12-18.
    expect(tabs.queryByRole("button", { name: /^plan$/i })).toBeNull();
  });

  it("shows filter chips for industry and weights", () => {
    render(<App initialSnapshot={makeTestSnapshot()} />);
    const chips = screen.getByRole("group", { name: /active filters/i });
    expect(within(chips).getByText(/industry/i)).toBeInTheDocument();
    expect(within(chips).getByText(/weights/i)).toBeInTheDocument();
  });
});

describe("<App /> — artifact fetching", () => {
  it("keys every artifact fetch on the manifest's deploy version", async () => {
    // The manifest is fetched per-load (?v=<clock>); the three big
    // artifacts are keyed on its version so browsers cache them
    // between deploys. Spec: market-regime.md "Freshness & caching".
    const jsonResponse = (body: unknown) => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve(body),
    });
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("data/manifest.json")) {
        return jsonResponse({
          schemaVersion: 1,
          version: "777",
          generatedAt: "2026-12-23T00:00:00.000Z",
        });
      }
      if (u.includes("data/snapshot-latest.json")) {
        return jsonResponse(makeTestSnapshot());
      }
      // fv-trend / market-regime: a null body — both loaders treat it
      // as artifact-absent, which this test doesn't care about.
      return jsonResponse(null);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      expect(
        await screen.findByRole("table", { name: /ranked stocks/i }),
      ).toBeInTheDocument();
      const urls = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls.find((u) => u.includes("manifest.json"))).toMatch(/\?v=\d+$/);
      expect(urls.find((u) => u.includes("snapshot-latest.json"))).toMatch(
        /\?v=777$/,
      );
      expect(urls.find((u) => u.includes("fv-trend.json"))).toMatch(/\?v=777$/);
      expect(urls.find((u) => u.includes("market-regime.json"))).toMatch(
        /\?v=777$/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("<App /> — navigation", () => {
  it("switches to the Portfolio screen when its tab is clicked", async () => {
    const user = userEvent.setup();
    render(<App initialSnapshot={makeTestSnapshot()} />);
    const tabs = within(screen.getByRole("navigation", { name: /sections/i }));
    await user.click(tabs.getByRole("button", { name: /portfolio/i }));
    expect(
      screen.getByRole("heading", { level: 1, name: /portfolio/i }),
    ).toBeInTheDocument();
  });

  it("switches to the Market Regime screen when the Market tab is clicked", async () => {
    const user = userEvent.setup();
    // 200 closes at 100 ending with 120 → Risk On.
    const end = Date.UTC(2026, 11, 11);
    const closes = Array.from({ length: 200 }, (_, i) => ({
      date: new Date(end - (199 - i) * 86400000).toISOString().slice(0, 10),
      close: i === 199 ? 120 : 100,
    }));
    render(
      <App
        initialSnapshot={makeTestSnapshot()}
        initialMarketRegime={{
          schemaVersion: 1,
          symbol: "^GSPC",
          retrievedAt: "2026-12-12T01:00:00.000Z",
          currentPrice: 121,
          currentPriceTime: "2026-12-11T21:00:00.000Z",
          closes,
        }}
        initialSafeHarbors={null}
      />,
    );
    const tabs = within(screen.getByRole("navigation", { name: /sections/i }));
    // With a loaded artifact the Market tab carries the state in its
    // accessible name (dot + visually-hidden text) on every screen.
    await user.click(tabs.getByRole("button", { name: /^market risk on$/i }));
    expect(
      screen.getByRole("heading", { level: 1, name: /market regime/i }),
    ).toBeInTheDocument();
    // Scoped to the chip — the nav dot's hidden text also says "Risk On".
    expect(
      screen.getByText("Risk On", { selector: ".regime__chip" }),
    ).toBeInTheDocument();
  });

  it("opens the Filters screen when an Industry chip is tapped", async () => {
    const user = userEvent.setup();
    render(<App initialSnapshot={makeTestSnapshot()} />);
    const chips = screen.getByRole("group", { name: /active filters/i });
    const industryChip = within(chips).getByText(/industry/i).closest("button");
    expect(industryChip).not.toBeNull();
    await user.click(industryChip!);
    expect(
      screen.getByRole("heading", { level: 1, name: /filters/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/filter by industry/i)).toBeInTheDocument();
  });

  it("Filters screen has the weight sliders for live tuning", async () => {
    const user = userEvent.setup();
    render(<App initialSnapshot={makeTestSnapshot()} />);
    const chips = screen.getByRole("group", { name: /active filters/i });
    await user.click(within(chips).getByText(/weights/i).closest("button")!);
    expect(screen.getByLabelText(/valuation weight/i)).toBeInTheDocument();
  });

  it("opens the StockDetail screen when a row is clicked", async () => {
    const user = userEvent.setup();
    render(<App initialSnapshot={makeTestSnapshot()} />);
    const tableRows = within(screen.getByRole("table")).getAllByRole("row");
    const firstDataRow = tableRows[1]!;
    await user.click(firstDataRow);
    // Stock detail screen now puts the symbol in the DrillDownPanel's
    // h2 (the AppHeader on this screen is bare back-button only).
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.textContent).toMatch(/[A-Z0-9.-]+/);
  });

  it("returns to results when the back button on the Filters screen is clicked", async () => {
    const user = userEvent.setup();
    render(<App initialSnapshot={makeTestSnapshot()} />);
    const chips = screen.getByRole("group", { name: /active filters/i });
    await user.click(within(chips).getByText(/industry/i).closest("button")!);
    await user.click(screen.getByRole("button", { name: /back/i }));
    expect(screen.getByRole("table", { name: /ranked stocks/i })).toBeInTheDocument();
  });
});
