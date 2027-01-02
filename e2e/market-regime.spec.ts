/**
 * End-to-end tests for the Market Regime screen. Unlike plan.spec.ts
 * (which deliberately pins behavior on the committed production data),
 * this spec stubs `data/market-regime.json` with `page.route` fixtures:
 * the committed artifact can only ever exhibit ONE state, and the brief
 * for this page requires both Risk On and Risk Off to be exercised.
 * Everything else (bundle, router, loader) is the real built app.
 */
import { expect, test, type Page } from "@playwright/test";

/** 200 completed closes at `base` ending 2026-12-11, last one overridden. */
function closes(base: number, lastClose: number) {
  const end = Date.UTC(2026, 11, 11);
  return Array.from({ length: 200 }, (_, i) => ({
    date: new Date(end - (199 - i) * 86400000).toISOString().slice(0, 10),
    close: i === 199 ? lastClose : base,
  }));
}

function artifact(overrides: Record<string, unknown>) {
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

async function stubRegime(page: Page, body: unknown): Promise<void> {
  // Trailing * tolerates the loader's cache-busting ?v= param.
  await page.route("**/data/market-regime.json*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    }),
  );
}

function harborsArtifact() {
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
  };
}

async function stubHarbors(page: Page, body: unknown | null): Promise<void> {
  // null = simulate a missing sidecar (loader → null → em-dash yields).
  await page.route("**/data/safe-harbors.json*", (route) =>
    body === null
      ? route.fulfill({ status: 404, body: "not found" })
      : route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(body),
        }),
  );
}

test.describe("Market Regime screen — e2e", () => {
  test("risk-on: values, chip, and explanation render", async ({ page }) => {
    await stubRegime(page, artifact({}));
    await stubHarbors(page, harborsArtifact());
    await page.goto("/#/regime");

    await expect(
      page.getByRole("heading", { level: 1, name: /market regime/i }),
    ).toBeVisible();

    // Chip label (state never conveyed by color alone). Scoped to the
    // chip: the Market tab's dot carries the same hidden text.
    await expect(page.locator(".regime__chip")).toHaveText("Risk On");

    // The three values: current price, last close (with date), average.
    const current = page.getByRole("group", { name: /current price/i });
    await expect(current.getByText("$6050.00")).toBeVisible();
    const last = page.getByRole("group", { name: /last close/i });
    await expect(last.getByText("$120.00")).toBeVisible();
    await expect(last.getByText("2026-12-11")).toBeVisible();
    const avg = page.getByRole("group", { name: /200-day average/i });
    await expect(avg.getByText("$100.10")).toBeVisible();

    // The band's next-close flip levels (tail sum 198×100 + 120 = 19920:
    // enter 1.005·19920/198.995, exit 0.995·19920/199.005).
    const entry = page.getByRole("group", { name: /enter above/i });
    await expect(entry.getByText("$100.60")).toBeVisible();
    const exit = page.getByRole("group", { name: /exit below/i });
    await expect(exit.getByText("$99.60")).toBeVisible();

    // Signed distance + explanation + band rule + disclaimer.
    await expect(page.getByText("+19.88%")).toBeVisible();
    await expect(page.getByText(/hold SPXL \(3× daily S&P 500\)/i)).toBeVisible();
    await expect(page.getByText(/0\.5% above/i)).toBeVisible();
    await expect(page.getByText(/next trading day/i)).toBeVisible();
    await expect(page.getByText(/not investment advice/i)).toBeVisible();

    // Safe-harbor table below the stats: every trusted fund, with the
    // sidecar's trailing yields and the honest yield label.
    const harbors = page.getByRole("table", { name: /safe-harbor funds/i });
    await expect(harbors).toBeVisible();
    for (const symbol of ["BIL", "BOXX", "SGOV", "CLIP", "USFR", "TFLO"]) {
      await expect(harbors.getByText(symbol, { exact: true })).toBeVisible();
    }
    const bilRow = harbors.locator("tr", { hasText: "BIL" });
    await expect(bilRow.getByText("4.31%")).toBeVisible();
    // Ordered by yield, best first: USFR (4.41) leads the fixture.
    await expect(harbors.locator(".regime__harbor-symbol").first()).toHaveText(
      "USFR",
    );
    const boxxRow = harbors.locator("tr", { hasText: "BOXX" });
    await expect(boxxRow.getByText(/accrues in price/i)).toBeVisible();
    await expect(
      page.getByText(/trailing 3-month total return, annualized/i),
    ).toBeVisible();
  });

  test("risk-off: chip and BIL guidance render", async ({ page }) => {
    await stubRegime(page, artifact({ closes: closes(100, 80) }));
    await stubHarbors(page, null);
    await page.goto("/#/regime");

    await expect(page.locator(".regime__chip")).toHaveText("Risk Off");
    await expect(
      page.getByText(/hold BIL or another near-risk-free/i),
    ).toBeVisible();
    await expect(page.getByText("-19.92%")).toBeVisible();
    const last = page.getByRole("group", { name: /last close/i });
    await expect(last.getByText("$80.00")).toBeVisible();

    // Missing harbors sidecar: the static fund list still renders,
    // yields degrade to em-dashes.
    const harbors = page.getByRole("table", { name: /safe-harbor funds/i });
    await expect(harbors).toBeVisible();
    await expect(harbors.getByText("BOXX", { exact: true })).toBeVisible();
    await expect(harbors.getByText("—").first()).toBeVisible();
  });

  test("insufficient data: plain message, no signal chip", async ({ page }) => {
    await stubRegime(page, artifact({ closes: closes(100, 100).slice(0, 120) }));
    await page.goto("/#/regime");

    await expect(
      page.getByText(/only 120 of the 200 daily closes/i),
    ).toBeVisible();
    await expect(page.locator(".regime__chip")).toHaveCount(0);
    await expect(page.locator(".regime-dot")).toHaveCount(0);
  });

  test("Market tab is reachable from the results screen", async ({ page }) => {
    await stubRegime(page, artifact({}));
    await page.goto("/");
    const tabs = page.getByRole("navigation", { name: /sections/i });
    // With a risk-on artifact the tab's accessible name carries the state.
    await tabs.getByRole("button", { name: /^market risk on$/i }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /market regime/i }),
    ).toBeVisible();
  });
});
