import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { HBAR, RULE_VERSION, USDC } from "@fortune402/shared";
import type { AccountProvenance, Facilitator, Payment } from "@fortune402/shared";
import { buildBooks } from "../src/books";
import {
  INDICATOR_THRESHOLDS,
  INDICATOR_VERSION,
  flowIndicators,
  flowsFromCounterparties,
  paymentFlows,
} from "../src/indicators";
import type { PaymentFlow } from "../src/indicators";
import { INTERMEDIARIES } from "../src/intermediaries";
import { HACK_START, buildSnapshot, buildWindow, rankRows, windowIndicators } from "../src/snapshot";

// Every account id here is made up.
const NET = "testnet" as const;
const U = USDC.testnet;
const PORTAL = "0.0.2";
const RELAY = "0.0.7314364"; // on the intermediary list
const WINDOW = { start: "1796317200.000000000", end: "1796400000.000000000" };

const SELLER = "0.0.13000001";
const BUYER = "0.0.13000002";
const OTHER = "0.0.13000003";
const VIA = "0.0.13000004";
const OWNED = "0.0.13000005"; // created by the seller
const LOYAL = "0.0.13000006";
const NEWCOMER = "0.0.13000007";
const SHOPPER = "0.0.13000008";
const FAR = "0.0.13000009";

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
  createdTs: "1796000000.000000001",
  creator,
  initialFunder: null,
  confidence: "confirmed",
});

const PORTAL_MADE = [SELLER, BUYER, OTHER, VIA, LOYAL, NEWCOMER, SHOPPER, FAR].map((id) => prov(id, PORTAL));

/** Indicators for `SELLER` from raw payments, through the same path the snapshot uses. */
function indicators(payments: Payment[], provenance: AccountProvenance[] = PORTAL_MADE, seller = SELLER) {
  return flowIndicators(paymentFlows(payments, provenance, WINDOW, NET), NET)[seller];
}

describe("R4 two-way flow, direct", () => {
  it("is observed when there are two payments each way, with counts and amounts in both directions", () => {
    const found = indicators([
      pay(BUYER, SELLER, "300"),
      pay(BUYER, SELLER, "200"),
      pay(OTHER, SELLER, "500"),
      pay(SELLER, BUYER, "10"),
      pay(SELLER, BUYER, "15"),
    ]);
    expect(found?.twoWay).toEqual({
      payers: [
        {
          payer: BUYER,
          received: { paymentCount: 2, amountRaw: { [HBAR]: "500" } },
          returned: { paymentCount: 2, amountRaw: { [HBAR]: "25" } },
          paths: [],
          observed: "direct",
        },
      ],
      observedPayerCount: 1,
      directPayerCount: 1,
      observedPaymentCount: 2,
      observedRaw: { [HBAR]: "500" },
      // 500 of 1,000 external
      shareBps: { [HBAR]: 5000 },
    });
  });

  it("shows one small payment back as not enough history", () => {
    const found = indicators([
      pay(BUYER, SELLER, "5000"),
      pay(BUYER, SELLER, "5000"),
      pay(BUYER, SELLER, "5000"),
      pay(SELLER, BUYER, "100"),
    ]);
    expect(found?.twoWay?.payers).toHaveLength(1);
    expect(found?.twoWay?.payers[0]).toMatchObject({ payer: BUYER, observed: null, returned: { paymentCount: 1 } });
    expect(found?.twoWay).toMatchObject({ observedPayerCount: 0, observedPaymentCount: 0, observedRaw: {}, shareBps: { [HBAR]: 0 } });
  });

  it("is observed on one payment each way when at least half came back", () => {
    const half = indicators([pay(BUYER, SELLER, "1000"), pay(SELLER, BUYER, "500")]);
    expect(half?.twoWay?.payers[0]?.observed).toBe("direct");
    const less = indicators([pay(BUYER, SELLER, "1000"), pay(SELLER, BUYER, "499")]);
    expect(less?.twoWay?.payers[0]?.observed).toBeNull();
  });

  it("compares amounts within one asset only", () => {
    // Paid in HBAR, one payment back in USDC: nothing to compare, and one payment is not two.
    const found = indicators([pay(BUYER, SELLER, "1000"), pay(SELLER, BUYER, "900000", U)]);
    expect(found?.twoWay?.payers[0]).toMatchObject({
      observed: null,
      received: { amountRaw: { [HBAR]: "1000" } },
      returned: { amountRaw: { [U]: "900000" } },
    });
  });

  it("is seen from both sides of an honest two-way trade, with no verdict attached", () => {
    const payments = [
      pay(BUYER, SELLER, "700"),
      pay(BUYER, SELLER, "700"),
      pay(SELLER, BUYER, "400"),
      pay(SELLER, BUYER, "400"),
    ];
    const all = flowIndicators(paymentFlows(payments, PORTAL_MADE, WINDOW, NET), NET);
    expect(all[SELLER]?.twoWay?.payers[0]).toMatchObject({ payer: BUYER, observed: "direct" });
    expect(all[BUYER]?.twoWay?.payers[0]).toMatchObject({ payer: SELLER, observed: "direct" });
    // The result holds what was observed and nothing else.
    expect(Object.keys(all[SELLER]!.twoWay!.payers[0]!).sort()).toEqual(["observed", "paths", "payer", "received", "returned"]);
  });

  it("ignores a payment back made outside the window", () => {
    const found = indicators([
      pay(BUYER, SELLER, "1000"),
      pay(SELLER, BUYER, "1000", HBAR, { consensusTs: "1796300000.000000001" }),
    ]);
    expect(found?.twoWay).toBeUndefined();
  });

  it("does not describe a related-party payer: that revenue is already set aside", () => {
    const provenance = [...PORTAL_MADE, prov(OWNED, SELLER)];
    const found = indicators(
      [pay(OWNED, SELLER, "1000"), pay(OWNED, SELLER, "1000"), pay(SELLER, OWNED, "900"), pay(SELLER, OWNED, "900")],
      provenance,
    );
    expect(found).toBeUndefined();
  });

  it("keeps amounts as exact integer strings past 2^53", () => {
    const big = "90071992547409930000";
    const found = indicators([pay(BUYER, SELLER, big), pay(BUYER, SELLER, "7"), pay(SELLER, BUYER, big)]);
    expect(found?.twoWay?.payers[0]).toMatchObject({
      received: { amountRaw: { [HBAR]: "90071992547409930007" } },
      returned: { amountRaw: { [HBAR]: big } },
      observed: "direct",
    });
    expect(found?.twoWay?.observedRaw).toEqual({ [HBAR]: "90071992547409930007" });
    expect(found?.twoWay?.shareBps).toEqual({ [HBAR]: 10000 });
  });
});

describe("R4 two-way flow, circular", () => {
  it("is observed when the money comes back through one other account", () => {
    const found = indicators([
      pay(BUYER, SELLER, "1000"),
      pay(SELLER, VIA, "800"),
      pay(VIA, BUYER, "600"),
    ]);
    expect(found?.twoWay?.payers).toEqual([
      {
        payer: BUYER,
        received: { paymentCount: 1, amountRaw: { [HBAR]: "1000" } },
        returned: null,
        // The most that can have come back is the smaller leg: 600 of 1,000.
        paths: [
          {
            via: VIA,
            out: { paymentCount: 1, amountRaw: { [HBAR]: "800" } },
            back: { paymentCount: 1, amountRaw: { [HBAR]: "600" } },
            enough: true,
          },
        ],
        observed: "circular",
      },
    ]);
    expect(found?.twoWay).toMatchObject({ observedPayerCount: 1, directPayerCount: 0 });
  });

  it("is not enough history when the smaller leg is under half and a leg has one payment", () => {
    const found = indicators([
      pay(BUYER, SELLER, "1000"),
      pay(BUYER, SELLER, "1000"),
      pay(SELLER, VIA, "900"),
      pay(SELLER, VIA, "900"),
      pay(VIA, BUYER, "50"),
    ]);
    expect(found?.twoWay?.payers[0]).toMatchObject({ observed: null, paths: [{ via: VIA, enough: false }] });
    expect(found?.twoWay?.observedPayerCount).toBe(0);
  });

  it("never goes through an intermediary-list account or a network account", () => {
    const found = indicators([
      pay(BUYER, SELLER, "1000"),
      pay(SELLER, RELAY, "1000"),
      pay(RELAY, BUYER, "1000"),
      pay(SELLER, "0.0.800", "1000"),
      pay("0.0.800", BUYER, "1000"),
    ]);
    expect(found?.twoWay).toBeUndefined();
  });

  it("does not follow two accounts in between", () => {
    expect(INDICATOR_THRESHOLDS.twoWay.maxIntermediateAccounts).toBe(1);
    const found = indicators([
      pay(BUYER, SELLER, "1000"),
      pay(SELLER, VIA, "1000"),
      pay(VIA, FAR, "1000"),
      pay(FAR, BUYER, "1000"),
    ]);
    expect(found?.twoWay).toBeUndefined();
  });

  it("prefers the direct form when both exist", () => {
    const found = indicators([
      pay(BUYER, SELLER, "1000"),
      pay(SELLER, BUYER, "600"),
      pay(SELLER, VIA, "900"),
      pay(VIA, BUYER, "900"),
    ]);
    expect(found?.twoWay?.payers[0]).toMatchObject({ observed: "direct", paths: [{ via: VIA, enough: true }] });
    expect(found?.twoWay).toMatchObject({ observedPayerCount: 1, directPayerCount: 1 });
  });
});

describe("R2 single-seller payer", () => {
  const payments = [
    pay(LOYAL, SELLER, "100"),
    pay(LOYAL, SELLER, "100"),
    pay(LOYAL, SELLER, "100"),
    pay(NEWCOMER, SELLER, "100"),
    pay(NEWCOMER, SELLER, "100"),
    pay(SHOPPER, SELLER, "100"),
    pay(SHOPPER, SELLER, "100"),
    pay(SHOPPER, SELLER, "100"),
    pay(SHOPPER, OTHER, "5"),
  ];

  it("lists a payer whose every payment went to this seller, with the sample size", () => {
    expect(indicators(payments)?.singleSeller).toEqual({
      payers: [{ payer: LOYAL, paid: { paymentCount: 3, amountRaw: { [HBAR]: "300" } } }],
      paymentCount: 3,
      externalPayerCount: 3,
      notEnoughHistoryCount: 1, // NEWCOMER: two payments is too few to say
      raw: { [HBAR]: "300" },
      shareBps: { [HBAR]: 3750 }, // 300 of 800
    });
  });

  it("leaves out a payer that also paid someone else", () => {
    expect(indicators(payments)?.singleSeller?.payers.map((p) => p.payer)).not.toContain(SHOPPER);
    expect(indicators(payments, PORTAL_MADE, OTHER)?.singleSeller).toBeUndefined();
  });

  it("does not describe a related-party payer", () => {
    const found = indicators(
      [pay(OWNED, SELLER, "1"), pay(OWNED, SELLER, "1"), pay(OWNED, SELLER, "1")],
      [...PORTAL_MADE, prov(OWNED, SELLER)],
    );
    expect(found).toBeUndefined();
  });
});

describe("indicators are display only", () => {
  // A window with everything at once: two-way flow, a circular path, single-seller payers,
  // a related-party payer and a second asset.
  const PAYMENTS = [
    pay(BUYER, SELLER, "300000"),
    pay(BUYER, SELLER, "200000"),
    pay(SELLER, BUYER, "250000"),
    pay(SELLER, BUYER, "150000"),
    pay(OTHER, SELLER, "900000"),
    pay(SELLER, VIA, "800000"),
    pay(VIA, OTHER, "700000"),
    pay(LOYAL, SELLER, "1000"),
    pay(LOYAL, SELLER, "1000"),
    pay(LOYAL, SELLER, "1000"),
    pay(OWNED, SELLER, "5000000"),
    pay(SHOPPER, SELLER, "2500000", U),
    pay(SHOPPER, BUYER, "10"),
    pay(NEWCOMER, OTHER, "1200000"),
    pay(NEWCOMER, OTHER, "1"),
    pay(FAR, VIA, "42"),
  ];
  const PROVENANCE = [...PORTAL_MADE, prov(OWNED, SELLER)];
  const facilitator: Facilitator = {
    network: NET,
    feePayer: "0.0.7162784",
    name: "fixture",
    indexedSince: HACK_START,
    scannedThrough: WINDOW.end,
  };

  const books = buildBooks(PAYMENTS, PROVENANCE, WINDOW, NET);
  const built = buildWindow(NET, PAYMENTS, PROVENANCE, WINDOW.start, WINDOW.end, INTERMEDIARIES);
  const snapshot = buildSnapshot(
    { payments: PAYMENTS, provenance: PROVENANCE, facilitators: [facilitator] },
    { generatedAt: new Date(0) },
  );

  it("fires on the fixture, so the checks below are not vacuous", () => {
    const seller = snapshot.networks.testnet.windows!.hackathon.accounts[SELLER]!.indicators!;
    expect(seller.twoWay?.payers.map((p) => [p.payer, p.observed])).toEqual([
      [BUYER, "direct"],
      [OTHER, "circular"],
    ]);
    expect(seller.singleSeller?.payers.map((p) => p.payer)).toEqual([LOYAL]);
  });

  it("leaves buildBooks byte for byte as it was before indicators existed", () => {
    // The digest was taken while books.ts and everything it imports were identical to the
    // commit before indicators (3e1a153). A change to any figure, bucket or count breaks it.
    const bytes = JSON.stringify(books);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      "1618e7c0a2bf9f4ae3323e003aff0f8301a5b73a06e96e8c7f72c4757d53dcdc",
    );
    expect(books.find((r) => r.accountId === SELLER)).toMatchObject({
      externalRaw: { [HBAR]: "1403000", [U]: "2500000" },
      relatedRaw: { [HBAR]: "5000000", [U]: "0" },
      paidOutRaw: { [HBAR]: "1200000", [U]: "0" },
      payerCount: 4,
      paymentCount: 7,
      indicators: [],
      ruleVersion: RULE_VERSION,
    });
  });

  it("gives the snapshot the same rows, byte for byte, as buildBooks alone", () => {
    expect(JSON.stringify(built.rows)).toBe(JSON.stringify(books));
    expect(JSON.stringify(snapshot.networks.testnet.windows!.hackathon.rows)).toBe(JSON.stringify(books));
  });

  it("ranks the same with the indicators removed", () => {
    const win = snapshot.networks.testnet.windows!.hackathon;
    const order = rankRows(win.rows).map((r) => r.accountId);
    expect(order).toEqual([OTHER, SELLER, VIA, BUYER]);

    const stripped = structuredClone(win);
    for (const account of Object.values(stripped.accounts)) delete account.indicators;
    expect(rankRows(stripped.rows).map((r) => r.accountId)).toEqual(order);
    // Removing them changes nothing but themselves.
    const restored = structuredClone(stripped);
    for (const [id, found] of Object.entries(windowIndicators(restored.accounts, NET))) {
      restored.accounts[id]!.indicators = found;
    }
    expect(JSON.stringify(restored)).toBe(JSON.stringify(win));
  });

  it("does not bump the rule version, and names its own", () => {
    expect(snapshot.ruleVersion).toBe("2");
    expect(snapshot.indicatorVersion).toBe(INDICATOR_VERSION);
  });

  it("computes the same thing from payments and from a snapshot's counterparties", () => {
    const fromPayments = paymentFlows(PAYMENTS, PROVENANCE, WINDOW, NET);
    const key = (f: PaymentFlow) => `${f.payee}|${f.payer}`;
    const fromSnapshot = flowsFromCounterparties(built.accounts).sort((a, b) => (key(a) < key(b) ? -1 : 1));
    expect(fromSnapshot).toEqual(fromPayments);
    expect(windowIndicators(built.accounts, NET)).toEqual(flowIndicators(fromPayments, NET));
  });

  it("adds up to the row: the seller's flows are its external revenue", () => {
    const seller = flowIndicators(paymentFlows(PAYMENTS, PROVENANCE, WINDOW, NET), NET)[SELLER]!;
    // BUYER 500,000 + OTHER 900,000 of 1,403,000 HBAR external; none of the USDC.
    expect(seller.twoWay?.observedRaw).toEqual({ [HBAR]: "1400000" });
    expect(seller.twoWay?.shareBps).toEqual({ [HBAR]: 9978, [U]: 0 });
  });
});
