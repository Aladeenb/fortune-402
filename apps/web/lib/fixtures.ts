// SAMPLE DATA. Every account id here is made up (0.0.555xxxx on mainnet, 0.0.556xxxx on testnet).
// The shapes are the real ones from @fortune402/shared, so the database reader can replace this
// file without touching a page.

import {
  FACILITATORS,
  HBAR,
  RULE_VERSION,
  USDC,
  type AccountId,
  type AssetId,
  type BooksRow,
  type ConsensusTs,
  type Facilitator,
  type HardRule,
  type Indicator,
  type Link,
  type Network,
} from "@fortune402/shared";
import type {
  AccountView,
  Board,
  BoardRow,
  Counterparty,
  DataSource,
  Money,
  OperatorDisclosure,
  ReviewReport,
  WindowKey,
} from "./data";

const sec = (y: number, m: number, d: number, h: number, min = 0) => Date.UTC(y, m - 1, d, h, min) / 1000;
const ts = (seconds: number): ConsensusTs => `${seconds}.000000000`;

const HACK_START = sec(2026, 12, 3, 17);
const WATERMARK = sec(2026, 12, 4, 12, 12);
const INDEXED_SINCE = sec(2026, 11, 20, 0);

const WINDOW_START: Record<WindowKey, number> = {
  hackathon: HACK_START,
  "7d": WATERMARK - 7 * 24 * 3600,
  all: INDEXED_SINCE,
};
/** Longer windows hold more of the same traffic. Whole-number factors keep amounts exact. */
const WINDOW_FACTOR: Record<WindowKey, number> = { hackathon: 1, "7d": 2, all: 3 };

export type Unit = "usdc" | "hbar";

/** Amounts in seeds are hundredths of the unit (cents, or 0.01 HBAR), as whole numbers. */
export interface LinkedPayerSeed {
  payer: AccountId;
  memo: string | null;
  amount: number;
  payments: number;
  rules: HardRule[];
}

export interface Seed {
  accountId: AccountId;
  name: string | null;
  reviewed: boolean;
  unit: Unit;
  external: number;
  externalPayments: number;
  payers: number;
  paidOut: number;
  fees: number;
  linked: LinkedPayerSeed[];
  /** Marks the first independent payer as sharing an intermediary creator with the seller. */
  inconclusive?: boolean;
  indicators: Indicator[];
}

const MAINNET: Seed[] = [
  {
    accountId: "0.0.5550101", name: "Atlas Data", reviewed: true, unit: "usdc",
    external: 412, externalPayments: 41, payers: 9, paidOut: 105, fees: 6, linked: [], indicators: [],
  },
  {
    accountId: "0.0.5550117", name: "QuoteBot", reviewed: false, unit: "usdc",
    external: 240, externalPayments: 24, payers: 6, paidOut: 62, fees: 4,
    linked: [{ payer: "0.0.5550121", memo: null, amount: 10, payments: 2, rules: ["R1b"] }],
    indicators: [
      { rule: "R4", payer: "0.0.5552040", sampleSize: 8, text: "The seller sent this payer more than half of what the payer paid it. Honest two-way trade looks the same." },
    ],
  },
  {
    accountId: "0.0.5550139", name: "Lumen OCR", reviewed: true, unit: "usdc",
    external: 118, externalPayments: 12, payers: 4, paidOut: 44, fees: 2, linked: [],
    indicators: [
      { rule: "R2", payer: "0.0.5552082", sampleSize: 3, text: "One payer has no other counterparty in our data and first paid within an hour of being created." },
    ],
  },
  {
    accountId: "0.0.5550153", name: null, reviewed: false, unit: "usdc",
    external: 35, externalPayments: 7, payers: 1, paidOut: 0, fees: 2,
    linked: [{ payer: "0.0.5550160", memo: "worker agent", amount: 1860, payments: 372, rules: ["R1a", "R1c"] }],
    indicators: [
      { rule: "R3", payer: "0.0.5550160", sampleSize: 372, text: "Payments arrive three at a time, about every 592 seconds." },
      { rule: "R5", payer: "0.0.5550160", sampleSize: 379, text: "One payer supplies 98% of payments." },
    ],
  },
  {
    accountId: "0.0.5550170", name: null, reviewed: false, unit: "usdc",
    external: 20, externalPayments: 3, payers: 2, paidOut: 20, fees: 1, linked: [], indicators: [],
  },
  {
    accountId: "0.0.5550184", name: "Ferry Translate", reviewed: false, unit: "usdc",
    external: 96, externalPayments: 9, payers: 3, paidOut: 12, fees: 1, linked: [], inconclusive: true, indicators: [],
  },
  {
    accountId: "0.0.5550192", name: "Kelp Weather", reviewed: true, unit: "usdc",
    external: 61, externalPayments: 14, payers: 5, paidOut: 8, fees: 2, linked: [], indicators: [],
  },
  {
    accountId: "0.0.5550206", name: null, reviewed: false, unit: "usdc",
    external: 0, externalPayments: 0, payers: 0, paidOut: 0, fees: 1,
    linked: [{ payer: "0.0.5550207", memo: null, amount: 240, payments: 48, rules: ["R0"] }],
    indicators: [
      { rule: "R5", payer: "0.0.5550207", sampleSize: 48, text: "One payer supplies 100% of payments." },
    ],
  },
];

const TESTNET: Seed[] = [
  {
    accountId: "0.0.5560104", name: "Atlas Data", reviewed: true, unit: "hbar",
    external: 18250, externalPayments: 73, payers: 8, paidOut: 4200, fees: 31, linked: [], inconclusive: true, indicators: [],
  },
  {
    accountId: "0.0.5560118", name: "Tide Oracle", reviewed: false, unit: "hbar",
    external: 9600, externalPayments: 48, payers: 5, paidOut: 1500, fees: 20, linked: [], inconclusive: true,
    indicators: [
      { rule: "R2", payer: "0.0.5562040", sampleSize: 11, text: "One payer has no other counterparty in our data and first paid within an hour of being created." },
    ],
  },
  {
    accountId: "0.0.5560131", name: null, reviewed: false, unit: "hbar",
    external: 2500, externalPayments: 5, payers: 1, paidOut: 0, fees: 12,
    linked: [{ payer: "0.0.5560133", memo: "loop test", amount: 60000, payments: 300, rules: ["R1a", "R1c"] }],
    indicators: [
      { rule: "R3", payer: "0.0.5560133", sampleSize: 300, text: "Payments arrive three at a time, about every 592 seconds." },
      { rule: "R5", payer: "0.0.5560133", sampleSize: 305, text: "One payer supplies 98% of payments." },
    ],
  },
  {
    accountId: "0.0.5560147", name: "Lumen OCR", reviewed: false, unit: "usdc",
    external: 1450, externalPayments: 29, payers: 4, paidOut: 300, fees: 9, linked: [], indicators: [],
  },
  {
    accountId: "0.0.5560162", name: null, reviewed: false, unit: "hbar",
    external: 400, externalPayments: 2, payers: 1, paidOut: 400, fees: 2, linked: [], inconclusive: true, indicators: [],
  },
  {
    accountId: "0.0.5560175", name: "Kelp Weather", reviewed: false, unit: "hbar",
    external: 5200, externalPayments: 26, payers: 6, paidOut: 950, fees: 14, linked: [], indicators: [],
  },
];

const SEEDS: Record<Network, Seed[]> = { mainnet: MAINNET, testnet: TESTNET };

/** Stand-in for the testnet portal account, which creates most testnet accounts. */
const PORTAL: Record<Network, AccountId> = { mainnet: "0.0.5550002", testnet: "0.0.5560002" };

export interface OperatorSeed {
  accountId: AccountId;
  revenue: number;
  customers: number;
  costs: number;
  topic: string;
  unit: Unit;
}

const OPERATOR: Record<Network, OperatorSeed> = {
  mainnet: { accountId: "0.0.5550100", revenue: 185, customers: 7, costs: 74, topic: "0.0.5550199", unit: "usdc" },
  testnet: { accountId: "0.0.5560100", revenue: 4600, customers: 5, costs: 1240, topic: "0.0.5560199", unit: "hbar" },
};

function assetOf(network: Network, unit: Unit): AssetId {
  return unit === "hbar" ? HBAR : USDC[network];
}

/** Hundredths of a unit to the asset's smallest unit: USDC has 6 decimals, HBAR has 8. */
function toRaw(hundredths: number, unit: Unit): string {
  return (BigInt(hundredths) * (unit === "hbar" ? 1_000_000n : 10_000n)).toString();
}

function toUsd(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function money(network: Network, unit: Unit, hundredths: number): Money {
  return {
    raw: hundredths === 0 ? {} : { [assetOf(network, unit)]: toRaw(hundredths, unit) },
    // Sample mainnet rows are all USDC, taken at one dollar each.
    usd: network === "mainnet" ? toUsd(hundredths) : null,
  };
}

/** Split a whole number into n uneven whole parts that add up exactly. */
function split(total: number, n: number): number[] {
  if (n <= 0) return [];
  const weights = Array.from({ length: n }, (_, i) => n - i);
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  const first = parts[0] ?? 0;
  parts[0] = first + (total - parts.reduce((a, b) => a + b, 0));
  return parts;
}

function prefix(network: Network): string {
  return network === "mainnet" ? "555" : "556";
}

function facilitators(network: Network): Facilitator[] {
  return FACILITATORS.filter((f) => f.network === network).map((f) => ({
    ...f,
    indexedSince: ts(INDEXED_SINCE),
    scannedThrough: ts(WATERMARK),
  }));
}

function buildAccount(network: Network, seeds: Seed[], seedIndex: number, window: WindowKey): AccountView | null {
  const seed = seeds[seedIndex];
  if (!seed) return null;
  const f = WINDOW_FACTOR[window];
  const start = WINDOW_START[window];
  const names = new Map(seeds.map((s) => [s.accountId, s.name]));

  const linkFor = (payer: AccountId, rule: HardRule, kind: Link["kind"], offsetMin: number): Link => ({
    network,
    seller: seed.accountId,
    payer,
    rule,
    kind,
    evidenceTs: ts(INDEXED_SINCE + offsetMin * 60),
    ruleVersion: RULE_VERSION,
  });

  const links: Link[] = [];
  const counterparties: Counterparty[] = [];

  seed.linked.forEach((lp, i) => {
    const payerLinks = lp.rules.map((rule) => linkFor(lp.payer, rule, "related", 600 + i));
    links.push(...payerLinks);
    counterparties.push({
      payer: lp.payer,
      name: null,
      memo: lp.memo,
      paymentCount: lp.payments * f,
      amount: money(network, seed.unit, lp.amount * f),
      creator: lp.rules.includes("R0") ? null : lp.rules.includes("R1b") ? `0.0.${prefix(network)}0090` : seed.accountId,
      creatorIsSeller: lp.rules.includes("R1a") || lp.rules.includes("R1c"),
      firstSeenTs: ts(start + (42 + i * 17) * 60),
      link: payerLinks[0] ?? null,
    });
  });

  const amounts = split(seed.external * f, seed.payers);
  const counts = split(seed.externalPayments * f, seed.payers);
  amounts.forEach((amount, i) => {
    const payer = `0.0.${prefix(network)}${2000 + seedIndex * 40 + i}`;
    // On the sample board the top seller is also a customer of two others.
    const known = i === 0 && seedIndex > 0 && seedIndex % 3 === 0 ? seeds[0] : undefined;
    const id = known ? known.accountId : payer;
    const inconclusive = seed.inconclusive === true && i === 0;
    const link = inconclusive ? linkFor(id, "R1b", "inconclusive", 300) : null;
    if (link) links.push(link);
    counterparties.push({
      payer: id,
      name: known ? (names.get(id) ?? null) : null,
      memo: null,
      paymentCount: counts[i] ?? 0,
      amount: money(network, seed.unit, amount),
      creator: inconclusive || network === "testnet" ? PORTAL[network] : `0.0.${prefix(network)}${7000 + seedIndex * 40 + i}`,
      creatorIsSeller: false,
      firstSeenTs: ts(start + (95 + i * 131) * 60),
      link,
    });
  });

  const related = seed.linked.reduce((a, lp) => a + lp.amount, 0) * f;
  const relatedPayments = seed.linked.reduce((a, lp) => a + lp.payments, 0) * f;
  const ext = money(network, seed.unit, seed.external * f);
  const rel = money(network, seed.unit, related);
  const out = money(network, seed.unit, seed.paidOut * f);
  const paymentCount = seed.externalPayments * f + relatedPayments;

  const books: BooksRow = {
    network,
    accountId: seed.accountId,
    windowStart: ts(start),
    windowEnd: ts(WATERMARK),
    externalRaw: ext.raw,
    relatedRaw: rel.raw,
    paidOutRaw: out.raw,
    externalUsd: ext.usd,
    relatedUsd: rel.usd,
    paidOutUsd: out.usd,
    payerCount: seed.payers,
    paymentCount,
    indicators: seed.indicators.map((ind) => ({ ...ind, sampleSize: ind.sampleSize * f })),
    watermark: ts(WATERMARK),
    ruleVersion: RULE_VERSION,
    notEnoughHistory: seed.payers < 3 || paymentCount < 5,
  };

  const reports: ReviewReport[] = seed.reviewed
    ? [
        {
          id: `rpt_${seed.accountId.replaceAll(".", "_")}_1`,
          publishedTs: ts(HACK_START + (9 * 60 + seedIndex * 23) * 60),
          hcsTopic: `0.0.${prefix(network)}0198`,
          hcsSequence: 3 + seedIndex * 2,
          sha256: sampleHash(seed.accountId),
          visibility: "public",
        },
      ]
    : [];

  return {
    window,
    books,
    name: seed.name,
    reviewed: seed.reviewed,
    fees: money(network, network === "mainnet" ? "usdc" : "hbar", seed.fees * f),
    links,
    counterparties,
    reports,
    sample: true,
  };
}

/** A fixed, obviously patterned 64-character hex string. Not a real digest. */
function sampleHash(accountId: AccountId): string {
  const digits = accountId.replaceAll(".", "").padEnd(8, "0");
  return (digits + "5a3d1e00").repeat(8).slice(0, 64);
}

/** Rank value. Mainnet compares exact USD; testnet compares HBAR first, then USDC. */
function rankKey(view: AccountView): [bigint, bigint] {
  const { books } = view;
  if (books.externalUsd !== null) {
    const [whole = "0", frac = ""] = books.externalUsd.split(".");
    return [BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0").slice(0, 6)), 0n];
  }
  return [BigInt(books.externalRaw[HBAR] ?? "0"), BigInt(books.externalRaw[USDC[books.network]] ?? "0")];
}

function compareDesc(a: [bigint, bigint], b: [bigint, bigint]): number {
  if (a[0] !== b[0]) return a[0] > b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] > b[1] ? -1 : 1;
  return 0;
}

function operator(network: Network, o: OperatorSeed, window: WindowKey): OperatorDisclosure {
  const f = WINDOW_FACTOR[window];
  return {
    accountId: o.accountId,
    revenue: money(network, o.unit, o.revenue * f),
    customerCount: o.customers,
    costs: money(network, o.unit, o.costs * f),
    ledgerTopic: o.topic,
  };
}

export interface SourceOptions {
  seeds: Record<Network, Seed[]>;
  operator?: Record<Network, OperatorSeed>;
  /** Last touch on a built view, for shapes the seeds cannot express. */
  patch?: (view: AccountView) => AccountView;
}

/** Builds a DataSource from seeds. The stress fixtures reuse it with worst-case seeds. */
export function makeSource({ seeds, operator: op = OPERATOR, patch = (v) => v }: SourceOptions): DataSource {
  const build = (network: Network, index: number, window: WindowKey) => {
    const view = buildAccount(network, seeds[network], index, window);
    return view ? patch(view) : null;
  };
  return {
    async getBoard(network, window): Promise<Board> {
      const views = seeds[network]
        .map((_, i) => build(network, i, window))
        .filter((v): v is AccountView => v !== null);
      views.sort((a, b) => compareDesc(rankKey(a), rankKey(b)));
      const rows: BoardRow[] = views.map((v) => ({ books: v.books, name: v.name, reviewed: v.reviewed, links: v.links }));
      return {
        network,
        window,
        rows,
        facilitators: facilitators(network),
        watermark: ts(WATERMARK),
        ruleVersion: RULE_VERSION,
        operator: operator(network, op[network], window),
        sample: true,
      };
    },

    async getAccount(network, accountId, window = "hackathon"): Promise<AccountView | null> {
      const index = seeds[network].findIndex((s) => s.accountId === accountId);
      return index === -1 ? null : build(network, index, window);
    },
  };
}

export const fixtureSource: DataSource = makeSource({ seeds: SEEDS });
