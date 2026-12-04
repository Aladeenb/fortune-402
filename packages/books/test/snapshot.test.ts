import { describe, expect, it } from "vitest";
import { HBAR, USDC } from "@fortune402/shared";
import type { AccountProvenance, Facilitator, Payment } from "@fortune402/shared";
import { HACK_START, buildSnapshot, rankRows, wasScanned } from "../src/snapshot";

const NET = "testnet" as const;
const U = USDC.testnet;
const SELLER = "0.0.11000001";
const OWNED = "0.0.11000002"; // created and funded by the seller
const A = "0.0.11000003";
const B = "0.0.11000004";
const OTHER = "0.0.11000005";
const PORTAL = "0.0.2";
const CREATED = "1796000000.000000001";
const WATERMARK = "1796400000.000000000";

let n = 0;
function pay(payer: string, payee: string, amountRaw: string, asset = HBAR, over: Partial<Payment> = {}): Payment {
  n += 1;
  return {
    network: NET,
    consensusTs: `${1796320000 + n}.000000001`,
    leg: 0,
    txId: `0.0.7162784-${1796320000 + n}-000000001`,
    feePayer: "0.0.7162784",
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

const facilitator = (feePayer: string, scannedThrough: string, network: Facilitator["network"] = NET): Facilitator => ({
  network,
  feePayer,
  name: feePayer,
  indexedSince: HACK_START,
  scannedThrough,
});

const PAYMENTS = [
  pay(A, SELLER, "100000"),
  pay(A, SELLER, "50000"),
  pay(B, SELLER, "1500000", U),
  pay(OWNED, SELLER, "700000"),
  pay(OWNED, SELLER, "2000000", U),
  pay(SELLER, OTHER, "40000"),
  pay(A, SELLER, "999", "0.0.5555555"), // a token that is not valued
  pay(A, SELLER, "7", HBAR, { consensusTs: "1796300000.000000001" }), // before hacking began
  pay(A, SELLER, "9", HBAR, { consensusTs: "1796400001.000000000" }), // past the watermark
];
const PROVENANCE = [prov(SELLER, PORTAL), prov(OWNED, SELLER), prov(A, PORTAL), prov(B, "0.0.11000099")];
const FACILITATORS = [facilitator("0.0.7162784", WATERMARK), facilitator("0.0.9185802", "1796400500.000000000")];

const snapshot = buildSnapshot({ payments: PAYMENTS, provenance: PROVENANCE, facilitators: FACILITATORS });

describe("buildSnapshot", () => {
  it("uses the oldest scan boundary as watermark and window end", () => {
    const t = snapshot.networks.testnet;
    expect(t.watermark).toBe(WATERMARK);
    expect(t.windows?.hackathon).toMatchObject({ start: HACK_START, end: WATERMARK });
    expect(t.windows?.["7d"].start).toBe("1795795200.000000000");
    expect(t.facilitators.map((f) => f.scannedThrough)).toEqual([WATERMARK, "1796400500.000000000"]);
  });

  it("leaves a network with no registered facilitator without windows", () => {
    expect(snapshot.networks.mainnet).toEqual({ facilitators: [], watermark: null, windows: null });
  });

  it("gives a scanned network with no payments empty windows, not missing ones", () => {
    const s = buildSnapshot({ payments: [], provenance: [], facilitators: [facilitator("0.0.10571514", WATERMARK, "mainnet")] });
    expect(s.networks.mainnet.windows?.hackathon.rows).toEqual([]);
    expect(s.networks.mainnet.watermark).toBe(WATERMARK);
  });

  it("lists counterparties that add up exactly to the books row", () => {
    const w = snapshot.networks.testnet.windows!.hackathon;
    const row = w.rows.find((r) => r.accountId === SELLER)!;
    const cps = w.accounts[SELLER]!.counterparties;
    expect(cps.map((c) => [c.payer, c.paymentCount])).toEqual([[OWNED, 2], [A, 2], [B, 1]]);
    for (const asset of [HBAR, U]) {
      const sum = (related: boolean) =>
        cps
          .filter((c) => c.links.some((l) => l.kind === "related") === related)
          .reduce((acc, c) => acc + BigInt(c.amountRaw[asset] ?? "0"), 0n)
          .toString();
      expect(sum(false)).toBe(row.externalRaw[asset]);
      expect(sum(true)).toBe(row.relatedRaw[asset]);
    }
    expect(row.externalRaw).toEqual({ [HBAR]: "150000", [U]: "1500000" });
    expect(row.relatedRaw).toEqual({ [HBAR]: "700000", [U]: "2000000" });
    expect(cps.reduce((acc, c) => acc + c.paymentCount, 0)).toBe(row.totalPaymentCount);
  });

  it("attaches links with the creation timestamp as evidence", () => {
    const account = snapshot.networks.testnet.windows!.hackathon.accounts[SELLER]!;
    const owned = account.counterparties.find((c) => c.payer === OWNED)!;
    expect(owned.creator).toBe(SELLER);
    expect(owned.links.map((l) => [l.rule, l.kind, l.evidenceTs])).toEqual([
      ["R1a", "related", CREATED],
      ["R1c", "related", CREATED],
    ]);
    const a = account.counterparties.find((c) => c.payer === A)!;
    expect(a.links.map((l) => [l.rule, l.kind])).toEqual([["R1b", "inconclusive"]]);
    expect(account.counterparties.find((c) => c.payer === B)!.links).toEqual([]);
    expect(account.links).toHaveLength(3);
  });

  it("records the first and last payment of each payer", () => {
    const a = snapshot.networks.testnet.windows!.hackathon.accounts[SELLER]!.counterparties.find((c) => c.payer === A)!;
    expect(a.firstSeenTs).toBe(PAYMENTS[0]!.consensusTs);
    expect(a.lastSeenTs).toBe(PAYMENTS[1]!.consensusTs);
  });

  it("survives a JSON round trip unchanged", () => {
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });
});

describe("rankRows", () => {
  it("ranks receivers by external revenue and leaves out accounts that only paid", () => {
    const rows = snapshot.networks.testnet.windows!.hackathon.rows;
    expect(rows.map((r) => r.accountId).sort()).toEqual([A, B, OWNED, SELLER, OTHER].sort());
    expect(rankRows(rows).map((r) => r.accountId)).toEqual([SELLER, OTHER]);
  });
});

describe("wasScanned", () => {
  it("is false until a scan has moved the boundary", () => {
    expect(wasScanned(facilitator("0.0.1", HACK_START))).toBe(false);
    expect(wasScanned(facilitator("0.0.1", WATERMARK))).toBe(true);
  });
});
