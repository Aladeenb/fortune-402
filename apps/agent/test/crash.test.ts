import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Crash } from "../src/cpa";
import type { FaultPoint } from "../src/cpa";
import { rows } from "../src/db";
import { NET, PRICE, SUBJECT, makeWorld, order, paymentHeader, transfer } from "./helpers";
import type { Booted, World } from "./helpers";

// "Kill the agent just before and just after settle, HCS submit and refund: one charge,
// one report, at most one refund." A crash is a fault hook that throws; a restart is a
// new agent on the same database and the same outside world, followed by recover().

let w: World;

beforeEach(async () => {
  w = await makeWorld();
});
afterEach(async () => {
  await w.close();
});

const pay = (boot: Booted, id: string, header: string) =>
  boot.call("POST", `/orders/${id}/pay`, { headers: { "PAYMENT-SIGNATURE": header } });
const stateOf = async (id: string) =>
  (await rows<{ state: string }>(w.opened.db, sql`SELECT state FROM orders WHERE id = ${id}`))[0]!.state;
const count = async (table: string, where = "true") =>
  Number((await rows<{ n: unknown }>(w.opened.db, sql.raw(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)))[0]!.n);
const reportMessages = () => w.signer.published.filter((p) => p.topic === "report");

describe("crash around settle", () => {
  it("just before settle: nothing was charged, and the quote opens again once the transaction can no longer land", async () => {
    const dying = w.boot({ crashAt: "before_settle" });
    const o = await order(dying);
    const res = await pay(dying, o.id, paymentHeader(transfer(w)));
    expect(res.status).toBe(500);
    expect(w.settler.settled).toEqual([]);
    expect(await stateOf(o.id)).toBe("PAYING");

    const b = w.boot();
    await b.cpa.recover();
    // The transaction could still be valid: the order waits.
    expect(await stateOf(o.id)).toBe("PAYING");
    w.clock.now += 5 * 60_000;
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("QUOTED");
    expect(await count("jobs")).toBe(0);

    // The buyer pays again with a fresh transfer: one charge in total.
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("DELIVERED");
    expect(w.settler.settled).toHaveLength(1);
    expect(await count("reports")).toBe(1);
    expect(await count("ledger_entries", "kind = 'receipt'")).toBe(1);
  });

  it("just after settle: the stored transaction id is found on the mirror node and the job runs once", async () => {
    const dying = w.boot({ crashAt: "after_settle" });
    const o = await order(dying);
    const header = paymentHeader(transfer(w));
    expect((await pay(dying, o.id, header)).status).toBe(500);
    expect(w.settler.settled).toHaveLength(1);
    expect(await stateOf(o.id)).toBe("PAYING");
    expect(await count("jobs")).toBe(0);

    const b = w.boot();
    await b.cpa.recover();
    expect(await stateOf(o.id)).toBe("DELIVERED");
    // The buyer retries with the same header after the restart: no second charge, no second job.
    expect((await pay(b, o.id, header)).json.state).toBe("DELIVERED");
    await b.cpa.tick();
    expect(w.settler.settled).toHaveLength(1);
    expect(await count("jobs")).toBe(1);
    expect(await count("reports")).toBe(1);
    expect(reportMessages()).toHaveLength(1);
    expect(await count("ledger_entries", "kind = 'receipt'")).toBe(1);
  });

  it("just after settle, with the buyer retrying before the restart finished: still one charge", async () => {
    const dying = w.boot({ crashAt: "after_settle" });
    const o = await order(dying);
    const header = paymentHeader(transfer(w));
    await pay(dying, o.id, header);
    const b = w.boot();
    // No recover() yet: the retry itself finds the payment.
    expect((await pay(b, o.id, header)).json.state).toBe("PAID");
    await b.cpa.recover();
    expect(w.settler.settled).toHaveLength(1);
    expect(await count("jobs")).toBe(1);
    expect(await count("reports")).toBe(1);
  });
});

describe("crash around the HCS submit", () => {
  for (const point of ["before_publish", "after_publish"] as const) {
    it(`${point.replace("_", " ")}: one report, one report message`, async () => {
      const dying = w.boot({ crashAt: point });
      const o = await order(dying);
      expect((await pay(dying, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
      await expect(dying.cpa.tick()).rejects.toBeInstanceOf(Crash);
      expect(await stateOf(o.id)).toBe("PUBLISHING");
      expect(reportMessages()).toHaveLength(point === "before_publish" ? 0 : 1);

      const b = w.boot();
      await b.cpa.recover();
      expect(await stateOf(o.id)).toBe("DELIVERED");
      expect(await count("reports")).toBe(1);
      expect(reportMessages()).toHaveLength(1);
      // Every attempt carried the same idempotency key.
      const keys = new Set(w.signer.publishCalls.filter((c) => c.topic === "report").map((c) => c.idempotencyKey));
      expect(keys.size).toBe(1);
      const [report] = await rows<{ hcs_sequence: string; sha256: string }>(w.opened.db, sql`SELECT * FROM reports`);
      expect(report!.hcs_sequence).toBe("1");
      expect(JSON.parse(reportMessages()[0]!.message).sha256).toBe(report!.sha256);
      // The ledger entry was published once as well.
      expect(w.signer.published.filter((p) => p.topic === "ledger")).toHaveLength(1);
      expect(w.settler.settled).toHaveLength(1);
    });
  }

  it("retries a failed publish and delivers once the signer is back", async () => {
    const b = w.boot();
    const o = await order(b);
    await pay(b, o.id, paymentHeader(transfer(w)));
    w.signer.failPublish = true;
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("PUBLISHING");
    w.signer.failPublish = false;
    w.clock.now += 10_000;
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("DELIVERED");
    expect(reportMessages()).toHaveLength(1);
  });
});

describe("refunds", () => {
  /** A paid order whose job cannot finish in time. */
  async function paidAndLate(b: Booted) {
    const o = await order(b);
    expect((await pay(b, o.id, paymentHeader(transfer(w)))).json.state).toBe("PAID");
    w.clock.now += 11 * 60_000;
    return o;
  }

  /** Ticks with the clock moving, as the production loop does, until the order settles down. */
  async function settle(b: Booted, id: string) {
    for (let i = 0; i < 6 && (await stateOf(id)) !== "REFUNDED"; i += 1) {
      await b.cpa.tick();
      w.clock.now += 15_000;
    }
  }

  it("refunds a job that did not deliver within ten minutes, through the signer, once", async () => {
    const b = w.boot();
    const o = await paidAndLate(b);
    await b.cpa.tick();
    // Prepared and stored before it is submitted; the signer says "confirmed" only on a later call.
    expect(await stateOf(o.id)).toBe("REFUNDING");
    const [row] = await rows<{ refund_tx_id: string; paid_consensus_ts: string }>(w.opened.db, sql`SELECT * FROM orders`);
    expect(row!.refund_tx_id).toBe(w.signer.refunds.get(row!.paid_consensus_ts)!.id);
    await settle(b, o.id);
    expect(await stateOf(o.id)).toBe("REFUNDED");
    expect(w.signer.refundTransfers).toHaveLength(1);
    expect(await count("reports")).toBe(0);

    // The refund is its own ledger entry, published after the receipt.
    await b.cpa.tick();
    const ledger = (await b.call("GET", `/ledger?network=${NET}`)).json;
    expect(ledger.entries.map((e: { kind: string; amount_raw: string }) => [e.kind, e.amount_raw])).toEqual([
      ["receipt", PRICE],
      ["refund", PRICE],
    ]);
    expect(ledger.totals).toEqual([{ asset: "0.0.0", booked_raw: "0" }]);
    expect(ledger.unpublished).toBe(0);

    const status = await b.call("GET", `/orders/${o.id}`, { headers: { "x-order-secret": o.secret } });
    expect(status.json).toMatchObject({ state: "REFUNDED", report: null, refund: { amount_raw: PRICE } });
    // More ticks change nothing.
    await settle(b, o.id);
    expect(w.signer.refundTransfers).toHaveLength(1);
    expect(await count("ledger_entries", "kind = 'refund'")).toBe(1);
  });

  const points: FaultPoint[] = [
    "before_refund_prepare",
    "after_refund_prepare",
    "before_refund_submit",
    "after_refund_submit",
  ];
  for (const point of points) {
    it(`crash ${point.replace(/_/g, " ")}: at most one refund`, async () => {
      const dying = w.boot({ crashAt: point });
      const o = await paidAndLate(dying);
      await expect(dying.cpa.tick()).rejects.toBeInstanceOf(Crash);
      expect(["REFUND_DUE", "REFUNDING"]).toContain(await stateOf(o.id));

      const b = w.boot();
      await b.cpa.recover();
      await settle(b, o.id);
      expect(await stateOf(o.id)).toBe("REFUNDED");
      expect(w.signer.refundTransfers).toHaveLength(1);
      expect(w.signer.refunds.size).toBe(1);
      expect(await count("ledger_entries", "kind = 'refund'")).toBe(1);
      expect(w.settler.settled).toHaveLength(1);
      expect(await count("reports")).toBe(0);
    });
  }

  it("leaves a refund the signer refuses for a person, and does not ask again", async () => {
    const b = w.boot();
    w.signer.refuseRefund = true;
    const o = await paidAndLate(b);
    await b.cpa.tick();
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("REFUND_DUE");
    expect(w.signer.prepareCalls).toBe(1);
    expect(w.signer.refundTransfers).toHaveLength(0);
    const status = await b.call("GET", `/orders/${o.id}`, { headers: { "x-order-secret": o.secret } });
    expect(status.json.needs_review).toBe("refund_refused");
  });

  it("does not refund an order that was delivered", async () => {
    const b = w.boot();
    const o = await order(b);
    await pay(b, o.id, paymentHeader(transfer(w)));
    await b.cpa.tick();
    w.clock.now += 60 * 60_000;
    await b.cpa.tick();
    expect(await stateOf(o.id)).toBe("DELIVERED");
    expect(w.signer.prepareCalls).toBe(0);
  });

  it("refunds a job that keeps failing, without waiting for the deadline to pass twice", async () => {
    const b = w.boot({
      mirror: () => ({
        getTransactionsById: (id: string) => w.mirror.getTransactionsById(id),
        accountRecords: async () => ({ records: [], partial: false }),
      }),
      writeNote: async () => {
        throw new Error("unused");
      },
    });
    const o = await order(b, { subject: SUBJECT });
    await pay(b, o.id, paymentHeader(transfer(w)));
    w.signer.failPublish = true;
    for (let i = 0; i < 40; i += 1) {
      await b.cpa.tick();
      w.clock.now += 10_000;
    }
    expect(["REFUND_DUE", "REFUNDING", "REFUNDED"]).toContain(await stateOf(o.id));
  });
});
