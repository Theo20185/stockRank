/**
 * End-to-end tests for the per-stock entry signals
 * (docs/specs/entry-signals.md). Like plan.spec.ts, this runs on the
 * committed production snapshot: the signals derive entirely from
 * companies[].monthlyCloses + quote fields + client-side fair value,
 * so dots must appear with no sidecar stubbing at all.
 */
import { expect, test } from "@playwright/test";

test.describe("Entry signals — e2e", () => {
  test("results table renders a Signals column with dot pairs", async ({
    page,
  }) => {
    await page.goto("/");
    const table = page.getByRole("table", { name: /ranked stocks/i });
    await expect(table).toBeVisible();
    await expect(table.getByText("Signals")).toBeVisible();
    // Every row renders two dots; the committed snapshot has hundreds
    // of rows, so just require a healthy number of dots exist.
    const dots = table.locator(".signal-dot");
    expect(await dots.count()).toBeGreaterThan(10);
    // The trend signal must actually compute on committed data: at
    // least one pass (green) somewhere in the table.
    expect(await table.locator(".signal-dot--good").count()).toBeGreaterThan(0);
  });

  test("stock detail renders the entry-check strip with both chips", async ({
    page,
  }) => {
    await page.goto("/");
    const table = page.getByRole("table", { name: /ranked stocks/i });
    await expect(table).toBeVisible();
    // Open the first row's detail page.
    await table.locator("tbody tr").first().click();
    const strip = page.getByRole("region", { name: /entry check/i });
    await expect(strip).toBeVisible();
    await expect(strip.getByText(/^Value: /)).toBeVisible();
    await expect(strip.getByText(/^Trend: /)).toBeVisible();
  });
});
