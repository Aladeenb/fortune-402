// Worst-case data for the board and the account page. Dev-only: see dataFor() in data.ts.
// Every value is something real data could plausibly hold, or the largest the ledger allows.
// Kept as the regression set for layout: long names, unbreakable strings, huge and zero
// amounts, counts of 0 and 1, every rule at once, missing fields, hundreds of rows.

import { HBAR, type Indicator, type Network } from "@fortune402/shared";
import type { AccountView, DataSource } from "./data";
import { makeSource, type OperatorSeed, type Seed } from "./fixtures";

const LONG_TEXT =
  "Payments arrive in bursts of three, about every 592 seconds, with two longer pauses around 03:00 and 15:00 UTC that line up with the payer's own top-ups from the seller.";

const ALL_INDICATORS: Indicator[] = [
  { rule: "R2", payer: "0.0.9999999901", sampleSize: 1, text: "One payer has no other counterparty in our data and first paid within an hour of being created." },
  { rule: "R3", payer: "0.0.9999999901", sampleSize: 1284, text: LONG_TEXT },
  { rule: "R4", payer: "0.0.9999999902", sampleSize: 12, text: "The seller sent this payer more than half of what the payer paid it. Honest two-way trade looks the same." },
  { rule: "R5", payer: "0.0.9999999901", sampleSize: 1284, text: "One payer supplies 100% of payments." },
];

function worst(network: Network): Seed[] {
  const unit = network === "mainnet" ? "usdc" : "hbar";
  // 12,345,678.90 on mainnet; the whole HBAR supply (50 billion) on testnet.
  const huge = network === "mainnet" ? 1_234_567_890 : 5_000_000_000_000;
  return [
    {
      accountId: "0.0.9999999999",
      name: "Aleksandra Wiśniewska-Kowalczyk Autonomous Settlement and Reconciliation Agent (production, v12)",
      reviewed: true, unit, external: huge, externalPayments: 128_400, payers: 1284, paidOut: huge - 1, fees: 99_999,
      linked: [
        { payer: "0.0.9999999901", memo: "bartholomew.fitzgerald+billing-notifications@northwind-industries-holdings.example.com", amount: huge, payments: 1284, rules: ["R1a", "R1c"] },
        { payer: "0.0.9999999902", memo: null, amount: 1, payments: 1, rules: ["R0"] },
        { payer: "0.0.9999999903", memo: "Line one\nLine two", amount: 250, payments: 12, rules: ["R1b"] },
      ],
      inconclusive: true,
      indicators: ALL_INDICATORS,
    },
    {
      accountId: "0.0.9999999998", name: "Benachrichtigungseinstellungen-Übersetzungsdienstleistungsgesellschaft", reviewed: false, unit,
      external: 100_000_000, externalPayments: 1, payers: 1, paidOut: 0, fees: 0, linked: [], indicators: [],
    },
    {
      accountId: "0.0.9999999997", name: "J", reviewed: false, unit,
      external: 1, externalPayments: 1, payers: 1, paidOut: 1, fees: 1, linked: [], indicators: [],
    },
    {
      accountId: "0.0.9999999996", name: "<script>alert(1)</script> &amp; **bold**", reviewed: true, unit,
      external: 128_400, externalPayments: 9, payers: 3, paidOut: 0, fees: 2, linked: [], indicators: [],
    },
    {
      accountId: "0.0.9999999995", name: "🦊 Fox Oracle 👩🏽‍💻", reviewed: false, unit,
      external: 99, externalPayments: 100, payers: 99, paidOut: 100, fees: 3, linked: [], inconclusive: true, indicators: [],
    },
    {
      accountId: "0.0.9999999994", name: "نور الهدى للترجمة", reviewed: false, unit,
      external: 4200, externalPayments: 6, payers: 4, paidOut: 10, fees: 1, linked: [], indicators: [ALL_INDICATORS[0]!],
    },
    {
      accountId: "0.0.9999999993", name: "  Đặng Thị   Ngọc Hân ", reviewed: false, unit,
      external: 0, externalPayments: 0, payers: 0, paidOut: 0, fees: 0, linked: [], indicators: [],
    },
    {
      accountId: "12345.1234567890.123456789012", name: null, reviewed: false, unit,
      external: 0, externalPayments: 0, payers: 0, paidOut: huge, fees: 0,
      linked: [{ payer: "12345.1234567890.123456789013", memo: null, amount: 100_000, payments: 1, rules: ["R0", "R1b"] }],
      indicators: [],
    },
    {
      accountId: "0.0.9999999992", name: "", reviewed: false, unit: "usdc",
      external: 333, externalPayments: 3, payers: 3, paidOut: 33, fees: 0, linked: [], indicators: [],
    },
  ];
}

const OPERATOR: Record<Network, OperatorSeed> = {
  mainnet: { accountId: "12345.1234567890.123456789000", revenue: 1_234_567_890, customers: 1, costs: 0, topic: "12345.1234567890.123456789001", unit: "usdc" },
  testnet: { accountId: "0.0.9999999900", revenue: 5_000_000_000_000, customers: 1284, costs: 1, topic: "0.0.9999999899", unit: "hbar" },
};

/** Shapes the seeds cannot express: several assets on one row, an unknown token, missing fields. */
function patch(view: AccountView): AccountView {
  const { books } = view;
  if (books.accountId === "0.0.9999999999") {
    const reports = [0, 1, 2].map((i) => ({
      ...(view.reports[0] ?? { id: "rpt", publishedTs: books.watermark, hcsTopic: "0.0.9999999898", hcsSequence: 1, sha256: "0".repeat(64), visibility: "public" as const }),
      id: `rpt_stress_${i}`,
      hcsSequence: 1_284_000 + i,
      visibility: i === 1 ? ("private" as const) : ("public" as const),
    }));
    if (books.network === "testnet") {
      return {
        ...view,
        reports,
        books: {
          ...books,
          externalRaw: { ...books.externalRaw, "0.0.429274": "1284000001", "0.0.7777777": "123456789012345678901234567890" },
          relatedRaw: { ...books.relatedRaw, "0.0.429274": "1" },
        },
      };
    }
    return { ...view, reports };
  }
  if (books.accountId === "0.0.9999999996") {
    // A mainnet row whose USD figure is missing (no exchange rate yet): falls back to units.
    return {
      ...view,
      books: { ...books, externalUsd: null, relatedUsd: null, paidOutUsd: null, externalRaw: books.network === "mainnet" ? { ...books.externalRaw, [HBAR]: "1" } : books.externalRaw },
      counterparties: view.counterparties.map((c, i) => (i === 0 ? { ...c, creator: null, memo: "" } : c)),
    };
  }
  return view;
}

function many(network: Network, count: number): Seed[] {
  const unit = network === "mainnet" ? "usdc" : "hbar";
  return Array.from({ length: count }, (_, i): Seed => ({
    accountId: `0.0.${7_000_000 + i}`,
    name: i % 4 === 0 ? null : `Agent ${i + 1}`,
    reviewed: i % 5 === 0,
    unit,
    external: (count - i) * 137,
    externalPayments: 5 + (i % 40),
    // One account with a very long counterparties table.
    payers: i === 0 ? 500 : 1 + (i % 9),
    paidOut: (i * 53) % 900,
    fees: i % 7,
    linked: i % 6 === 0 ? [{ payer: `0.0.${8_000_000 + i}`, memo: null, amount: 40 + i, payments: 4, rules: ["R1a"] }] : [],
    indicators: [],
  }));
}

const both = (f: (n: Network) => Seed[]) => ({ mainnet: f("mainnet"), testnet: f("testnet") });

export type Scenario = "demo" | "worst" | "empty" | "one" | "many";

export const STRESS_SOURCES: Record<Exclude<Scenario, "demo">, DataSource> = {
  worst: makeSource({ seeds: both(worst), operator: OPERATOR, patch }),
  empty: makeSource({ seeds: both(() => []) }),
  one: makeSource({ seeds: both((n) => worst(n).slice(2, 3)), operator: OPERATOR }),
  many: makeSource({ seeds: both((n) => many(n, 300)) }),
};
