import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HBAR } from "@fortune402/shared";
import { Crash } from "../src/cpa";
import { rows } from "../src/db";
import {
  CPA,
  FUNDER,
  H1,
  HOUR,
  NET,
  PAYER_A,
  PAYER_B,
  PRICE,
  SEED,
  STRANGER,
  SUBJECT,
  at,
  feeRecord,
  makeWorld,
  order,
  paymentHeader,
  seedAccount,
  sendIn,
  sendOut,
  testConfig,
  transfer,
} from "./helpers";
import type { Booted, World } from "./helpers";

// The CPA's own books, completed from the public record (docs/ARCHITECTURE.md section 10).
// The fake mirror node holds a ledger: the account's creation, what the fake facilitator
// settled, and whatever a test puts on it. It lists the account's records, and answers a
// balance query from snapshots taken every fifteen minutes (at 7, 22, 37 and 52 minutes
// past the hour), as the real one does. The test clock starts ten minutes past an hour.

let w: World;
let b: Booted;

beforeEach(async () => {
  w = await makeWorld();
  b = w.boot();
});
afterEach(async () => {
  await w.close();
});

/** Move the clock to `seconds` after the first hour boundary. */
const go = (seconds: number) => {
  w.clock.now = (H1 + seconds) * 1000;
};
const pass = (boot: Booted = b) => boot.cpa.reconcileLedger(NET);
const ledger = async (boot: Booted = b) => (await boot.call("GET", `/ledger?network=${NET}`)).json;
const kinds = async (boot: Booted = b) => (await ledger(boot)).entries.map((e: { kind: string }) => e.kind);
const pay = (boot: Booted, id: string, header: string) =>
  boot.call("POST", `/orders/${id}/pay`, { headers: { "PAYMENT-SIGNATURE": header } });
const count = async (table: string, where = "true") =>
  Number((await rows<{ n: unknown }>(w.opened.db, sql.raw(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)))[0]!.n);
const stateOf = async (id: string) =>
  (await rows<{ state: string }>(w.opened.db, sql`SELECT state FROM orders WHERE id = ${id}`))[0]!.state;
const ledgerMessages = () => w.signer.published.filter((p) => p.topic === "ledger").map((p) => JSON.parse(p.message));
/** What the CPA account paid in fees up to a time, straight from the fake ledger. */
const feesPaidThrough = (ts: string) =>
  w.mirror
    .all()
    .filter((r) => r.transaction_id.startsWith(`${CPA}-`) && BigInt(r.consensus_timestamp.replace(".", "")) <= BigInt(ts.replace(".", "")))
    .reduce((sum, r) => sum + BigInt(r.charged_tx_fee ?? 0), 0n);
/** A config with some of the testnet settings changed. */
const withNetwork = (over: Record<string, unknown>) =>
  testConfig({ networks: { testnet: { ...testConfig().networks.testnet!, ...over } } });

describe("capital", () => {
  it("books the funding that created the account once, as capital, and publishes it once", async () => {
    const fundedTs = seedAccount(w.mirror);
    await pass();
    await pass();
    await b.cpa.tick();
    await b.cpa.tick();
    const l = await ledger();
    expect(l.entries).toEqual([
      expect.objectContaining({
        n: 1,
        kind: "capital",
        asset: HBAR,
        amount_raw: SEED,
        counterparty: FUNDER,
        ts: fundedTs,
        event_ts: fundedTs,
        related_party: false,
        hashscan: `https://hashscan.io/testnet/transaction/${fundedTs}`,
        hcs: expect.objectContaining({ sequence_number: "1" }),
      }),
    ]);
    expect(ledgerMessages()).toEqual([expect.objectContaining({ n: 1, kind: "capital", amount: SEED, ts: fundedTs })]);
    // The first cutoff is the last balance snapshot before the hour ended; the books equal the balance there.
    expect(l.reconciliation).toMatchObject({
      status: "ok",
      cutoff: at(-480),
      per_asset: [{ asset: HBAR, booked_raw: SEED, balance_raw: SEED, difference_raw: "0" }],
      unexplained: [],
      unobserved_entries: [],
    });
    expect(l.reconciliation.balance_source).toContain(`/api/v1/balances?account.id=${CPA}&timestamp=lte:${at(-480)}`);
    // Capital is not revenue.
    expect(l.summary).toEqual([expect.objectContaining({ asset: HBAR, capital_raw: SEED, revenue_raw: "0", net_raw: "0" })]);
    expect(l.totals).toEqual([{ asset: HBAR, booked_raw: SEED }]);
  });

  it("counts a later transfer in as capital only from an account named as a capital source", async () => {
    const funded = w.boot({ config: withNetwork({ capitalAccounts: [PAYER_B] }) });
    seedAccount(w.mirror);
    w.mirror.chain.push(
      sendIn(at(700), PAYER_B, 300_000_000),
      sendIn(at(750), STRANGER, 50_000_000),
      sendOut(at(800), "0.0.11500077", 10_000_000, "f402 input llm"),
    );
    go(HOUR + 600);
    await pass(funded);
    const l = await ledger(funded);
    expect(l.entries.map((e: { kind: string; amount_raw: string; counterparty: string | null }) => [e.kind, e.amount_raw, e.counterparty])).toEqual([
      ["capital", SEED, FUNDER],
      ["capital", "300000000", PAYER_B],
      ["unsolicited", "50000000", STRANGER],
      // Paid by the signer to a provider: the memo it writes says so.
      ["input", "10000000", "0.0.11500077"],
      ["fees", "221052", null],
    ]);
    expect(l.reconciliation.status).toBe("ok");
    expect(l.summary).toEqual([
      expect.objectContaining({
        capital_raw: "1300000000",
        unsolicited_raw: "50000000",
        revenue_raw: "0",
        inputs_raw: "10000000",
        fees_raw: "221052",
        costs_raw: "10221052",
        net_raw: "-10221052",
      }),
    ]);
  });

  it("does nothing while the mirror node does not know the account, and picks up when it does", async () => {
    await pass();
    expect((await ledger()).reconciliation).toMatchObject({ status: "not_run", cutoff: null, per_asset: [] });
    seedAccount(w.mirror);
    w.mirror.down = true;
    await expect(pass()).rejects.toThrow(/down/);
    w.mirror.down = false;
    await pass();
    expect(await kinds()).toEqual(["capital"]);
  });
});

describe("receipts", () => {
  it("recognises a receipt the order flow booked, and does not book it again", async () => {
    seedAccount(w.mirror);
    w.signer.ledger = { mirror: w.mirror, clock: w.clock };
    await pass();
    const o = await order(b);
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("DELIVERED");

    go(HOUR + 600);
    await pass();
    await pass();
    const l = await ledger();
    expect(l.entries.map((e: { kind: string }) => e.kind)).toEqual(["capital", "receipt", "fees"]);
    expect(await count("ledger_entries", "kind = 'receipt'")).toBe(1);
    const [paid] = await rows<{ paid_consensus_ts: string }>(w.opened.db, sql`SELECT paid_consensus_ts FROM orders`);
    expect(l.entries[1]).toMatchObject({ kind: "receipt", amount_raw: PRICE, order: o.id, event_ts: paid!.paid_consensus_ts });
    // The report message and two ledger messages each cost a fee; one entry sums them up to the cutoff.
    const fees = feesPaidThrough(at(3120));
    expect(fees).toBe(3n * 763859n);
    expect(l.entries[2]).toMatchObject({ kind: "fees", amount_raw: fees.toString(), ts: at(3120), since: at(-3000), counterparty: null });
    expect(l.reconciliation).toMatchObject({
      status: "ok",
      cutoff: at(3120),
      per_asset: [
        {
          asset: HBAR,
          booked_raw: (BigInt(SEED) + BigInt(PRICE) - fees).toString(),
          balance_raw: (BigInt(SEED) + BigInt(PRICE) - fees).toString(),
          difference_raw: "0",
        },
      ],
      unobserved_entries: [],
    });
    expect(l.summary[0]).toMatchObject({ revenue_raw: PRICE, fees_raw: fees.toString(), net_raw: (BigInt(PRICE) - fees).toString() });
  });

  it("waits for an order that is still settling instead of calling its payment unsolicited", async () => {
    seedAccount(w.mirror);
    await pass();
    // The payment is on the ledger and in the account's records, but the order has not confirmed it yet.
    w.mirror.visible = false;
    const o = await order(b);
    await pay(b, o.id, paymentHeader(transfer(w)));
    expect(await stateOf(o.id)).toBe("PAYING");
    go(HOUR + 600);
    await pass();
    expect(await kinds()).toEqual(["capital"]);
    expect(await count("account_moves", "part = 'in'")).toBe(1);

    w.mirror.visible = true;
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("DELIVERED");
    await pass();
    expect(await kinds()).toEqual(["capital", "receipt"]);
    expect(await count("ledger_entries", "kind = 'unsolicited'")).toBe(0);
    expect((await ledger()).reconciliation.unobserved_entries).toEqual([]);
  });

  it("books a payment nobody ordered as unsolicited: it is not revenue", async () => {
    seedAccount(w.mirror);
    // The same shape as an order payment, settled by the facilitator, but for no order of ours.
    const stray = transfer(w, { from: STRANGER });
    await w.settler.settle(NET, { payload: { transaction: Buffer.from(JSON.stringify(stray)).toString("base64") } } as never, {} as never);
    go(HOUR + 600);
    await pass();
    const l = await ledger();
    expect(l.entries.map((e: { kind: string; counterparty: string }) => [e.kind, e.counterparty])).toEqual([
      ["capital", FUNDER],
      ["unsolicited", STRANGER],
    ]);
    expect(l.summary[0]).toMatchObject({ unsolicited_raw: PRICE, revenue_raw: "0", external_revenue_raw: "0", net_raw: "0" });
    expect(l.reconciliation.status).toBe("ok");
  });
});

describe("fees", () => {
  it("sums the fees of an hour up to the last balance snapshot, carries the rest, and writes nothing for an empty hour", async () => {
    seedAccount(w.mirror);
    w.mirror.chain.push(
      feeRecord(at(700), 608958),
      // A record query: the charged fee and twenty tinybars to the node.
      feeRecord(at(800), 225540, 20),
      // After the hour's last snapshot (52 minutes past): it belongs to a later entry.
      feeRecord(at(3300), 984708),
    );
    go(HOUR + 600);
    await pass();
    let l = await ledger();
    expect(l.entries.map((e: { kind: string }) => e.kind)).toEqual(["capital", "fees"]);
    expect(l.entries[1]).toMatchObject({
      n: 2,
      kind: "fees",
      asset: HBAR,
      amount_raw: "834518",
      ts: at(3120),
      event_ts: at(3120),
      since: at(-3000),
      counterparty: null,
      order: null,
      hashscan: null,
    });
    expect(l.reconciliation).toMatchObject({
      status: "ok",
      cutoff: at(3120),
      per_asset: [{ asset: HBAR, booked_raw: "999165482", balance_raw: "999165482", difference_raw: "0" }],
      pending_fees: { asset: HBAR, amount_raw: "984708", transactions: 1 },
    });
    expect(l.summary[0]).toMatchObject({ fees_raw: "834518", pending_fees_raw: "984708" });

    // The next hour has something else to report as well: the carried fee goes into its entry.
    w.mirror.chain.push(sendIn(at(HOUR + 700), STRANGER, 50_000_000));
    go(2 * HOUR + 600);
    await pass();
    l = await ledger();
    expect(l.entries.map((e: { kind: string; amount_raw: string }) => [e.kind, e.amount_raw])).toEqual([
      ["capital", SEED],
      ["fees", "834518"],
      ["unsolicited", "50000000"],
      ["fees", "984708"],
    ]);
    expect(l.entries[3]).toMatchObject({ ts: at(HOUR + 3120), since: at(3120) });
    expect(l.reconciliation).toMatchObject({ status: "ok", cutoff: at(HOUR + 3120), pending_fees: { amount_raw: "0", transactions: 0 } });

    // Three hours in which the account paid nothing: no entry, and the cutoff still moves on.
    go(5 * HOUR + 600);
    await pass();
    await pass();
    l = await ledger();
    expect(await count("ledger_entries", "kind = 'fees'")).toBe(2);
    expect(l.reconciliation).toMatchObject({ status: "ok", cutoff: at(4 * HOUR + 3120) });
    expect(l.reconciliation.per_asset[0].difference_raw).toBe("0");

    // The published fees entry says which span it covers.
    await b.cpa.tick();
    expect(ledgerMessages().filter((m) => m.kind === "fees")).toEqual([
      expect.objectContaining({ amount: "834518", ts: at(3120), since: at(-3000) }),
      expect.objectContaining({ amount: "984708", ts: at(HOUR + 3120), since: at(3120) }),
    ]);
  });

  it("does not write an entry an hour about the fee of its own last entry", async () => {
    seedAccount(w.mirror);
    w.signer.ledger = { mirror: w.mirror, clock: w.clock };
    await pass();
    await b.cpa.tick(); // the capital entry is published: one fee
    go(HOUR + 600);
    await pass();
    await b.cpa.tick(); // the fees entry is published: one more fee, in the next hour
    expect(await kinds()).toEqual(["capital", "fees"]);

    // Hours pass in which nothing happens but that one fee.
    for (let h = 2; h <= 6; h += 1) {
      go(h * HOUR + 600);
      await pass();
      await b.cpa.tick();
    }
    let l = await ledger();
    expect(await count("ledger_entries", "kind = 'fees'")).toBe(1);
    // The books still equal the balance at the last cutoff, and the waiting fee is shown.
    expect(l.reconciliation).toMatchObject({ status: "ok", cutoff: at(3120), pending_fees: { amount_raw: "763859", transactions: 1 } });

    // After a day it is booked anyway, so the books never fall more than a day behind.
    for (let h = 7; h <= 28; h += 3) {
      go(h * HOUR + 600);
      await pass();
    }
    l = await ledger();
    expect(l.entries.map((e: { kind: string; amount_raw: string }) => [e.kind, e.amount_raw])).toEqual([
      ["capital", SEED],
      ["fees", "763859"],
      ["fees", "763859"],
    ]);
    expect(l.reconciliation).toMatchObject({ status: "ok", pending_fees: { amount_raw: "0" } });
    expect(BigInt(l.reconciliation.cutoff.replace(".", ""))).toBeGreaterThan(BigInt(at(25 * HOUR).replace(".", "")));
  });

  it("reads a bounded number of records in one pass and continues in the next", async () => {
    seedAccount(w.mirror);
    for (let i = 0; i < 25; i += 1) w.mirror.chain.push(feeRecord(at(700 + i), 1000));
    w.mirror.pageSize = 2; // five pages a pass: ten records
    go(HOUR + 600);
    await pass();
    expect(await count("account_moves")).toBe(10);
    expect(await count("ledger_entries", "kind = 'fees'")).toBe(0);
    await pass();
    await pass();
    expect(await count("account_moves")).toBe(26);
    const l = await ledger();
    expect(l.entries.map((e: { kind: string; amount_raw: string }) => [e.kind, e.amount_raw])).toEqual([
      ["capital", SEED],
      ["fees", "25000"],
    ]);
    expect(l.reconciliation.status).toBe("ok");
  });
});

describe("refunds", () => {
  async function paidAndLate() {
    seedAccount(w.mirror);
    w.signer.ledger = { mirror: w.mirror, clock: w.clock };
    await pass();
    const o = await order(b);
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
    w.clock.now += 11 * 60_000;
    return o;
  }
  const refundTransfer = () => w.mirror.chain.find((r) => Buffer.from(r.memo_base64 ?? "", "base64").toString().startsWith("f402 refund "))!;

  it("matches the refund transfer on the ledger to the refund the order flow booked", async () => {
    const o = await paidAndLate();
    for (let i = 0; i < 6 && (await stateOf(o.id)) !== "REFUNDED"; i += 1) {
      await b.cpa.tick();
      w.clock.now += 15_000;
    }
    expect(await stateOf(o.id)).toBe("REFUNDED");
    await b.cpa.tick();
    // Booked, but its transfer has not been read back yet.
    expect((await ledger()).reconciliation.unobserved_entries).toEqual([3]);

    go(HOUR + 600);
    await pass();
    const l = await ledger();
    expect(l.entries.map((e: { kind: string }) => e.kind)).toEqual(["capital", "receipt", "refund", "fees"]);
    const [row] = await rows<{ paid_consensus_ts: string }>(w.opened.db, sql`SELECT paid_consensus_ts FROM orders`);
    expect(l.entries[2]).toMatchObject({
      kind: "refund",
      amount_raw: PRICE,
      counterparty: SUBJECT,
      order: o.id,
      // The entry names the payment it returns; `event_ts` is when the money left.
      ts: row!.paid_consensus_ts,
      event_ts: refundTransfer().consensus_timestamp,
    });
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(1);
    const fees = feesPaidThrough(at(3120));
    expect(l.entries[3]).toMatchObject({ kind: "fees", amount_raw: fees.toString() });
    expect(l.reconciliation).toMatchObject({
      status: "ok",
      per_asset: [{ asset: HBAR, booked_raw: (BigInt(SEED) - fees).toString(), difference_raw: "0" }],
      unexplained: [],
      unobserved_entries: [],
    });
    expect(l.summary[0]).toMatchObject({ receipts_raw: PRICE, refunds_raw: PRICE, revenue_raw: "0" });
  });

  it("books the refund itself when it reads the transfer before the order flow has, and still only once", async () => {
    const o = await paidAndLate();
    await b.cpa.tick();
    // Sent, not yet confirmed to the agent.
    expect(await stateOf(o.id)).toBe("REFUNDING");
    expect(w.signer.refundTransfers).toHaveLength(1);
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(0);

    go(HOUR + 600);
    await pass();
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(1);
    await b.cpa.tick();
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("REFUNDED");
    await pass();
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(1);
    expect(await count("ledger_entries", "kind = 'unsolicited'")).toBe(0);
    const l = await ledger();
    expect(l.reconciliation).toMatchObject({ status: "ok", unexplained: [], unobserved_entries: [] });
    expect(ledgerMessages().filter((m) => m.kind === "refund")).toHaveLength(1);
  });

  // What happened on Hedera testnet on Dec 5: a second instance of the agent, with its own
  // database, took two orders and had the shared signer refund them. This database holds
  // neither order, so the payments were unsolicited and the refunds matched nothing.
  it("books a signer refund of a payment it has no order for, against that payment", async () => {
    seedAccount(w.mirror);
    const paidTs = at(700);
    w.mirror.chain.push(sendIn(paidTs, PAYER_A, Number(PRICE)), sendOut(at(800), PAYER_A, Number(PRICE), `f402 refund ${paidTs}`));
    go(HOUR + 600);
    await pass();
    const l = await ledger();
    expect(l.entries.map((e: { kind: string; amount_raw: string; counterparty: string | null }) => [e.kind, e.amount_raw, e.counterparty])).toEqual([
      ["capital", SEED, FUNDER],
      ["unsolicited", PRICE, PAYER_A],
      ["refund", PRICE, PAYER_A],
      ["fees", "221052", null],
    ]);
    expect(l.entries[2]).toMatchObject({ ts: paidTs, event_ts: at(800), order: null });
    expect(l.reconciliation).toMatchObject({ status: "ok", unexplained: [] });
    // Money handed back, not revenue returned.
    expect(l.summary[0]).toMatchObject({ unsolicited_raw: "0", returned_raw: PRICE, refunds_raw: "0", revenue_raw: "0" });
  });

  it("does not book such a refund when amount or recipient differ from the payment", async () => {
    seedAccount(w.mirror);
    const paidTs = at(700);
    w.mirror.chain.push(
      sendIn(paidTs, PAYER_A, Number(PRICE)),
      sendOut(at(800), PAYER_A, Number(PRICE) + 1, `f402 refund ${paidTs}`),
      sendOut(at(900), STRANGER, Number(PRICE), `f402 refund ${paidTs}`),
    );
    go(HOUR + 600);
    await pass();
    const l = await ledger();
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(0);
    expect(l.reconciliation.status).toBe("mismatch");
    expect(l.reconciliation.unexplained.map((u: { consensus_ts: string }) => u.consensus_ts)).toEqual([at(800), at(900)]);
  });

  it("books one such refund per payment, and shows a second transfer as unexplained", async () => {
    seedAccount(w.mirror);
    const paidTs = at(700);
    w.mirror.chain.push(
      sendIn(paidTs, PAYER_A, Number(PRICE)),
      sendOut(at(800), PAYER_A, Number(PRICE), `f402 refund ${paidTs}`),
      sendOut(at(900), PAYER_A, Number(PRICE), `f402 refund ${paidTs}`),
    );
    go(HOUR + 600);
    await pass();
    await pass();
    const l = await ledger();
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(1);
    expect(l.reconciliation.unexplained).toEqual([expect.objectContaining({ consensus_ts: at(900) })]);
  });

  it("does not take a transfer for a refund because its memo says so", async () => {
    const o = await paidAndLate();
    const [row] = await rows<{ paid_consensus_ts: string }>(w.opened.db, sql`SELECT paid_consensus_ts FROM orders`);
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("REFUNDING");
    // A second transfer that names the same payment, to someone else.
    w.mirror.chain.push(sendOut(at(2000), STRANGER, Number(PRICE), `f402 refund ${row!.paid_consensus_ts}`));
    go(HOUR + 600);
    await pass();
    const l = await ledger();
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(1);
    expect(l.reconciliation.status).toBe("mismatch");
    expect(l.reconciliation.unexplained).toEqual([
      expect.objectContaining({ consensus_ts: at(2000), amount_raw: PRICE, counterparty: STRANGER }),
    ]);
  });
});

describe("what the books cannot explain", () => {
  it("shows a transfer out that matches nothing as a mismatch, and books it as a draw once the owner is named", async () => {
    seedAccount(w.mirror);
    w.mirror.chain.push(sendOut(at(300), STRANGER, 100_000_000));
    // Seen at once, before any cutoff: it is never silent.
    await pass();
    expect((await ledger()).reconciliation).toMatchObject({ status: "mismatch", cutoff: at(-480) });

    go(HOUR + 600);
    await pass();
    let l = await ledger();
    // There is no entry for it: no kind says "we do not know".
    expect(l.entries.map((e: { kind: string }) => e.kind)).toEqual(["capital", "fees"]);
    expect(l.reconciliation).toMatchObject({
      status: "mismatch",
      cutoff: at(3120),
      per_asset: [{ asset: HBAR, booked_raw: "999778948", balance_raw: "899778948", difference_raw: "-100000000" }],
      unexplained: [
        {
          consensus_ts: at(300),
          asset: HBAR,
          amount_raw: "100000000",
          counterparty: STRANGER,
          hashscan: `https://hashscan.io/testnet/transaction/${at(300)}`,
        },
      ],
    });
    expect((await b.call("GET", "/health")).json.networks.testnet.ledger).toMatchObject({ reconciliation: "mismatch", unexplained: 1 });
    expect(w.logs.join("\n")).toMatch(/matches nothing/);

    // A person names that account as an owner's: the same transfer is now an owner draw.
    const owned = w.boot({ config: withNetwork({ ownerAccounts: [STRANGER] }) });
    await pass(owned);
    l = await ledger(owned);
    expect(l.entries.map((e: { kind: string; amount_raw: string; counterparty: string | null }) => [e.kind, e.amount_raw, e.counterparty])).toEqual([
      ["capital", SEED, FUNDER],
      ["fees", "221052", null],
      ["draw", "100000000", STRANGER],
    ]);
    expect(l.reconciliation).toMatchObject({
      status: "ok",
      per_asset: [{ asset: HBAR, booked_raw: "899778948", balance_raw: "899778948", difference_raw: "0" }],
      unexplained: [],
    });
    expect(l.summary[0]).toMatchObject({ draws_raw: "100000000", net_raw: "-221052" });
  });

  it("reports a balance that differs from the books even when no record explains why", async () => {
    seedAccount(w.mirror);
    // The balance moved, and the account's listing does not show it.
    const missing = sendOut(at(900), STRANGER, 5_000_000);
    w.mirror.chain.push(missing);
    w.mirror.hidden.add(missing.consensus_timestamp);
    go(HOUR + 600);
    await pass();
    const l = await ledger();
    expect(l.reconciliation).toMatchObject({
      status: "mismatch",
      cutoff: at(3120),
      per_asset: [{ asset: HBAR, booked_raw: SEED, balance_raw: "994778948", difference_raw: "-5221052" }],
      unexplained: [],
    });
    expect(l.reconciliation.detail).toMatch(/do not add up/);
  });
});

describe("a crash and a retry", () => {
  for (const point of ["before_publish", "after_publish"] as const) {
    it(`crash ${point.replace("_", " ")}: one entry, one message`, async () => {
      seedAccount(w.mirror);
      const dying = w.boot({ crashAt: point });
      await pass(dying);
      await expect(dying.cpa.tick()).rejects.toThrow(Crash);
      expect(await count("ledger_entries")).toBe(1);
      expect(await count("ledger_entries", "hcs_sequence IS NOT NULL")).toBe(0);

      const again = w.boot();
      await again.cpa.recover();
      await pass(again);
      await again.cpa.tick();
      expect(await count("ledger_entries")).toBe(1);
      expect(await count("ledger_entries", "hcs_sequence = '1'")).toBe(1);
      expect(ledgerMessages()).toHaveLength(1);
    });
  }

  it("crash after a record was booked and before the reading moved on: booked once", async () => {
    seedAccount(w.mirror);
    w.mirror.chain.push(sendIn(at(100), STRANGER, 7));
    const dying = w.boot({ crashAt: "after_ledger_book" });
    await expect(pass(dying)).rejects.toThrow(Crash);
    expect(await kinds()).toEqual(["capital"]);

    // The dead process still holds the lease: another agent leaves the books alone until it runs out.
    const again = w.boot();
    await pass(again);
    expect(await kinds()).toEqual(["capital"]);
    w.clock.now += 3 * 60_000;
    await pass(again);
    await pass(again);
    await again.cpa.tick();
    expect(await kinds()).toEqual(["capital", "unsolicited"]);
    expect(await count("account_moves")).toBe(2);
    expect(ledgerMessages().map((m) => m.n)).toEqual([1, 2]);
  });
});

describe("related parties", () => {
  it("marks revenue from our own accounts and keeps it out of external revenue", async () => {
    const ours = w.boot({ config: withNetwork({ relatedAccounts: [SUBJECT] }) });
    // Our own test buyer pays for a report, and so does a stranger.
    const own = await order(ours);
    expect((await pay(ours, own.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
    const theirs = await order(ours, { subject: PAYER_A, visibility: "private" });
    expect((await pay(ours, theirs.id, paymentHeader(transfer(w, { from: STRANGER })))).json.state).toBe("PAID");
    const l = await ledger(ours);
    expect(l.entries.map((e: { counterparty: string; related_party: boolean }) => [e.counterparty, e.related_party])).toEqual([
      [SUBJECT, true],
      [STRANGER, false],
    ]);
    expect(l.summary).toEqual([
      expect.objectContaining({
        asset: HBAR,
        receipts_raw: "400000000",
        revenue_raw: "400000000",
        related_revenue_raw: PRICE,
        external_revenue_raw: PRICE,
        net_raw: "400000000",
        external_net_raw: PRICE,
      }),
    ]);
    // Without the setting nobody is related.
    expect((await ledger(b)).summary[0]).toMatchObject({ related_revenue_raw: "0", external_revenue_raw: "400000000" });
  });
});
