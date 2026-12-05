import { describe, expect, it } from "vitest";
import { busyMessage, buyerKeyStatus, hollowAccountMessage } from "../src/buyer";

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
