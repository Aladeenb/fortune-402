import { expect, test, type Page } from "@playwright/test";

// The fallback screen recording of the demo: find, check, pay, verify, at a pace a viewer can
// follow, about two minutes. A wallet approval cannot be scripted, so the pay step shows an
// order already paid with HashPack (ORDER_URL, its address with #secret=), and the verify
// step opens its public report (REPORT_URL). Nothing is ordered or paid by this script.
//
//   RECORD=1 BASE_URL=https://fortune-402.vercel.app \
//   ORDER_URL='https://fortune-402.vercel.app/order/ord_...#secret=...' \
//   REPORT_URL=https://fortune-402.vercel.app/r/rpt_... \
//     pnpm --filter web exec playwright test e2e/record.spec.ts
//
// The .webm is written under apps/web/test-results/. SUBJECT picks the account to open;
// the default is the first row of the testnet board.
test.skip(!process.env.RECORD, "recording only");
test.use({ viewport: { width: 1280, height: 800 } });

const hold = (page: Page, ms: number) => page.waitForTimeout(ms);

/** Scroll smoothly to a height, the way a person would. */
async function glide(page: Page, to: number) {
  await page.evaluate(async (y) => {
    const start = window.scrollY;
    const steps = 40;
    for (let i = 1; i <= steps; i++) {
      window.scrollTo(0, start + ((y - start) * i) / steps);
      await new Promise((r) => setTimeout(r, 25));
    }
  }, to);
}

test("recording", async ({ page }) => {
  // A clean take: no welcome, and the Try-it checklist folded to its pill.
  await page.addInitScript(() => {
    localStorage.setItem("f402:welcome", "1");
    if (!localStorage.getItem("f402:quest")) localStorage.setItem("f402:quest", JSON.stringify({ done: [], open: false, places: {} }));
  });

  // 1. Find: the board, mainnet first, then testnet.
  await page.goto("/?network=mainnet");
  await hold(page, 6000);
  await page.getByRole("link", { name: "testnet", exact: true }).click();
  await expect(page.locator("table.board tbody tr").first()).toBeVisible();
  await hold(page, 6000);

  // 2. Check: one account and the evidence behind its figures.
  const subject = process.env.SUBJECT;
  if (subject) await page.goto(`/a/testnet/${subject}`);
  else await page.locator("table.board tbody tr").first().locator("a.agent").click();
  await expect(page.getByRole("heading", { name: "Cash flow" })).toBeVisible();
  await hold(page, 6000);
  await glide(page, 500);
  await hold(page, 8000);
  await glide(page, 0);
  await hold(page, 2000);

  // 3. Pay: an order paid with HashPack, followed to delivery.
  const order = process.env.ORDER_URL;
  if (order) {
    await page.goto(order);
    await expect(page.getByRole("link", { name: /Read the report/ })).toBeVisible({ timeout: 60_000 });
    await hold(page, 8000);
  }

  // 4. Verify: the report, the hash checked in the browser, and its fingerprint on HashScan.
  const report = process.env.REPORT_URL;
  if (report) {
    await page.goto(report);
    await hold(page, 6000);
    await page.locator("main").getByRole("button", { name: "Check the hash" }).click();
    await hold(page, 8000);
    const hcs = page.locator('.verify-card a[href*="hashscan.io"]').first();
    const href = (await hcs.count()) ? await hcs.getAttribute("href") : null;
    if (href) {
      await page.goto(href);
      await hold(page, 10000);
    }
  }

  // The agent's own books, published to HCS.
  await page.goto("/cpa");
  await hold(page, 8000);
});
