import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { openDb } from "../src/db/index";
import type { OpenDb } from "../src/db/index";
import { listingPath, scanFacilitator } from "../src/scan";
import { ensureFacilitator, getFacilitator, listPayments, storedCounts, upsertRecords, watermark } from "../src/store";
import { FEE_PAYER, PAYEE, PAYER, fakeMirror, pagedMirror, settlement } from "./helpers";

const SINCE = "1796317200.000000000";
const HORIZON = "1796330000.000000000";
const NOW = 1796330015;

let handle: OpenDb;
beforeEach(async () => {
  handle = await openDb();
  await ensureFacilitator(handle.db, { network: "testnet", feePayer: FEE_PAYER, name: "Blocky402", indexedSince: SINCE });
});
afterEach(async () => {
  await handle.close();
});

const scan = (client: Parameters<typeof scanFacilitator>[1], opts = {}) =>
  scanFacilitator(handle.db, client, "testnet", FEE_PAYER, { now: () => NOW, ...opts });

async function rowCount(table: string): Promise<number> {
  const res = (await handle.db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`))) as unknown as {
    rows: { n: number }[];
  };
  return res.rows[0]!.n;
}

describe("scanFacilitator", () => {
  it("asks the mirror node for the documented listing", async () => {
    const { client, calls } = pagedMirror([[]]);
    await scan(client);
    expect(calls[0]).toBe(
      `/api/v1/transactions?account.id=${FEE_PAYER}&transactiontype=CRYPTOTRANSFER&order=asc&limit=100` +
        `&timestamp=gt:${SINCE}&timestamp=lte:${HORIZON}`,
    );
    expect(calls[0]).toBe(listingPath(FEE_PAYER, SINCE, HORIZON));
  });

  it("stores raw records and payments, and classifies what is not a payment", async () => {
    const failed = settlement(1796320002, { result: "INVALID_SIGNATURE" });
    const sentToFeePayer = settlement(1796320003, {
      transaction_id: "0.0.11400001-1796319995-000000001",
      transfers: [
        { account: "0.0.802", amount: 383141 },
        { account: "0.0.11400001", amount: -383142 },
        { account: FEE_PAYER, amount: 1 },
        { account: "0.0.11400002", amount: -5000 },
        { account: PAYEE, amount: 5000 },
      ],
    });
    const twoDebits = settlement(1796320004, {
      transfers: [
        { account: FEE_PAYER, amount: -383141 },
        { account: "0.0.802", amount: 383141 },
        { account: PAYEE, amount: 100 },
        { account: PAYER, amount: -60 },
        { account: "0.0.11339999", amount: -40 },
      ],
    });
    const { client } = pagedMirror([[settlement(1796320001), failed, sentToFeePayer, twoDebits]]);
    const run = await scan(client);
    expect(run).toMatchObject({ records: 4, payments: 1, quarantined: 1, notSuccess: 1, notFeePayer: 1 });

    expect(await storedCounts(handle.db, "testnet", FEE_PAYER)).toEqual({
      records: 4,
      payments: 1,
      quarantined: 1,
      notSuccess: 1,
      notFeePayer: 1,
      distinctPayees: 1,
      distinctPayers: 1,
    });
    expect(await listPayments(handle.db, "testnet")).toEqual([
      {
        network: "testnet",
        consensusTs: "1796320001.000000001",
        leg: 0,
        txId: `${FEE_PAYER}-1796319993-000000001`,
        feePayer: FEE_PAYER,
        payer: PAYER,
        payee: PAYEE,
        asset: "0.0.0",
        amountRaw: "100000",
        isApproval: false,
      },
    ]);
    const raw = (await handle.db.execute(
      sql`SELECT status, reason_code, raw->>'result' AS result FROM transactions ORDER BY consensus_ts`,
    )) as unknown as { rows: { status: string; reason_code: string | null; result: string }[] };
    expect(raw.rows).toEqual([
      { status: "payment", reason_code: null, result: "SUCCESS" },
      { status: "not_success", reason_code: null, result: "INVALID_SIGNATURE" },
      { status: "not_fee_payer", reason_code: null, result: "SUCCESS" },
      { status: "quarantined", reason_code: "legs_not_one_debit_one_credit", result: "SUCCESS" },
    ]);
  });

  it("keeps going through forty empty pages with a next link, then stores the data", async () => {
    const pages = [...Array.from({ length: 40 }, () => []), [settlement(1796320000)]];
    const { client, calls } = pagedMirror(pages);
    const run = await scan(client);
    expect(calls).toHaveLength(41);
    expect(run).toMatchObject({ pages: 41, emptyPages: 40, records: 1, payments: 1 });
    expect(await rowCount("payments")).toBe(1);
  });

  it("the same page delivered twice makes no duplicates", async () => {
    const page = [settlement(1796320000), settlement(1796320001)];
    const { client } = pagedMirror([page, page, [settlement(1796320002)]]);
    await scan(client);
    expect(await rowCount("transactions")).toBe(3);
    expect(await rowCount("payments")).toBe(3);
  });

  it("a second identical scan adds nothing", async () => {
    const pages = [[settlement(1796320000), settlement(1796320001)], [settlement(1796320002)]];
    await scan(pagedMirror(pages).client, { from: SINCE });
    const first = await storedCounts(handle.db, "testnet", FEE_PAYER);
    const second = await scan(pagedMirror(pages).client, { from: SINCE });
    expect(second.records).toBe(3);
    expect(await storedCounts(handle.db, "testnet", FEE_PAYER)).toEqual(first);
    expect(await rowCount("transactions")).toBe(3);
  });

  it("an idle facilitator still advances the watermark", async () => {
    const { client } = pagedMirror([[]]);
    const run = await scan(client);
    expect(run.records).toBe(0);
    expect(run.scannedThrough).toBe(HORIZON);
    expect((await getFacilitator(handle.db, "testnet", FEE_PAYER))!.scannedThrough).toBe(HORIZON);
    expect(await watermark(handle.db, "testnet")).toBe(HORIZON);
  });

  it("the watermark is the oldest boundary across a network's facilitators", async () => {
    await ensureFacilitator(handle.db, { network: "testnet", feePayer: "0.0.9185802", name: "x402.org", indexedSince: SINCE });
    await scan(pagedMirror([[]]).client);
    expect(await watermark(handle.db, "testnet")).toBe(SINCE);
    await scanFacilitator(handle.db, pagedMirror([[]]).client, "testnet", "0.0.9185802", { now: () => NOW + 100 });
    expect(await watermark(handle.db, "testnet")).toBe(HORIZON);
    expect(await watermark(handle.db, "mainnet")).toBeNull();
  });

  it("the next scan starts sixty seconds before the last boundary, never before indexedSince", async () => {
    await scan(pagedMirror([[]]).client);
    const { client, calls } = pagedMirror([[]]);
    await scan(client, { now: () => NOW + 10 });
    expect(calls[0]).toContain("timestamp=gt:1796329940.000000000&timestamp=lte:1796330010.000000000");
  });

  it("a crash mid-backfill keeps what was stored and resumes from the last stored page", async () => {
    const page1 = [settlement(1796320000), settlement(1796320001)];
    const page2 = [settlement(1796325000)];
    const crashing = fakeMirror((path) => {
      if (path.includes("page=1")) return { status: 400 };
      return { body: { transactions: page1, links: { next: "/api/v1/transactions?page=1" } } };
    });
    await expect(scan(crashing.client)).rejects.toThrow();
    // Page one is stored with the boundary it proves; the horizon was not reached.
    expect(await rowCount("payments")).toBe(2);
    expect((await getFacilitator(handle.db, "testnet", FEE_PAYER))!.scannedThrough).toBe("1796320001.000000001");

    const resumed = pagedMirror([page1, page2]);
    await scan(resumed.client);
    expect(resumed.calls[0]).toContain("timestamp=gt:1796319941.000000001");
    expect(await rowCount("payments")).toBe(3);
    expect((await getFacilitator(handle.db, "testnet", FEE_PAYER))!.scannedThrough).toBe(HORIZON);
  });

  it("a scan that starts after the boundary stores records but does not move the boundary", async () => {
    const { client } = pagedMirror([[settlement(1796325000)]]);
    await scan(client, { from: "1796324000.000000000" });
    expect(await rowCount("payments")).toBe(1);
    expect((await getFacilitator(handle.db, "testnet", FEE_PAYER))!.scannedThrough).toBe(SINCE);
  });

  it("an executor settlement child is one payment keyed by its own consensus timestamp", async () => {
    const txId = `${FEE_PAYER}-1796320000-000000001`;
    const child = settlement(1796320008, {
      consensus_timestamp: "1796320008.100000001",
      transaction_id: txId,
      nonce: 1,
      parent_consensus_timestamp: "1796320008.100000000",
      transfers: [],
      token_transfers: [
        { token_id: "0.0.429274", account: PAYEE, amount: 250000, is_approval: false },
        { token_id: "0.0.429274", account: PAYER, amount: -250000, is_approval: true },
      ],
    });
    // A second record under the same transaction id must not collide with the first.
    const sibling = settlement(1796320008, {
      consensus_timestamp: "1796320008.100000002",
      transaction_id: txId,
      nonce: 2,
      transfers: [],
    });
    await scan(pagedMirror([[child, sibling]]).client);
    expect(await rowCount("transactions")).toBe(2);
    expect(await listPayments(handle.db, "testnet")).toEqual([
      expect.objectContaining({
        consensusTs: "1796320008.100000001",
        txId,
        asset: "0.0.429274",
        amountRaw: "250000",
        isApproval: true,
      }),
    ]);
  });

  it("re-reading a record that no longer qualifies removes its payment", async () => {
    const good = settlement(1796320000);
    await upsertRecords(handle.db, "testnet", FEE_PAYER, [good]);
    expect(await rowCount("payments")).toBe(1);
    await upsertRecords(handle.db, "testnet", FEE_PAYER, [{ ...good, result: "INVALID_SIGNATURE" }]);
    expect(await rowCount("payments")).toBe(0);
    expect(await rowCount("transactions")).toBe(1);
  });

  it("another facilitator's listing cannot undo a payment", async () => {
    const good = settlement(1796320000);
    await upsertRecords(handle.db, "testnet", FEE_PAYER, [good]);
    await upsertRecords(handle.db, "testnet", "0.0.9185802", [good]);
    expect(await rowCount("payments")).toBe(1);
    const res = (await handle.db.execute(sql`SELECT status, fee_payer FROM transactions`)) as unknown as {
      rows: { status: string; fee_payer: string }[];
    };
    expect(res.rows).toEqual([{ status: "payment", fee_payer: FEE_PAYER }]);
  });

  it("refuses an amount that is not an integer string at the database", async () => {
    await expect(
      handle.db.execute(
        sql`INSERT INTO payments VALUES ('testnet', '1.000000001', 0, 'x', 'x', 'a', 'b', '0.0.0', '1.5', false)`,
      ),
    ).rejects.toThrow();
  });
});
