import { describe, expect, it } from "vitest";
import { HBAR, USDC } from "@fortune402/shared";
import type { AccountProvenance, Payment } from "@fortune402/shared";
import { buildBooks, findLinks } from "../src/books";

const NET = "testnet" as const;
const U = USDC.testnet;
const SELLER = "0.0.11000001";
const OWNED = "0.0.11000002"; // created and funded by the seller
const A = "0.0.11000003";
const B = "0.0.11000004";
const C = "0.0.11000005";
const ATTACKER = "0.0.11000666";
const PORTAL = "0.0.2";
const WINDOW = { start: "1796317200.000000000", end: "1796400000.000000000" };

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

function prov(accountId: string, creator: string, initialFunder: string | null = creator): AccountProvenance {
  return { network: NET, accountId, createdTs: "1796000000.000000001", creator, initialFunder, confidence: "confirmed" };
}

const PROVENANCE = [prov(SELLER, PORTAL), prov(OWNED, SELLER), prov(A, PORTAL), prov(B, PORTAL), prov(C, "0.0.11000099")];

const row = (rows: ReturnType<typeof buildBooks>, id: string) => {
  const r = rows.find((x) => x.accountId === id);
  if (!r) throw new Error(`no row for ${id}`);
  return r;
};

describe("buildBooks", () => {
  it("splits receipts into external and related, per asset, as integer strings", () => {
    const payments = [
      pay(A, SELLER, "100000"),
      pay(B, SELLER, "250000"),
      pay(C, SELLER, "1500000", U),
      pay(OWNED, SELLER, "700000"),
      pay(OWNED, SELLER, "2000000", U),
      pay(SELLER, C, "40000"),
    ];
    const rows = buildBooks(payments, PROVENANCE, WINDOW, NET);
    const s = row(rows, SELLER);
    expect(s).toMatchObject({
      network: NET,
      accountId: SELLER,
      windowStart: WINDOW.start,
      windowEnd: WINDOW.end,
      externalRaw: { [HBAR]: "350000", [U]: "1500000" },
      relatedRaw: { [HBAR]: "700000", [U]: "2000000" },
      paidOutRaw: { [HBAR]: "40000", [U]: "0" },
      externalUsd: null,
      relatedUsd: null,
      paidOutUsd: null,
      payerCount: 3,
      paymentCount: 3,
      totalPayerCount: 4,
      totalPaymentCount: 5,
      indicators: [],
      watermark: WINDOW.end,
      ruleVersion: "1",
      notEnoughHistory: true,
    });
    expect(row(rows, OWNED)).toMatchObject({
      paidOutRaw: { [HBAR]: "700000", [U]: "2000000" },
      externalRaw: { [HBAR]: "0", [U]: "0" },
      paymentCount: 0,
      payerCount: 0,
      notEnoughHistory: true,
    });
    expect(row(rows, C).externalRaw[HBAR]).toBe("40000");
  });

  it("adds amounts beyond 2^53 exactly", () => {
    const big = "9007199254740993"; // 2^53 + 1
    const rows = buildBooks([pay(A, SELLER, big), pay(B, SELLER, big)], PROVENANCE, WINDOW, NET);
    expect(row(rows, SELLER).externalRaw[HBAR]).toBe("18014398509481986");
  });

  it("does not value a token named USDC with a different id", () => {
    const fakeUsdc = "0.0.5550001";
    const mainnetUsdc = USDC.mainnet;
    const rows = buildBooks(
      [pay(A, SELLER, "1000000", fakeUsdc), pay(B, SELLER, "1000000", mainnetUsdc), pay(C, SELLER, "5", U)],
      PROVENANCE,
      WINDOW,
      NET,
    );
    const s = row(rows, SELLER);
    expect(s.externalRaw).toEqual({ [HBAR]: "0", [U]: "5" });
    expect(Object.keys(s.externalRaw)).not.toContain(fakeUsdc);
    expect(s.paymentCount).toBe(1);
    expect(s.payerCount).toBe(1);
    // Accounts seen only through unvalued tokens get no row at all.
    expect(rows.find((r) => r.accountId === A)).toBeUndefined();
  });

  it("dust sent after creation never creates a link or moves revenue", () => {
    // The attacker sends a few tinybars to a seller and to its customers, through the
    // facilitator, hoping they will look related. Provenance is unchanged, so nothing moves.
    const honest = [pay(A, SELLER, "100000"), pay(B, SELLER, "100000")];
    const dust = [pay(ATTACKER, A, "3"), pay(ATTACKER, B, "3"), pay(ATTACKER, SELLER, "3"), pay(SELLER, A, "1")];
    const provenance = [...PROVENANCE, prov(ATTACKER, "0.0.11000098")];
    const before = row(buildBooks(honest, provenance, WINDOW, NET), SELLER);
    const after = row(buildBooks([...honest, ...dust], provenance, WINDOW, NET), SELLER);
    expect(after.relatedRaw).toEqual({ [HBAR]: "0", [U]: "0" });
    expect(after.relatedRaw).toEqual(before.relatedRaw);
    expect(after.externalRaw[HBAR]).toBe("200003");
    expect(findLinks([...honest, ...dust], provenance, NET).filter((l) => l.kind === "related")).toEqual([]);
  });

  it("two portal-created accounts stay external; the link is recorded as inconclusive", () => {
    const payments = [pay(A, SELLER, "100000")];
    const s = row(buildBooks(payments, PROVENANCE, WINDOW, NET), SELLER);
    expect(s.externalRaw[HBAR]).toBe("100000");
    expect(s.relatedRaw[HBAR]).toBe("0");
    expect(findLinks(payments, PROVENANCE, NET)).toEqual([
      expect.objectContaining({ seller: SELLER, payer: A, rule: "R1b", kind: "inconclusive" }),
    ]);
  });

  it("findLinks reports each seller and payer pair once, with evidence", () => {
    const links = findLinks([pay(OWNED, SELLER, "1"), pay(OWNED, SELLER, "2")], PROVENANCE, NET);
    expect(links.map((l) => l.rule).sort()).toEqual(["R1a", "R1c"]);
    expect(links.every((l) => l.evidenceTs && l.ruleVersion === "1")).toBe(true);
  });

  it("labels fewer than three payers or five payments as not enough history", () => {
    const twoPayers = [1, 2, 3, 4, 5, 6].map((i) => pay(i % 2 ? A : B, SELLER, "1"));
    expect(row(buildBooks(twoPayers, PROVENANCE, WINDOW, NET), SELLER).notEnoughHistory).toBe(true);
    const fourPayments = [pay(A, SELLER, "1"), pay(B, SELLER, "1"), pay(C, SELLER, "1"), pay(C, SELLER, "1")];
    expect(row(buildBooks(fourPayments, PROVENANCE, WINDOW, NET), SELLER).notEnoughHistory).toBe(true);
    const enough = [...fourPayments, pay(A, SELLER, "1")];
    expect(row(buildBooks(enough, PROVENANCE, WINDOW, NET), SELLER).notEnoughHistory).toBe(false);
  });

  it("related-party payers and payments do not count towards enough history", () => {
    // Five payments from two payers the seller created, plus one external payer.
    const OWNED2 = "0.0.11000006";
    const provenance = [...PROVENANCE, prov(OWNED2, SELLER)];
    const payments = [
      pay(OWNED, SELLER, "1"),
      pay(OWNED, SELLER, "1"),
      pay(OWNED, SELLER, "1"),
      pay(OWNED2, SELLER, "1"),
      pay(OWNED2, SELLER, "1"),
      pay(A, SELLER, "1"),
    ];
    expect(row(buildBooks(payments, provenance, WINDOW, NET), SELLER)).toMatchObject({
      notEnoughHistory: true,
      payerCount: 1,
      paymentCount: 1,
      totalPayerCount: 3,
      totalPaymentCount: 6,
    });
    // Portal-created payers are inconclusive, not related, so they do count.
    const honest = [pay(A, SELLER, "1"), pay(A, SELLER, "1"), pay(B, SELLER, "1"), pay(B, SELLER, "1"), pay(C, SELLER, "1")];
    expect(row(buildBooks([...payments, ...honest], provenance, WINDOW, NET), SELLER).notEnoughHistory).toBe(false);
  });

  it("keeps to the window: after start, up to and including end", () => {
    const payments = [
      pay(A, SELLER, "1", HBAR, { consensusTs: WINDOW.start }),
      pay(A, SELLER, "10", HBAR, { consensusTs: "1796317200.000000001" }),
      pay(A, SELLER, "100", HBAR, { consensusTs: WINDOW.end }),
      pay(A, SELLER, "1000", HBAR, { consensusTs: "1796400000.000000001" }),
    ];
    expect(row(buildBooks(payments, PROVENANCE, WINDOW, NET), SELLER).externalRaw[HBAR]).toBe("110");
  });

  it("counts a payment delivered twice once, and ignores the other network", () => {
    const p = pay(A, SELLER, "100");
    const other = { ...pay(B, SELLER, "999"), network: "mainnet" as const };
    const s = row(buildBooks([p, { ...p }, other], PROVENANCE, WINDOW, NET), SELLER);
    expect(s.externalRaw[HBAR]).toBe("100");
    expect(s.paymentCount).toBe(1);
  });

  it("carries the watermark it was given and rejects a non-integer amount", () => {
    const rows = buildBooks([pay(A, SELLER, "1")], PROVENANCE, { ...WINDOW, watermark: "1796399999.000000000" }, NET);
    expect(rows[0]!.watermark).toBe("1796399999.000000000");
    expect(() => buildBooks([pay(A, SELLER, "1.5")], PROVENANCE, WINDOW, NET)).toThrow();
  });

  it("returns nothing for no payments", () => {
    expect(buildBooks([], PROVENANCE, WINDOW, NET)).toEqual([]);
  });
});
