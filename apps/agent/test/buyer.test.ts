import { describe, expect, it } from "vitest";
import { busyMessage, buyerKeyStatus, existingOrderStep, hollowAccountMessage, orderFromStatus } from "../src/buyer";

const BUYER = "0.0.11500010";
const answering = (status: number, body: unknown) => async (url: string) => {
  expect(url).toBe(`https://mirror.example/api/v1/accounts/${BUYER}?transactions=false`);
  return new Response(JSON.stringify(body), { status });
};

describe("buyer script checks", () => {
  it("tells a hollow account from one that has a key", async () => {
    const key = { _type: "ECDSA_SECP256K1", key: "02".padEnd(66, "a") };
    expect(await buyerKeyStatus(answering(200, { account: BUYER, key }), "https://mirror.example/", BUYER)).toBe("ok");
    // Created by a faucet transfer and never signed anything: the ledger holds no key for it.
    expect(await buyerKeyStatus(answering(200, { account: BUYER, key: null }), "https://mirror.example", BUYER)).toBe("hollow");
    expect(await buyerKeyStatus(answering(404, { _status: { messages: [{ message: "Not found" }] } }), "https://mirror.example", BUYER)).toBe("missing");
  });

  it("does not block a payment because the mirror node could not be asked", async () => {
    expect(await buyerKeyStatus(answering(503, {}), "https://mirror.example", BUYER)).toBe("unchecked");
    const failing = async () => {
      throw new Error("offline");
    };
    expect(await buyerKeyStatus(failing, "https://mirror.example", BUYER)).toBe("unchecked");
    expect(await buyerKeyStatus(answering(200, { account: BUYER }), "https://mirror.example", BUYER)).toBe("unchecked");
  });

  it("says what to do about a hollow account", () => {
    const text = hollowAccountMessage(BUYER);
    expect(text).toContain(`send any one transaction from ${BUYER}`);
    expect(text).toContain("invalid_exact_hedera_payload_signature_invalid");
    expect(text).toContain("nothing was paid");
  });

  it("turns 429 and 503 into a plain sentence, and leaves other answers alone", () => {
    expect(busyMessage(429, "order", "too_many_quotes")).toMatch(/too many quotes.*Nothing was ordered and nothing was paid.*Wait a few minutes/);
    expect(busyMessage(429, "order", "too_many_unpaid_orders")).toMatch(/unpaid orders/);
    expect(busyMessage(429, "pay")).toMatch(/too many requests/);
    expect(busyMessage(503, "order", "not_indexed")).toMatch(/not indexed this network yet.*Try again in a few minutes/);
    expect(busyMessage(503, "pay", "queue_full")).toMatch(/queue is full.*Nothing is owed unless a transfer shows on HashScan/);
    expect(busyMessage(503, "order")).toMatch(/not available right now/);
    expect(busyMessage(402, "pay")).toBeNull();
    expect(busyMessage(500, "order")).toBeNull();
  });
});

describe("paying an order that already exists", () => {
  const id = `ord_${"ab".repeat(16)}`;
  // What GET /orders/{id} answers for an order the website's order page created.
  const status = {
    order_id: id,
    network: "testnet",
    subject: BUYER,
    window: { start: "1796317200.000000000", end: "1796400000.000000000" },
    rule_version: "2",
    state: "QUOTED",
    visibility_requested: "public",
    visibility: null,
    asset: "0.0.0",
    price_raw: "200000000",
    pay_to: "0.0.11500001",
    expires_at: "2026-12-05T12:00:00.000Z",
    needs_review: null,
    payment: null,
    report: null,
    refund: null,
  };

  it("reads the order's own network, price and recipient, and builds its pay and status URLs", () => {
    expect(orderFromStatus("https://cpa.example/", id, "s3cret", status)).toEqual({
      order_id: id,
      order_secret: "s3cret",
      network: "testnet",
      subject: BUYER,
      visibility_requested: "public",
      asset: "0.0.0",
      price_raw: "200000000",
      pay_to: "0.0.11500001",
      expires_at: "2026-12-05T12:00:00.000Z",
      pay_url: `https://cpa.example/orders/${id}/pay`,
      status_url: `https://cpa.example/orders/${id}`,
      state: "QUOTED",
    });
  });

  it("pays nothing on an answer that is not that order", () => {
    expect(() => orderFromStatus("https://cpa.example", id, "s", { ...status, order_id: `ord_${"cd".repeat(16)}` })).toThrow(/different order/);
    expect(() => orderFromStatus("https://cpa.example", id, "s", { ...status, price_raw: "2.5" })).toThrow(/price_raw/);
    expect(() => orderFromStatus("https://cpa.example", id, "s", { ...status, pay_to: undefined })).toThrow(/pay_to/);
    expect(() => orderFromStatus("https://cpa.example", id, "s", { error: "no such order" })).toThrow();
    expect(() => orderFromStatus("https://cpa.example", "ord_1", "s", status)).toThrow(/order id/);
  });

  it("pays a quoted order, waits for one that is paid or being paid, and stops at an expired one", () => {
    expect(existingOrderStep("QUOTED")).toBe("pay");
    expect(existingOrderStep("EXPIRED")).toBe("expired");
    for (const state of ["PAYING", "PAID", "BUILDING", "PUBLISHING", "DELIVERED", "REFUND_DUE", "REFUNDING", "REFUNDED"]) {
      expect(existingOrderStep(state)).toBe("wait");
    }
  });
});
