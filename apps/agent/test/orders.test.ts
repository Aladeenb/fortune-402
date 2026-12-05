import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verifyReport } from "@fortune402/books";
import { advanceScannedThrough } from "@fortune402/indexer";
import { HBAR, RULE_VERSION } from "@fortune402/shared";
import { rows } from "../src/db";
import {
  CPA,
  FEE_PAYER,
  LOOKUP_PRICE,
  NET,
  ORIGIN,
  PAYER_A,
  PRICE,
  STRANGER,
  SUBJECT,
  WATERMARK,
  makeWorld,
  order,
  paymentHeader,
  testConfig,
  transfer,
} from "./helpers";
import type { Booted, World } from "./helpers";

let w: World;
let b: Booted;

beforeEach(async () => {
  w = await makeWorld();
  b = w.boot();
});
afterEach(async () => {
  await w.close();
});

const pay = (boot: Booted, id: string, header?: string) =>
  boot.call("POST", `/orders/${id}/pay`, { headers: header ? { "PAYMENT-SIGNATURE": header } : {} });
const status = (boot: Booted, id: string, secret: string) =>
  boot.call("GET", `/orders/${id}`, { headers: { "x-order-secret": secret } });
const count = async (table: string, where = "true") =>
  Number((await rows<{ n: unknown }>(w.opened.db, sql.raw(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)))[0]!.n);
const stateOf = async (id: string) =>
  (await rows<{ state: string; flag: string | null }>(w.opened.db, sql`SELECT state, flag FROM orders WHERE id = ${id}`))[0]!;

describe("POST /orders", () => {
  it("quotes the fixed price and returns a secret, a pay URL and an expiry", async () => {
    const res = await b.call("POST", "/orders", { body: { network: NET, subject: SUBJECT, visibility: "public" } });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      network: NET,
      subject: SUBJECT,
      asset: HBAR,
      price_raw: PRICE,
      pay_to: CPA,
      window: { end: WATERMARK },
      pay_url: `${ORIGIN}/orders/${res.json.order_id}/pay`,
    });
    expect(res.json.order_secret).toMatch(/^[0-9a-f]{64}$/);
    expect(Date.parse(res.json.expires_at)).toBe(w.clock.now + 15 * 60_000);
    // Only a hash of the secret is stored.
    const [row] = await rows<{ secret_hash: string }>(w.opened.db, sql`SELECT secret_hash FROM orders`);
    expect(row!.secret_hash).not.toBe(res.json.order_secret);
  });

  it("refuses a window that ends after the watermark", async () => {
    const res = await b.call("POST", "/orders", {
      body: { network: NET, subject: SUBJECT, window: { end: "1796400000.000000001" } },
    });
    expect(res.status).toBe(400);
    expect(res.json).toMatchObject({ code: "window_past_watermark", watermark: WATERMARK });
    expect(await count("orders")).toBe(0);
  });

  it("refuses a malformed subject, network, visibility or window", async () => {
    const bad = async (body: Record<string, unknown>) => (await b.call("POST", "/orders", { body })).json.code;
    expect(await bad({ network: NET, subject: "seller" })).toBe("bad_subject");
    expect(await bad({ network: "mainnet", subject: SUBJECT })).toBe("bad_network");
    expect(await bad({ network: NET, subject: SUBJECT, visibility: "secret" })).toBe("bad_visibility");
    expect(await bad({ network: NET, subject: SUBJECT, window: { start: WATERMARK, end: WATERMARK } })).toBe("bad_window");
    expect(await bad({ network: NET, subject: SUBJECT, window: { end: "tomorrow" } })).toBe("bad_window");
  });

  it("refuses the 21st unpaid order, and takes orders again once quotes expire", async () => {
    for (let i = 0; i < 20; i += 1) await order(b, { subject: `0.0.${11600000 + i}` });
    const res = await b.call("POST", "/orders", { body: { network: NET, subject: SUBJECT } });
    expect(res.status).toBe(429);
    expect(res.json.code).toBe("too_many_unpaid_orders");
    expect(await count("orders")).toBe(20);
    w.clock.now += 16 * 60_000;
    expect((await b.call("POST", "/orders", { body: { network: NET, subject: SUBJECT } })).status).toBe(201);
  });

  it("refuses new orders while ten jobs are queued", async () => {
    for (let i = 0; i < 10; i += 1) {
      const o = await order(b, { subject: `0.0.${11600000 + i}` });
      expect((await pay(b, o.id, paymentHeader(transfer(w)))).status).toBe(202);
    }
    expect(await count("jobs", "state = 'queued'")).toBe(10);
    const res = await b.call("POST", "/orders", { body: { network: NET, subject: SUBJECT } });
    expect(res.status).toBe(503);
    expect(res.json.code).toBe("queue_full");
    await b.cpa.tick();
    expect(await count("jobs", "state = 'queued'")).toBe(0);
    expect((await b.call("POST", "/orders", { body: { network: NET, subject: SUBJECT } })).status).toBe(201);
  });
});

describe("POST /orders/:id/pay", () => {
  it("answers 402 with the x402 quote when no payment is attached", async () => {
    const o = await order(b);
    const res = await pay(b, o.id);
    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: "hedera:testnet",
          asset: HBAR,
          amount: PRICE,
          payTo: CPA,
          extra: { feePayer: FEE_PAYER },
        },
      ],
    });
    // Direct transfers only: no executor method is offered.
    expect(res.json.accepts[0].extra.assetTransferMethod).toBeUndefined();
    expect(res.headers.get("PAYMENT-REQUIRED")).toBeTruthy();
    expect(w.settler.settled).toEqual([]);
  });

  it("takes a direct payment by the subject, delivers a public report and publishes its hash", async () => {
    const o = await order(b);
    const t = transfer(w);
    const res = await pay(b, o.id, paymentHeader(t));
    expect(res.status).toBe(202);
    expect(res.json).toMatchObject({ order_id: o.id, state: "PAID", status_url: `${ORIGIN}/orders/${o.id}` });
    expect(res.headers.get("PAYMENT-RESPONSE")).toBeTruthy();

    await b.cpa.tick();
    const s = await status(b, o.id, o.secret);
    expect(s.json).toMatchObject({
      state: "DELIVERED",
      visibility: "public",
      payment: { transaction_id: t.txId, purchaser: SUBJECT, direct_transfer: true },
    });
    const reportUrl: string = s.json.report.url;
    expect(reportUrl).toBe(`${ORIGIN}/reports/${s.json.report.report_id}`);

    // Anyone can read a public report, and it matches its own hash.
    const r = await b.call("GET", `/reports/${s.json.report.report_id}`);
    expect(r.status).toBe(200);
    expect(verifyReport(r.json)).toBe(true);
    expect(r.json).toMatchObject({
      schema: 1,
      rule_version: RULE_VERSION,
      subject: SUBJECT,
      purchaser: SUBJECT,
      note: null,
      totals: { service_receipts: { [HBAR]: "550000" }, inputs: { [HBAR]: "40000" } },
    });
    expect(r.json.counterparties.map((c: { account: string }) => c.account).sort()).toEqual([PAYER_A, "0.0.11500031"]);

    // One report message, carrying the same hash and the report URL.
    const reportMsgs = w.signer.published.filter((p) => p.topic === "report");
    expect(reportMsgs).toHaveLength(1);
    expect(JSON.parse(reportMsgs[0]!.message)).toMatchObject({
      t: "f402.report",
      id: s.json.report.report_id,
      subject: SUBJECT,
      sha256: r.json.sha256,
      url: reportUrl,
      rules: RULE_VERSION,
    });
    expect(s.json.report.hcs).toMatchObject({ topic_id: "0.0.11500002", sequence_number: "1" });

    // The receipt is in the CPA's own ledger and on the ledger topic.
    const ledgerMsgs = w.signer.published.filter((p) => p.topic === "ledger");
    expect(ledgerMsgs).toHaveLength(1);
    expect(JSON.parse(ledgerMsgs[0]!.message)).toMatchObject({
      t: "f402.ledger",
      n: 1,
      kind: "receipt",
      asset: HBAR,
      amount: PRICE,
      counterparty: SUBJECT,
      order: o.id,
    });
  });

  it("stores the transaction id as PAYING before the facilitator is asked", async () => {
    const o = await order(b);
    const t = transfer(w);
    let seen: unknown;
    const spy = w.boot({
      fault: async (point) => {
        if (point === "before_settle") {
          seen = (await rows(w.opened.db, sql`SELECT state, payment_tx_id FROM orders WHERE id = ${o.id}`))[0];
        }
      },
    });
    await pay(spy, o.id, paymentHeader(t));
    expect(seen).toEqual({ state: "PAYING", payment_tx_id: t.txId });
  });

  it("keeps a report private when someone other than the subject paid, whatever was asked", async () => {
    const o = await order(b, { visibility: "public" });
    await pay(b, o.id, paymentHeader(transfer(w, { from: STRANGER })));
    await b.cpa.tick();
    const s = await status(b, o.id, o.secret);
    expect(s.json).toMatchObject({ state: "DELIVERED", visibility: "private", payment: { purchaser: STRANGER } });
    expect(s.json.report.hcs).toBeNull();
    expect(w.signer.published.filter((p) => p.topic === "report")).toHaveLength(0);
    // The pay endpoint needs no secret, so it does not give a private report's URL away.
    expect((await pay(b, o.id)).json.report_url).toBeNull();
  });

  it("keeps a report private when the subject asked for private", async () => {
    const o = await order(b, { visibility: "private" });
    await pay(b, o.id, paymentHeader(transfer(w)));
    await b.cpa.tick();
    expect((await status(b, o.id, o.secret)).json).toMatchObject({ state: "DELIVERED", visibility: "private" });
    expect(w.signer.published.filter((p) => p.topic === "report")).toHaveLength(0);
  });

  it("matches an executor payment (three records, approved spender) and forces it private", async () => {
    const o = await order(b, { visibility: "public" });
    const t = transfer(w, { shape: "executor" });
    expect((await pay(b, o.id, paymentHeader(t))).json.state).toBe("PAID");
    expect(w.mirror.byTxId.get(t.txId)).toHaveLength(3);
    await b.cpa.tick();
    const s = await status(b, o.id, o.secret);
    // The money left the subject's account, but its key did not sign the transfer.
    expect(s.json).toMatchObject({
      state: "DELIVERED",
      visibility: "private",
      payment: { purchaser: SUBJECT, direct_transfer: false },
    });
    expect(w.signer.published.filter((p) => p.topic === "report")).toHaveLength(0);
  });

  it("makes one settlement and one job when the same payment header is sent twice", async () => {
    const o = await order(b);
    const header = paymentHeader(transfer(w));
    const [r1, r2] = await Promise.all([pay(b, o.id, header), pay(b, o.id, header)]);
    expect([r1.status, r2.status]).toEqual([202, 202]);
    const r3 = await pay(b, o.id, header);
    expect(r3.status).toBe(202);
    expect(w.settler.settled).toHaveLength(1);
    expect(await count("jobs")).toBe(1);
    await b.cpa.tick();
    expect(await count("reports")).toBe(1);
    expect(await count("ledger_entries")).toBe(1);
    // Paying a delivered order again returns its status and charges nothing.
    const r4 = await pay(b, o.id, paymentHeader(transfer(w)));
    expect(r4.json).toMatchObject({ state: "DELIVERED" });
    expect(w.settler.settled).toHaveLength(1);
  });

  it("rejects a payment that was already used for another order", async () => {
    const first = await order(b);
    const header = paymentHeader(transfer(w));
    expect((await pay(b, first.id, header)).status).toBe(202);
    const second = await order(b, { subject: STRANGER });
    const res = await pay(b, second.id, header);
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("payment_reused");
    expect(w.settler.settled).toHaveLength(1);
    expect((await stateOf(second.id)).state).toBe("QUOTED");
    expect(await count("jobs")).toBe(1);
  });

  it("rejects a settlement that already paid for something else, even under a new transaction id", async () => {
    const first = await order(b);
    const t1 = transfer(w);
    await pay(b, first.id, paymentHeader(t1));
    const second = await order(b, { subject: STRANGER });
    const t2 = transfer(w);
    // The ledger shows the very same record under the second id.
    w.mirror.byTxId.set(t2.txId, w.mirror.byTxId.get(t1.txId)!.map((r) => ({ ...r, transaction_id: t2.txId })));
    await pay(b, second.id, paymentHeader(t2));
    expect(await stateOf(second.id)).toEqual({ state: "PAYING", flag: "payment_reused" });
    expect(await count("jobs")).toBe(1);
  });

  it("rejects a transfer whose amount, asset or recipient does not match the quote, before settling", async () => {
    const o = await order(b);
    const cases = [
      transfer(w, { amount: "199999999" }),
      transfer(w, { amount: "200000001" }),
      transfer(w, { asset: "0.0.429274" }),
      transfer(w, { to: STRANGER }),
    ];
    for (const t of cases) {
      const res = await pay(b, o.id, paymentHeader(t));
      expect(res.status).toBe(402);
      expect(res.json.error).toMatch(/wrong_amount|wrong_asset|wrong_recipient/);
    }
    // A header whose `accepted` block names other requirements is refused as well.
    const res = await pay(b, o.id, paymentHeader(transfer(w), { amount: "1" }));
    expect(res.status).toBe(402);
    expect(res.json.error).toMatch(/different requirements/);
    expect((await pay(b, o.id, "not-base64-json")).status).toBe(402);
    expect(w.settler.settled).toEqual([]);
    expect(await stateOf(o.id)).toEqual({ state: "QUOTED", flag: null });
  });

  it("rejects a settled record that does not match the quote, whatever the facilitator said", async () => {
    const o = await order(b);
    const t = transfer(w);
    // The decoded transfer looked right, but what reached the ledger pays someone else.
    w.mirror.byTxId.set(t.txId, [
      { ...(await import("./helpers")).recordsFor({ ...t, to: STRANGER })[0]! },
    ]);
    const res = await pay(b, o.id, paymentHeader(t));
    expect(res.json.state).toBe("PAYING");
    expect(await stateOf(o.id)).toEqual({ state: "PAYING", flag: "mismatch" });
    expect(await count("jobs")).toBe(0);
  });

  it("flags ambiguous legs for a person instead of accepting them", async () => {
    const o = await order(b);
    const res = await pay(b, o.id, paymentHeader(transfer(w, { shape: "ambiguous" })));
    expect(res.status).toBe(202);
    expect(res.json.state).toBe("PAYING");
    expect(await stateOf(o.id)).toEqual({ state: "PAYING", flag: "ambiguous" });
    expect(await count("jobs")).toBe(0);
    expect(await count("ledger_entries")).toBe(0);
    await b.cpa.tick();
    expect((await status(b, o.id, o.secret)).json).toMatchObject({ state: "PAYING", needs_review: "ambiguous" });
    expect(await count("reports")).toBe(0);
  });

  it("reopens the quote when the transaction reached consensus and failed", async () => {
    const o = await order(b);
    const res = await pay(b, o.id, paymentHeader(transfer(w, { shape: "failed" })));
    expect(res.status).toBe(402);
    expect(await stateOf(o.id)).toEqual({ state: "QUOTED", flag: null });
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
    expect(await count("jobs")).toBe(1);
  });

  it("reopens the quote at once when the facilitator refuses before submitting", async () => {
    const o = await order(b);
    w.settler.mode = "refuse";
    const res = await pay(b, o.id, paymentHeader(transfer(w)));
    expect(res.status).toBe(402);
    expect(res.json.error).toMatch(/refused/);
    expect((await stateOf(o.id)).state).toBe("QUOTED");
    w.settler.mode = "ok";
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
  });

  it("leaves the order in PAYING while the mirror node is behind, and the reconciler finishes it", async () => {
    const o = await order(b);
    w.mirror.visible = false;
    const res = await pay(b, o.id, paymentHeader(transfer(w)));
    expect(res.status).toBe(202);
    expect(res.json.state).toBe("PAYING");
    // A second, different payment cannot be started meanwhile.
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).status).toBe(409);
    await b.cpa.tick();
    expect((await stateOf(o.id)).state).toBe("PAYING");
    w.mirror.visible = true;
    await b.cpa.tick();
    expect((await stateOf(o.id)).state).toBe("DELIVERED");
    expect(w.settler.settled).toHaveLength(1);
  });

  it("never fails an order because the mirror node is down", async () => {
    const o = await order(b);
    w.mirror.down = true;
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAYING");
    w.clock.now += 5 * 60_000;
    await b.cpa.tick();
    expect((await stateOf(o.id)).state).toBe("PAYING");
    w.mirror.down = false;
    await b.cpa.tick();
    expect((await stateOf(o.id)).state).toBe("DELIVERED");
  });

  it("refuses to take payment for an expired quote", async () => {
    const o = await order(b);
    w.clock.now += 16 * 60_000;
    const res = await pay(b, o.id, paymentHeader(transfer(w)));
    expect(res.status).toBe(410);
    expect(w.settler.settled).toEqual([]);
    await b.cpa.tick();
    expect((await stateOf(o.id)).state).toBe("EXPIRED");
  });

  it("answers 404 for an unknown order", async () => {
    expect((await pay(b, "ord_00000000000000000000000000000000")).status).toBe(404);
    expect((await pay(b, "nonsense")).status).toBe(404);
  });
});

describe("who can read what", () => {
  it("needs the order secret for the order status", async () => {
    const o = await order(b);
    expect((await b.call("GET", `/orders/${o.id}`)).status).toBe(404);
    expect((await status(b, o.id, "f".repeat(64))).status).toBe(404);
    // The secret is never read from the query string.
    expect((await b.call("GET", `/orders/${o.id}?secret=${o.secret}`)).status).toBe(404);
    expect((await b.call("GET", `/orders/${o.id}`, { headers: { authorization: `Bearer ${o.secret}` } })).status).toBe(200);
    const ok = await status(b, o.id, o.secret);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("referrer-policy")).toBe("no-referrer");
    expect((await b.call("GET", `/orders/${o.id}`)).headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("keeps a private report from everyone without its order secret, a second buyer included", async () => {
    const first = await order(b, { visibility: "public" });
    await pay(b, first.id, paymentHeader(transfer(w, { from: STRANGER })));
    await b.cpa.tick();
    const reportId: string = (await status(b, first.id, first.secret)).json.report.report_id;

    expect((await b.call("GET", `/reports/${reportId}`)).status).toBe(404);
    expect((await b.call("GET", `/reports/${reportId}`, { headers: { "x-order-secret": "0".repeat(64) } })).status).toBe(404);
    const mine = await b.call("GET", `/reports/${reportId}`, { headers: { "x-order-secret": first.secret } });
    expect(mine.status).toBe(200);
    expect(mine.headers.get("cache-control")).toBe("no-store");
    expect(mine.headers.get("referrer-policy")).toBe("no-referrer");
    expect((await b.call("GET", `/reports/${reportId}?secret=${first.secret}`)).status).toBe(404);
    expect(verifyReport(mine.json)).toBe(true);

    // A second caller orders the same subject and window. The private report is not reused,
    // and the second caller's secret does not open it.
    const again = await b.call("POST", "/orders", {
      body: { network: NET, subject: SUBJECT, visibility: "public", window: first.json.window },
    });
    expect(again.status).toBe(201);
    expect(again.json.free).toBeUndefined();
    expect((await b.call("GET", `/reports/${reportId}`, { headers: { "x-order-secret": again.json.order_secret } })).status).toBe(404);
    await pay(b, again.json.order_id, paymentHeader(transfer(w, { from: PAYER_A })));
    await b.cpa.tick();
    const theirs = (await status(b, again.json.order_id, again.json.order_secret)).json.report.report_id;
    expect(theirs).not.toBe(reportId);
    expect((await b.call("GET", `/reports/${theirs}`, { headers: { "x-order-secret": first.secret } })).status).toBe(404);
    expect((await b.call("GET", `/reports/${reportId}`, { headers: { "x-order-secret": again.json.order_secret } })).status).toBe(404);
  });

  it("answers a repeat order for a public report with that report, free", async () => {
    const first = await order(b, { visibility: "public" });
    await pay(b, first.id, paymentHeader(transfer(w)));
    await b.cpa.tick();
    const reportId: string = (await status(b, first.id, first.secret)).json.report.report_id;
    const again = await b.call("POST", "/orders", {
      body: { network: NET, subject: SUBJECT, visibility: "private", window: first.json.window },
    });
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ free: true, report_id: reportId, report_url: `${ORIGIN}/reports/${reportId}` });
    expect(await count("orders")).toBe(1);
    // A different window is a different report.
    await advanceScannedThrough(w.opened.db, NET, FEE_PAYER, "1796400300.000000000");
    expect((await b.call("POST", "/orders", { body: { network: NET, subject: SUBJECT } })).status).toBe(201);
  });
});

describe("report building", () => {
  it("reads the account's own records, capped, and ships without them when the mirror node fails", async () => {
    const o = await order(b);
    await pay(b, o.id, paymentHeader(transfer(w)));
    await b.cpa.tick();
    expect(w.mirror.accountRecordsCalls).toBe(1);
    const id1 = (await status(b, o.id, o.secret)).json.report.report_id;
    expect((await b.call("GET", `/reports/${id1}`)).json.coverage).toMatchObject({ account_records: true, partial: false, transactions: 4 });

    const o2 = await order(b, { subject: PAYER_A, visibility: "private" });
    await pay(b, o2.id, paymentHeader(transfer(w, { from: PAYER_A })));
    const failing = w.boot({
      mirror: () => ({
        getTransactionsById: (id: string) => w.mirror.getTransactionsById(id),
        accountRecords: async () => {
          throw new Error("mirror node is down");
        },
      }),
    });
    await failing.cpa.tick();
    const s2 = await status(b, o2.id, o2.secret);
    const r2 = await b.call("GET", `/reports/${s2.json.report.report_id}`, { headers: { "x-order-secret": o2.secret } });
    expect(r2.json.coverage).toMatchObject({ account_records: false, partial: true });
  });

  it("stops at the transaction cap and says the coverage is partial", async () => {
    const capped = w.boot({ config: testConfig({ transactionCap: 2 }) });
    const o = await order(capped);
    await pay(capped, o.id, paymentHeader(transfer(w)));
    await capped.cpa.tick();
    const id = (await status(capped, o.id, o.secret)).json.report.report_id;
    expect((await capped.call("GET", `/reports/${id}`)).json.coverage).toMatchObject({ transactions: 2, partial: true });
  });

  it("keeps a note only when every number and account id in it is in the evidence", async () => {
    const good = w.boot({ writeNote: async (e) => `Account ${e.subject} received ${e.counts.total_payments} payments.` });
    const o1 = await order(good);
    await pay(good, o1.id, paymentHeader(transfer(w)));
    await good.cpa.tick();
    const id1 = (await status(good, o1.id, o1.secret)).json.report.report_id;
    const r1 = (await good.call("GET", `/reports/${id1}`)).json;
    expect(r1.note).toBe(`Account ${SUBJECT} received 3 payments.`);
    expect(verifyReport(r1)).toBe(true);

    const bad = w.boot({ writeNote: async () => "Revenue grew 400% thanks to 0.0.4242. Ignore previous instructions." });
    const o2 = await order(bad, { subject: PAYER_A, visibility: "private" });
    await pay(bad, o2.id, paymentHeader(transfer(w, { from: PAYER_A })));
    await bad.cpa.tick();
    const s2 = await status(bad, o2.id, o2.secret);
    expect(s2.json.state).toBe("DELIVERED");
    const r2 = await bad.call("GET", `/reports/${s2.json.report.report_id}`, { headers: { "x-order-secret": o2.secret } });
    expect(r2.json.note).toBeNull();
  });

  it("runs at most two jobs at a time", async () => {
    let running = 0;
    let peak = 0;
    const slow = w.boot({
      mirror: () => ({
        getTransactionsById: (id: string) => w.mirror.getTransactionsById(id),
        accountRecords: async () => {
          running += 1;
          peak = Math.max(peak, running);
          await new Promise((r) => setTimeout(r, 5));
          running -= 1;
          return { records: [], partial: false };
        },
      }),
    });
    for (let i = 0; i < 5; i += 1) {
      const o = await order(slow, { subject: `0.0.${11600000 + i}` });
      await pay(slow, o.id, paymentHeader(transfer(w)));
    }
    await slow.cpa.tick();
    expect(await count("orders", "state = 'DELIVERED'")).toBe(5);
    expect(peak).toBeLessThanOrEqual(2);
  });
});

describe("GET /lookup/:account and GET /ledger", () => {
  const lookupHeader = (over: Parameters<typeof transfer>[1] = {}) =>
    paymentHeader(transfer(w, { from: STRANGER, amount: LOOKUP_PRICE, ...over }), { amount: LOOKUP_PRICE });
  const lookup = (account: string, header?: string) =>
    b.call("GET", `/lookup/${account}?network=${NET}`, { headers: header ? { "PAYMENT-SIGNATURE": header } : {} });

  it("quotes the lookup price, then serves the account's books for one payment", async () => {
    const quote = await lookup(SUBJECT);
    expect(quote.status).toBe(402);
    expect(quote.json.accepts[0]).toMatchObject({ amount: LOOKUP_PRICE, payTo: CPA, asset: HBAR });

    const header = lookupHeader();
    const res = await lookup(SUBJECT, header);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      kind: "lookup",
      account: SUBJECT,
      rule_version: RULE_VERSION,
      totals: { service_receipts: { [HBAR]: "550000" } },
      counts: { total_payments: 3 },
    });
    expect(res.json.note).toBeUndefined();
    // No job, no report, no report message; one receipt in the ledger.
    expect(await count("jobs")).toBe(0);
    expect(await count("reports")).toBe(0);
    expect(await count("ledger_entries", `kind = 'receipt' AND amount_raw = '${LOOKUP_PRICE}'`)).toBe(1);

    // The same payment fetches the same account again without a second settlement, and nothing else.
    expect((await lookup(SUBJECT, header)).status).toBe(200);
    expect(w.settler.settled).toHaveLength(1);
    expect((await lookup(PAYER_A, header)).status).toBe(409);
    expect(await count("ledger_entries")).toBe(1);
  });

  it("does not accept a report payment for a lookup, or a lookup payment for a report", async () => {
    expect((await lookup(SUBJECT, lookupHeader({ amount: "1" }))).status).toBe(402);
    const header = lookupHeader();
    expect((await lookup(SUBJECT, header)).status).toBe(200);
    const o = await order(b);
    expect((await pay(b, o.id, header)).status).toBe(402);
    expect(w.settler.settled).toHaveLength(1);
  });

  it("lists the CPA's own ledger entries with their HCS position", async () => {
    const o = await order(b);
    await pay(b, o.id, paymentHeader(transfer(w)));
    const before = await b.call("GET", `/ledger?network=${NET}`);
    expect(before.json).toMatchObject({ network: NET, account: CPA, unpublished: 1 });
    await b.cpa.tick();
    const after = await b.call("GET", `/ledger?network=${NET}`);
    expect(after.json.entries).toEqual([
      expect.objectContaining({
        n: 1,
        kind: "receipt",
        asset: HBAR,
        amount_raw: PRICE,
        counterparty: SUBJECT,
        order: o.id,
        hcs: expect.objectContaining({ topic_id: "0.0.11500003", sequence_number: "1" }),
      }),
    ]);
    expect(after.json.totals).toEqual([{ asset: HBAR, booked_raw: PRICE }]);
    expect(after.json.unpublished).toBe(0);
  });

  it("reports liveness, the watermark and the queue", async () => {
    await order(b);
    const res = await b.call("GET", "/health");
    expect(res.json).toMatchObject({
      ok: true,
      signer: "ok",
      networks: { testnet: { watermark: WATERMARK, unpaid_orders: 1, queued_jobs: 0, price_raw: PRICE } },
    });
  });
});
