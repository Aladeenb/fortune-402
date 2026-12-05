import { describe, expect, it } from "vitest";
import { x402Client } from "@x402/core/client";
import { decodePaymentSignatureHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { PrivateKey, createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { HBAR } from "@fortune402/shared";
import { loadConfig } from "../src/config";
import {
  checkInspected,
  effectiveVisibility,
  requirementsFor,
  toMirrorTxId,
  txValidUntilMs,
  verifyPayment,
} from "../src/payment";
import type { Expected } from "../src/payment";
import { PaymentUndecodable, inspectPayload } from "../src/settler";
import { CPA, FEE_PAYER, NET, PRICE, STRANGER, SUBJECT, recordsFor } from "./helpers";

const expected: Expected = { network: NET, asset: HBAR, amountRaw: PRICE, payTo: CPA, feePayer: FEE_PAYER };
const TX = `${FEE_PAYER}-1796400595-000000001`;

/** A real partially signed transfer, built by the x402 client library with a key made here. */
async function signedPayment(over: Partial<Expected> = {}) {
  const key = PrivateKey.generateECDSA();
  const signer = createClientHederaSigner(SUBJECT, key, { network: "hedera:testnet" });
  const client = new x402Client().register("hedera:*", new ExactHederaScheme(signer));
  client.setSpendControls(false);
  const requirements = requirementsFor({ ...expected, ...over });
  const payload = await client.createPaymentPayload({
    x402Version: 2,
    resource: { url: "https://cpa.example/orders/x/pay" },
    accepts: [requirements],
  });
  // Through the header and back, as it arrives at the agent.
  return decodePaymentSignatureHeader(encodePaymentSignatureHeader(payload));
}

describe("decoding the client's signed transfer (real x402 client, no network)", () => {
  it("reads the transaction id, the fee payer and the legs before anything is settled", async () => {
    const inspected = inspectPayload(await signedPayment());
    expect(inspected.transactionId).toMatch(new RegExp(`^${FEE_PAYER.replace(/\./g, "\\.")}-\\d+-\\d{9}$`));
    expect(inspected.txPayer).toBe(FEE_PAYER);
    expect(inspected.onlyTransfers).toBe(true);
    expect(inspected.transfers).toEqual({ [HBAR]: { [SUBJECT]: `-${PRICE}`, [CPA]: PRICE } });
    expect(checkInspected(inspected, expected)).toEqual({ ok: true, payer: SUBJECT });
    // Valid for at most three minutes from its valid-start time.
    expect(txValidUntilMs(inspected.transactionId)).toBeGreaterThan(Date.now());
    expect(txValidUntilMs(inspected.transactionId)).toBeLessThan(Date.now() + 181_000);
  });

  it("rejects a transfer with the wrong amount, asset, recipient or fee payer", async () => {
    const code = async (over: Partial<Expected>) => {
      const res = checkInspected(inspectPayload(await signedPayment(over)), expected);
      return res.ok ? "ok" : res.code;
    };
    expect(await code({ amountRaw: "199999999" })).toBe("wrong_amount");
    expect(await code({ amountRaw: "200000001" })).toBe("wrong_amount");
    expect(await code({ payTo: STRANGER })).toBe("wrong_recipient");
    expect(await code({ asset: "0.0.429274" })).toBe("wrong_asset");
    expect(await code({ feePayer: "0.0.9185802" })).toBe("wrong_fee_payer");
  });

  it("refuses a payload without a transaction (an executor authorization) and undecodable bytes", () => {
    const base = { x402Version: 2, accepted: requirementsFor(expected) };
    expect(() => inspectPayload({ ...base, payload: { payer: SUBJECT, executor: "0.0.7000", authorization: "0x00" } })).toThrow(
      PaymentUndecodable,
    );
    expect(() => inspectPayload({ ...base, payload: { transaction: "AAAA" } })).toThrow(PaymentUndecodable);
  });
});

describe("checkInspected", () => {
  const tx = (transfers: Record<string, Record<string, string>>, over = {}) => ({
    transactionId: TX,
    txPayer: FEE_PAYER,
    onlyTransfers: true,
    transfers,
    ...over,
  });

  it("refuses extra legs, a second asset and anything that is not a plain transfer", () => {
    const code = (t: ReturnType<typeof tx>) => {
      const r = checkInspected(t, expected);
      return r.ok ? "ok" : r.code;
    };
    expect(code(tx({ [HBAR]: { [SUBJECT]: `-${PRICE}`, [CPA]: PRICE } }))).toBe("ok");
    expect(code(tx({ [HBAR]: { [SUBJECT]: "-100000000", [STRANGER]: "-100000000", [CPA]: PRICE } }))).toBe("extra_legs");
    expect(code(tx({ [HBAR]: { [SUBJECT]: "-200000005", [CPA]: PRICE, [STRANGER]: "5" } }))).toBe("extra_legs");
    expect(
      code(tx({ [HBAR]: { [SUBJECT]: `-${PRICE}`, [CPA]: PRICE }, "0.0.429274": { [CPA]: "-5", [STRANGER]: "5" } })),
    ).toBe("extra_legs");
    expect(code(tx({ [HBAR]: { [FEE_PAYER]: `-${PRICE}`, [CPA]: PRICE } }))).toBe("extra_legs");
    expect(code(tx({ [HBAR]: { [SUBJECT]: `-${PRICE}`, [CPA]: PRICE } }, { onlyTransfers: false }))).toBe("not_a_transfer");
    // A zero-amount leg in another asset moves nothing.
    expect(code(tx({ [HBAR]: { [SUBJECT]: `-${PRICE}`, [CPA]: PRICE }, "0.0.429274": { [CPA]: "0" } }))).toBe("ok");
  });
});

describe("verifyPayment (the settlement matcher against mirror-node records)", () => {
  const t = { txId: TX, from: SUBJECT, to: CPA, amount: PRICE, asset: HBAR };

  it("accepts a direct transfer and names the debited account as purchaser", () => {
    const v = verifyPayment(recordsFor(t), expected);
    expect(v).toMatchObject({ ok: true, purchaser: SUBJECT, isApproval: false, consensusTs: "1796400603.000000001" });
  });

  it("matches an executor settlement of three records and reports the approved-spender leg", () => {
    const records = recordsFor({ ...t, shape: "executor" });
    expect(records).toHaveLength(3);
    const v = verifyPayment(records, expected);
    expect(v).toMatchObject({ ok: true, purchaser: SUBJECT, isApproval: true, consensusTs: "1796400603.000000002" });
  });

  it("tells not found, failed, mismatched and ambiguous apart", () => {
    const kind = (records: ReturnType<typeof recordsFor>, e = expected) => {
      const v = verifyPayment(records, e);
      return v.ok ? "ok" : v.kind;
    };
    expect(kind([])).toBe("not_found");
    expect(kind(recordsFor({ ...t, shape: "failed" }))).toBe("failed");
    expect(kind(recordsFor({ ...t, shape: "ambiguous" }))).toBe("ambiguous");
    expect(kind(recordsFor({ ...t, amount: "199999999" }))).toBe("mismatch");
    expect(kind(recordsFor({ ...t, to: STRANGER }))).toBe("mismatch");
    expect(kind(recordsFor({ ...t, asset: "0.0.429274" }))).toBe("mismatch");
    // Paid for by someone other than the facilitator: not a settlement at all.
    expect(kind(recordsFor(t), { ...expected, feePayer: "0.0.9185802" })).toBe("mismatch");
    // Two payments under one transaction id.
    const two = [...recordsFor(t), { ...recordsFor(t)[0]!, consensus_timestamp: "1796400603.000000009" }];
    expect(kind(two)).toBe("ambiguous");
  });
});

describe("visibility rule", () => {
  it("is public only for a direct payment by the subject that asked for public", () => {
    expect(effectiveVisibility("public", SUBJECT, SUBJECT, false)).toBe("public");
    expect(effectiveVisibility("private", SUBJECT, SUBJECT, false)).toBe("private");
    expect(effectiveVisibility("public", SUBJECT, STRANGER, false)).toBe("private");
    expect(effectiveVisibility("public", SUBJECT, SUBJECT, true)).toBe("private");
  });
});

describe("transaction ids and config", () => {
  it("converts the SDK form to the mirror-node form", () => {
    expect(toMirrorTxId("0.0.7162784@1796317376.527191045")).toBe("0.0.7162784-1796317376-527191045");
    expect(toMirrorTxId("0.0.7162784@1796317376.5271")).toBe("0.0.7162784-1796317376-000005271");
    expect(toMirrorTxId("0.0.7162784-1796317376-527191045")).toBe("0.0.7162784-1796317376-527191045");
    expect(toMirrorTxId("nonsense")).toBeNull();
  });

  it("serves a network only when it has a CPA account, with Blocky402 and 2 HBAR by default", () => {
    expect(loadConfig({ HEDERA_NETWORKS: "testnet,mainnet" }).networks).toEqual({});
    const cfg = loadConfig({ HEDERA_NETWORKS: "testnet,mainnet", CPA_TESTNET_ACCOUNT_ID: CPA });
    expect(cfg.networks.mainnet).toBeUndefined();
    expect(cfg.networks.testnet).toEqual({
      network: "testnet",
      payTo: CPA,
      asset: HBAR,
      priceRaw: "200000000",
      lookupPriceRaw: "10000000",
      facilitatorUrl: "https://api.testnet.blocky402.com",
      feePayer: FEE_PAYER,
      // Nobody is an owner, a capital source or a related party unless the environment says so.
      capitalAccounts: [],
      ownerAccounts: [],
      relatedAccounts: [],
    });
    expect(() => loadConfig({ CPA_TESTNET_ACCOUNT_ID: CPA, REPORT_PRICE_TESTNET_RAW: "2.5" })).toThrow(/integer/);
    expect(() => loadConfig({ CPA_TESTNET_ACCOUNT_ID: "treasury" })).toThrow(/0\.0\.1234/);
  });

  it("reads the ledger's account lists and the two timing overrides", () => {
    const cfg = loadConfig({
      CPA_TESTNET_ACCOUNT_ID: CPA,
      CPA_TESTNET_CAPITAL_ACCOUNTS: "0.0.11500040",
      CPA_TESTNET_OWNER_ACCOUNTS: " 0.0.11500041 , 0.0.11500042,0.0.11500041 ",
      CPA_TESTNET_RELATED_ACCOUNTS: "0.0.11500043",
      JOB_DEADLINE_SECONDS: "45",
      LEDGER_RECONCILE_SECONDS: "60",
    });
    expect(cfg.networks.testnet).toMatchObject({
      capitalAccounts: ["0.0.11500040"],
      ownerAccounts: ["0.0.11500041", "0.0.11500042"],
      relatedAccounts: ["0.0.11500043"],
    });
    expect(cfg.jobDeadlineMs).toBe(45_000);
    expect(cfg.ledgerReconcileMs).toBe(60_000);
    expect(loadConfig({ CPA_TESTNET_ACCOUNT_ID: CPA })).toMatchObject({ jobDeadlineMs: 600_000, ledgerReconcileMs: 180_000 });
    expect(() => loadConfig({ CPA_TESTNET_ACCOUNT_ID: CPA, CPA_TESTNET_OWNER_ACCOUNTS: "me" })).toThrow(/0\.0\.1234/);
    expect(() => loadConfig({ CPA_TESTNET_ACCOUNT_ID: CPA, JOB_DEADLINE_SECONDS: "0.5" })).toThrow(/seconds/);
  });
});
