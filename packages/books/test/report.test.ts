import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { HBAR, RULE_VERSION, USDC } from "@fortune402/shared";
import type { AccountProvenance, Facilitator, LedgerEntry, Payment } from "@fortune402/shared";
import { canonicalHash, canonicalJson, sha256Hex } from "../src/canonical";
import { buildEvidence, reportHash, reportId, sealReport, verifyReport } from "../src/evidence";
import { HCS_MAX_BYTES, ledgerMessage, reconcile, reportMessage } from "../src/hcs";
import { checkNote } from "../src/note";
import { HACK_START, buildSnapshot } from "../src/snapshot";
import type { MirrorTransaction } from "../src/mirror";

const NET = "testnet" as const;
const U = USDC.testnet;
const SELLER = "0.0.11000001";
const OWNED = "0.0.11000002"; // created and funded by the seller
const A = "0.0.11000003";
const B = "0.0.11000004";
const C1 = "0.0.11000006"; // C1 and C2 share a creator: one cluster
const C2 = "0.0.11000007";
const FARM = "0.0.11000098";
const OTHER = "0.0.11000005";
const PORTAL = "0.0.2";
const CREATED = "1796000000.000000001";
const WATERMARK = "1796400000.000000000";
const FEE_PAYER = "0.0.7162784";

let n = 0;
function pay(payer: string, payee: string, amountRaw: string, asset = HBAR, over: Partial<Payment> = {}): Payment {
  n += 1;
  return {
    network: NET,
    consensusTs: `${1796320000 + n}.000000001`,
    leg: 0,
    txId: `${FEE_PAYER}-${1796320000 + n}-000000001`,
    feePayer: FEE_PAYER,
    payer,
    payee,
    asset,
    amountRaw,
    isApproval: false,
    ...over,
  };
}
const prov = (accountId: string, creator: string): AccountProvenance => ({
  network: NET,
  accountId,
  createdTs: CREATED,
  creator,
  initialFunder: creator,
  confidence: "confirmed",
});
const FACILITATORS: Facilitator[] = [
  { network: NET, feePayer: FEE_PAYER, name: "Blocky402", indexedSince: HACK_START, scannedThrough: WATERMARK },
];
const PAYMENTS = [
  pay(A, SELLER, "100000"),
  pay(A, SELLER, "50000"),
  pay(B, SELLER, "1500000", U),
  pay(OWNED, SELLER, "700000"),
  pay(C1, SELLER, "250000000"),
  pay(C2, SELLER, "30000"),
  pay(SELLER, OTHER, "40000"),
  pay(A, OTHER, "123456"), // nothing to do with the subject
  pay(A, SELLER, "9", HBAR, { consensusTs: "1796400001.000000000" }), // past the window
];
const PROVENANCE = [
  prov(SELLER, PORTAL),
  prov(OWNED, SELLER),
  prov(A, PORTAL),
  prov(B, "0.0.11000099"),
  prov(C1, FARM),
  prov(C2, FARM),
];
const WINDOW = { start: HACK_START, end: WATERMARK };

const base = {
  reportId: "rpt_test",
  network: NET,
  subject: SELLER,
  purchaser: SELLER,
  window: WINDOW,
  watermark: WATERMARK,
  payments: PAYMENTS,
  provenance: PROVENANCE,
  facilitators: FACILITATORS,
};

describe("canonicalJson and sha256Hex", () => {
  it("sorts keys at every depth and drops undefined members", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: null, y: "x" }], c: true }, e: undefined })).toBe(
      '{"a":{"c":true,"d":[3,{"y":"x","z":null}]},"b":1}',
    );
  });

  it("gives the same bytes whatever order the keys were written in", () => {
    expect(canonicalJson({ a: 1, b: { c: 2, d: 3 } })).toBe(canonicalJson({ b: { d: 3, c: 2 }, a: 1 }));
  });

  it("refuses floats, NaN, bigints and class instances", () => {
    expect(() => canonicalJson({ a: 0.1 })).toThrow(/safe integer/);
    expect(() => canonicalJson([Number.NaN])).toThrow(/safe integer/);
    expect(() => canonicalJson({ a: 2 ** 53 })).toThrow(/safe integer/);
    expect(() => canonicalJson({ a: 1n })).toThrow(/bigint/);
    expect(() => canonicalJson({ a: new Date(0) })).toThrow(/plain objects/);
  });

  it("matches the platform SHA-256 for short, block-boundary and multi-byte input", () => {
    for (const text of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(1000), "HBAR ℏ ✓ 日本"]) {
      expect(sha256Hex(text)).toBe(createHash("sha256").update(text, "utf8").digest("hex"));
    }
  });
});

describe("buildEvidence", () => {
  const evidence = buildEvidence(base);

  it("carries the schema, the rule version from the code and the window", () => {
    expect(evidence).toMatchObject({
      report_id: "rpt_test",
      schema: 1,
      rule_version: RULE_VERSION,
      network: NET,
      subject: SELLER,
      purchaser: SELLER,
      window: WINDOW,
      watermark: WATERMARK,
      rate_version: null,
      note: null,
    });
  });

  it("agrees with the board for the same account and window", () => {
    const snap = buildSnapshot({ payments: PAYMENTS, provenance: PROVENANCE, facilitators: FACILITATORS });
    const w = snap.networks.testnet.windows!.hackathon;
    const row = w.rows.find((r) => r.accountId === SELLER)!;
    expect(evidence.totals.service_receipts).toEqual(row.externalRaw);
    expect(evidence.totals.related_party).toEqual(row.relatedRaw);
    expect(evidence.totals.inputs).toEqual(row.paidOutRaw);
    expect(evidence.counts.independent_payers).toBe(row.payerCount);
    expect(evidence.counts.external_payments).toBe(row.paymentCount);
    expect(evidence.counterparties.map((c) => c.account)).toEqual(w.accounts[SELLER]!.counterparties.map((c) => c.payer));
  });

  it("sets related-party revenue aside and names the rule", () => {
    expect(evidence.totals.related_party[HBAR]).toBe("700000");
    expect(evidence.totals.service_receipts[HBAR]).toBe("250180000");
    expect(evidence.totals.service_receipts[U]).toBe("1500000");
    expect(evidence.totals.inputs[HBAR]).toBe("40000");
    expect(evidence.counterparties.find((c) => c.account === OWNED)?.related).toBe(true);
    expect(evidence.links.filter((l) => l.payer === OWNED && l.kind === "related").map((l) => l.rule)).toContain("R1a");
  });

  it("includes payer clusters and counts each as one payer", () => {
    expect(evidence.clusters).toEqual([{ creator: FARM, payers: [C1, C2], evidence_ts: CREATED }]);
    expect(evidence.counterparties.find((c) => c.account === C1)?.cluster).toBe(FARM);
    expect(evidence.indicators.some((i) => i.rule === "R6" && i.creator === FARM && i.payer_count === 2)).toBe(true);
    expect(evidence.counts.external_accounts).toBe(4);
    expect(evidence.counts.independent_payers).toBe(3);
  });

  it("says the coverage is partial when the account's own records were not read", () => {
    expect(evidence.coverage).toMatchObject({ transactions: 7, partial: true, account_records: false });
    expect(evidence.coverage.facilitators).toEqual([
      { fee_payer: FEE_PAYER, name: "Blocky402", indexed_since: HACK_START, scanned_through: WATERMARK },
    ]);
  });

  it("adds network fees and unclassified movements from the account's records", () => {
    const rec = (over: Partial<MirrorTransaction>): MirrorTransaction => ({
      consensus_timestamp: "1796330000.000000001",
      transaction_id: `${SELLER}-1796329990-000000001`,
      name: "CRYPTOTRANSFER",
      result: "SUCCESS",
      nonce: 0,
      charged_tx_fee: 0,
      transfers: [],
      token_transfers: [],
      ...over,
    });
    const records: MirrorTransaction[] = [
      // the subject sends 5000 out and pays a 100 fee
      rec({ charged_tx_fee: 100, transfers: [{ account: SELLER, amount: -5100 }, { account: OTHER, amount: 5000 }, { account: "0.0.98", amount: 100 }] }),
      // someone tops the subject up
      rec({ consensus_timestamp: "1796330001.000000001", transaction_id: `${OTHER}-1796329991-000000001`, charged_tx_fee: 90, transfers: [{ account: SELLER, amount: 7000 }, { account: OTHER, amount: -7090 }] }),
      // a token arrives
      rec({ consensus_timestamp: "1796330002.000000001", transaction_id: `${OTHER}-1796329992-000000001`, token_transfers: [{ token_id: "0.0.5555555", account: SELLER, amount: 12 }, { token_id: "0.0.5555555", account: OTHER, amount: -12 }] }),
      // a settlement already counted as a service receipt: not unclassified
      rec({ consensus_timestamp: PAYMENTS[0]!.consensusTs, transaction_id: PAYMENTS[0]!.txId, transfers: [{ account: SELLER, amount: 100000 }, { account: A, amount: -100000 }] }),
      // outside the window
      rec({ consensus_timestamp: "1796400005.000000001", charged_tx_fee: 55, transfers: [{ account: SELLER, amount: -55 }] }),
    ];
    const e = buildEvidence({ ...base, accountRecords: records });
    expect(e.totals.network_fees).toEqual({ [HBAR]: "100" });
    expect(e.totals.unclassified_out).toEqual({ [HBAR]: "5000" });
    expect(e.totals.unclassified_in).toEqual({ [HBAR]: "7000", "0.0.5555555": "12" });
    expect(e.coverage).toMatchObject({ transactions: 10, partial: false, account_records: true });
  });

  it("stops at the transaction cap and says so", () => {
    const e = buildEvidence({ ...base, accountRecords: [], transactionCap: 3 });
    expect(e.coverage).toMatchObject({ transactions: 3, partial: true });
    expect(e.counts.total_payments).toBe(3);
  });

  it("reports an account with no payments as zeros, not as missing", () => {
    const e = buildEvidence({ ...base, subject: "0.0.11999999", accountRecords: [] });
    expect(e.totals.service_receipts).toEqual({ [HBAR]: "0", [U]: "0" });
    expect(e.counts).toMatchObject({ total_payments: 0, not_enough_history: true });
    expect(e.counterparties).toEqual([]);
  });

  it("is deterministic and serialises without floats", () => {
    expect(canonicalJson(buildEvidence(base))).toBe(canonicalJson(buildEvidence({ ...base, payments: [...PAYMENTS].reverse() })));
  });
});

describe("report id and hash", () => {
  it("derives a stable id from the order", () => {
    expect(reportId(NET, "ord_1")).toBe(reportId(NET, "ord_1"));
    expect(reportId(NET, "ord_1")).not.toBe(reportId("mainnet", "ord_1"));
    expect(reportId(NET, "ord_1")).toMatch(/^rpt_[0-9a-f]{32}$/);
  });

  it("hashes the canonical body without the hash field, and notices any change", () => {
    const body = buildEvidence(base);
    const report = sealReport(body);
    expect(report.sha256).toBe(createHash("sha256").update(canonicalJson(body)).digest("hex"));
    expect(reportHash(report)).toBe(report.sha256);
    expect(verifyReport(report)).toBe(true);
    expect(verifyReport({ ...report, subject: OTHER })).toBe(false);
    expect(verifyReport({ ...report, note: "changed" })).toBe(false);
    expect(canonicalHash(body)).toBe(report.sha256);
  });
});

describe("HCS messages", () => {
  const sha = "a".repeat(64);
  const input = {
    id: "rpt_0123456789abcdef0123456789abcdef",
    network: NET,
    subject: SELLER,
    window: WINDOW,
    ruleVersion: RULE_VERSION,
    sha256: sha,
    url: "https://example.org/reports/rpt_0123456789abcdef0123456789abcdef",
  };

  const ORIGIN = "https://example.org";
  const OLD = `rpt_${"b".repeat(32)}`;

  it("refuses a malformed id or supersedes", () => {
    for (const id of ["rpt_short", "rpt_0123456789ABCDEF0123456789ABCDEF", `${input.id}"`, "../etc", ""]) {
      expect(() => reportMessage({ ...input, id, url: `${ORIGIN}/reports/${id}` }, ORIGIN)).toThrow(/report id/);
    }
    expect(() => reportMessage({ ...input, supersedes: "rpt_old" }, ORIGIN)).toThrow(/supersedes/);
    expect(() => reportMessage({ ...input, supersedes: input.id }, ORIGIN)).toThrow(/itself/);
  });

  it("refuses a url that is not https on the service's own origin and ending in the id", () => {
    const bad = (url: string) => expect(() => reportMessage({ ...input, url }, ORIGIN)).toThrow(/url/);
    bad(`https://evil.example/reports/${input.id}`);
    bad(`https://example.org.evil.example/reports/${input.id}`);
    bad(`https://example.org@evil.example/reports/${input.id}`);
    bad(`https://user:pw@example.org/reports/${input.id}`);
    bad(`http://example.org/reports/${input.id}`);
    bad(`https://example.org:8443/reports/${input.id}`);
    bad(`https://example.org/reports/${OLD}`);
    bad(`https://example.org/reports/${input.id}?x=1`);
    bad(`https://example.org/reports/${input.id}#frag`);
    bad(`https://example.org/reports/${input.id}/`);
    bad("javascript:alert(1)");
    bad("not a url");
  });

  it("allows http only on a loopback host, and still only on the configured origin", () => {
    const local = "http://127.0.0.1:8787";
    expect(() => reportMessage({ ...input, url: `${local}/reports/${input.id}` }, local)).not.toThrow();
    expect(() => reportMessage({ ...input, url: `http://localhost:8787/reports/${input.id}` }, local)).toThrow(/origin/);
    expect(() => reportMessage({ ...input, url: `http://10.0.0.5/reports/${input.id}` }, "http://10.0.0.5")).toThrow(/https/);
  });

  it("builds the report message with the fields of section 10", () => {
    expect(JSON.parse(reportMessage(input, ORIGIN))).toEqual({
      t: "f402.report",
      v: 1,
      id: input.id,
      net: NET,
      subject: SELLER,
      win: [HACK_START, WATERMARK],
      rules: RULE_VERSION,
      sha256: sha,
      url: input.url,
      supersedes: null,
    });
    expect(JSON.parse(reportMessage({ ...input, supersedes: OLD }, ORIGIN)).supersedes).toBe(OLD);
  });

  it("throws when a message would pass 1024 bytes", () => {
    const long = `https://example.org/${"x".repeat(1000)}/reports/${input.id}`;
    expect(() => reportMessage({ ...input, url: long }, ORIGIN)).toThrow(/1024-byte limit/);
    expect(new TextEncoder().encode(reportMessage(input, ORIGIN)).length).toBeLessThanOrEqual(HCS_MAX_BYTES);
  });

  it("refuses a malformed hash, subject or rule version", () => {
    expect(() => reportMessage({ ...input, sha256: "abc" }, ORIGIN)).toThrow(/sha256/);
    expect(() => reportMessage({ ...input, subject: "seller" }, ORIGIN)).toThrow(/subject/);
    expect(() => reportMessage({ ...input, ruleVersion: '2","x":"y' }, ORIGIN)).toThrow(/rule version/);
  });

  const entry: LedgerEntry = {
    network: NET,
    n: 17,
    kind: "receipt",
    asset: HBAR,
    amountRaw: "200000000",
    usd: null,
    ts: "1796320008.100000001",
    counterparty: A,
    orderId: "ord_1",
  };

  it("builds the ledger message", () => {
    expect(JSON.parse(ledgerMessage(entry))).toEqual({
      t: "f402.ledger",
      v: 1,
      n: 17,
      kind: "receipt",
      asset: HBAR,
      amount: "200000000",
      usd: null,
      ts: "1796320008.100000001",
      counterparty: A,
      order: "ord_1",
    });
  });

  it("refuses an unknown kind, a signed or float amount, and an oversized message", () => {
    expect(() => ledgerMessage({ ...entry, kind: "bonus" as never })).toThrow(/kind/);
    expect(() => ledgerMessage({ ...entry, amountRaw: "-5" })).toThrow(/amount/);
    expect(() => ledgerMessage({ ...entry, amountRaw: "1.5" })).toThrow(/amount/);
    expect(() => ledgerMessage({ ...entry, orderId: "o".repeat(1100) })).toThrow(/1024-byte limit/);
    // 450 two-byte characters: under 1024 characters, over 1024 bytes
    expect(() => ledgerMessage({ ...entry, orderId: "é".repeat(450) })).toThrow(/1024-byte limit/);
  });
});

describe("reconcile", () => {
  const e = (kind: LedgerEntry["kind"], amountRaw: string, asset = HBAR) => ({ kind, asset, amountRaw });

  it("agrees when the on-ledger entries equal the balance change, per asset", () => {
    const entries = [
      e("capital", "5000000000"),
      e("receipt", "200000000"),
      e("receipt", "200000000"),
      e("refund", "200000000"),
      e("fees", "1234567"),
      e("input", "10000000"),
      e("draw", "100000000"),
      e("unsolicited", "1"),
      e("receipt", "250000", U),
      // never touched the account: left out
      e("offledger_input", "999999"),
      e("subsidy", "888888"),
    ];
    const result = reconcile(entries, { [HBAR]: "5088765434", [U]: "250000" });
    expect(result).toEqual([
      { asset: HBAR, booked: "5088765434", observed: "5088765434", difference: "0", ok: true },
      { asset: U, booked: "250000", observed: "250000", difference: "0", ok: true },
    ]);
  });

  it("reports the difference for each asset that does not agree", () => {
    const result = reconcile([e("receipt", "200000000")], { [HBAR]: "199000000", [U]: "5" });
    expect(result).toEqual([
      { asset: HBAR, booked: "200000000", observed: "199000000", difference: "-1000000", ok: false },
      { asset: U, booked: "0", observed: "5", difference: "5", ok: false },
    ]);
  });

  it("refuses amounts that are not integer strings", () => {
    expect(() => reconcile([e("receipt", "1.5")], {})).toThrow();
    expect(() => reconcile([], { [HBAR]: "1e9" })).toThrow();
  });
});

describe("checkNote", () => {
  const evidence = buildEvidence(base);

  it("accepts a note whose every number and account id is in the evidence", () => {
    const note = `Account ${SELLER} received 6 payments from 5 payers. ${OWNED} was created by the subject (R1a), so its 700000 tinybars are set aside. ${C1} and ${C2} trace back to ${FARM} and count as one payer.`;
    expect(checkNote(note, evidence)).toEqual({ ok: true });
  });

  it("accepts HBAR and USDC amounts quoted in whole units", () => {
    expect(checkNote("External receipts were 2.5018 HBAR and 1.5 USDC over x402.", evidence)).toEqual({ ok: true });
    expect(checkNote("External receipts were 250,180,000 tinybars.", evidence)).toEqual({ ok: true });
  });

  it("refuses an account id that is not in the evidence", () => {
    expect(checkNote(`Payments came from 0.0.4242.`, evidence)).toEqual({
      ok: false,
      reason: "unknown_account",
      offending: ["0.0.4242"],
    });
  });

  it("refuses a number the evidence does not contain, including one the note worked out", () => {
    expect(checkNote("About 83% of revenue came from one payer.", evidence)).toMatchObject({
      ok: false,
      reason: "unknown_number",
      offending: ["83"],
    });
    expect(checkNote("External receipts were 9.99 HBAR.", evidence)).toMatchObject({ ok: false, reason: "unknown_number" });
    expect(checkNote("Rule R9 fired.", evidence)).toMatchObject({ ok: false, reason: "unknown_number" });
  });

  it("refuses links, empty notes and long notes", () => {
    expect(checkNote("See https://example.org for more.", evidence)).toMatchObject({ ok: false, reason: "has_link" });
    expect(checkNote("   ", evidence)).toMatchObject({ ok: false, reason: "empty" });
    expect(checkNote("a".repeat(801), evidence)).toMatchObject({ ok: false, reason: "too_long" });
  });
});
