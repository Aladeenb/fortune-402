import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { openDb } from "../src/db/index";
import type { OpenDb } from "../src/db/index";
import { listPayments, watermark } from "../src/store";
import { syncOnce } from "../src/sync";
import { fakeMirror, settlement } from "./helpers";

const SINCE = "1796317200.000000000";

let handle: OpenDb;
beforeEach(async () => {
  handle = await openDb();
});
afterEach(async () => {
  await handle.close();
});

/** Every facilitator listing returns the same one settlement; account lookups are not found. */
function mirror() {
  return fakeMirror((path) =>
    path.startsWith("/api/v1/transactions?account.id=0.0.7162784")
      ? { body: { transactions: [settlement(1796320002)], links: { next: null } } }
      : path.startsWith("/api/v1/transactions?account.id=")
        ? { body: { transactions: [], links: { next: null } } }
        : undefined,
  );
}

const run = (over: Partial<Parameters<typeof syncOnce>[1]> = {}) => {
  const { client } = mirror();
  return syncOnce(handle.db, {
    networks: ["testnet"],
    indexedSince: SINCE,
    budgetMs: 60_000,
    holder: "test",
    clientFor: () => client,
    ...over,
  });
};

describe("syncOnce", () => {
  it("registers the facilitators, stores payments and moves the watermark", async () => {
    const r = await run();
    expect(r.ran).toBe(true);
    expect(r.networks.testnet?.payments).toBe(1);
    expect(r.networks.testnet?.errors).toEqual([]);
    expect(await listPayments(handle.db, "testnet")).toHaveLength(1);
    expect(await watermark(handle.db, "testnet")).not.toBe(SINCE);
  });

  it("changes nothing when run again over the same data", async () => {
    await run();
    await run();
    expect(await listPayments(handle.db, "testnet")).toHaveLength(1);
  });

  it("does nothing while another pass holds the lease", async () => {
    await run();
    await handle.db.execute(sql`UPDATE sync_lease SET holder = 'other', until_ms = ${Date.now() + 60_000} WHERE id = 1`);
    const r = await run();
    expect(r.ran).toBe(false);
    expect(r.skipped).toBe("lease_held");
  });

  it("takes over a lease whose holder was cut off", async () => {
    await run();
    await handle.db.execute(sql`UPDATE sync_lease SET holder = 'dead', until_ms = ${Date.now() - 1} WHERE id = 1`);
    expect((await run()).ran).toBe(true);
  });

  it("starts no scan once the budget is spent, and still releases the lease", async () => {
    let t = 0;
    const r = await run({ budgetMs: 10, now: () => (t += 100) });
    expect(r.ran).toBe(true);
    expect(r.outOfTime).toBe(true);
    expect(await listPayments(handle.db, "testnet")).toHaveLength(0);
    const lease = (await handle.db.execute(sql`SELECT until_ms FROM sync_lease WHERE id = 1`)) as unknown as {
      rows: { until_ms: string | number }[];
    };
    expect(Number(lease.rows[0]!.until_ms)).toBe(0);
  });

  it("scans every network before resolving any provenance", async () => {
    const { client, calls } = mirror();
    await syncOnce(handle.db, {
      networks: ["testnet", "mainnet"],
      indexedSince: SINCE,
      budgetMs: 60_000,
      holder: "test",
      clientFor: () => client,
    });
    const firstAccountLookup = calls.findIndex((c) => c.startsWith("/api/v1/accounts/"));
    const lastListing = calls.map((c) => c.startsWith("/api/v1/transactions?account.id=")).lastIndexOf(true);
    expect(firstAccountLookup).toBeGreaterThan(lastListing);
  });
});
