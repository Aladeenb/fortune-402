import type { AccountId, AssetId, Link, Network, Payment } from "@fortune402/shared";
import { isNonLinking } from "./ancestry";
import { valuedAssets } from "./books";
import type { BooksWindow, BuildBooksOptions } from "./books";
import { tsToNanos } from "./ids";
import { INTERMEDIARIES } from "./intermediaries";
import type { Intermediary } from "./intermediaries";
import { hardLinksIndexed, isRelated, provenanceIndex } from "./links";
import type { ProvenanceInput } from "./links";

// Indicators describe what the payments in a window look like. They are shown beside the
// figures and nothing else: no function here is called by `buildBooks`, `externalRank` or
// `rankRows`, so an indicator cannot move revenue between buckets or change a rank.
//
// Two are built:
//   R4 two-way flow        the seller also paid one of its payers in the same window
//   R2 single-seller payer a payer whose every indexed payment went to this one seller
//
// Both also describe honest trade. Two services that buy from each other show two-way
// flow, and most first customers pay one seller. The wording is therefore always "observed",
// never a verdict, and a seller cannot refuse an incoming payment.

/** Bump on every change to a definition or a threshold below. Not a rule version. */
export const INDICATOR_VERSION = "1";

/**
 * Every threshold the indicators use, in one place.
 *
 * R4, direct form: seller S was paid by payer P and S also paid P in the window. It is
 * called "observed" when either
 *   - there are at least `minPaymentsEachWay` payments in each direction, or
 *   - in one asset, S sent P at least `returnedShare` of what P paid S.
 * A single small payment back is neither, and is shown as "not enough history".
 *
 * R4, circular form: S paid one other account X and X paid P, at most
 * `maxIntermediateAccounts` account in between. X is never an intermediary-list account or
 * a network account. The same two tests apply, with every leg needing the payment count and
 * the returned amount taken as the smaller of the two legs (the most that can have come
 * back through X).
 *
 * R2: an external payer with at least `minPayments` payments in the window, all of them to
 * this seller. Below that count a payer is too new to say anything about.
 */
export const INDICATOR_THRESHOLDS = {
  twoWay: {
    minPaymentsEachWay: 2,
    returnedShare: { numerator: 1n, denominator: 2n },
    maxIntermediateAccounts: 1,
  },
  singleSeller: {
    minPayments: 3,
  },
} as const;

/** Payments from one payer to one payee in a window, added up. Valued assets only. */
export interface PaymentFlow {
  payer: AccountId;
  payee: AccountId;
  paymentCount: number;
  /** Integer strings per asset; assets with nothing paid are left out. */
  amountRaw: Record<AssetId, string>;
  /** True when a hard link of kind "related" joins the two: that revenue is already set aside. */
  related: boolean;
}

/** One direction of a flow: how many payments, and how much per asset. */
export interface FlowSide {
  paymentCount: number;
  /** Integer strings per asset; assets with nothing paid are left out. */
  amountRaw: Record<AssetId, string>;
}

/** Circular form: the seller paid `via`, and `via` paid the payer. */
export interface TwoWayPath {
  via: AccountId;
  /** Seller to `via`. */
  out: FlowSide;
  /** `via` to the payer. */
  back: FlowSide;
  /** True when this path meets the minimum sample. */
  enough: boolean;
}

export interface TwoWayPayer {
  payer: AccountId;
  /** What the payer paid the seller. */
  received: FlowSide;
  /** What the seller paid the payer directly. Null when it paid it nothing. */
  returned: FlowSide | null;
  /** Circular form, by `via`. Empty when there is none. */
  paths: TwoWayPath[];
  /**
   * The strongest form that meets the minimum sample: "direct", else "circular". Null means
   * money was seen going both ways but there is not enough history to say more.
   */
  observed: "direct" | "circular" | null;
}

/** R4 for one seller. */
export interface TwoWayFlow {
  /** External payers with any flow back, observed ones first. */
  payers: TwoWayPayer[];
  /** Payers whose two-way flow meets the minimum sample, in either form. */
  observedPayerCount: number;
  /** Of those, the ones observed directly. */
  directPayerCount: number;
  /** Payments received from the observed payers: the sample size. */
  observedPaymentCount: number;
  /** External revenue that came from the observed payers, per asset. Part of `externalRaw`. */
  observedRaw: Record<AssetId, string>;
  /**
   * `observedRaw` as a share of the seller's external revenue, in basis points per asset
   * (10000 is all of it), rounded down. Assets with no external revenue are left out.
   */
  shareBps: Record<AssetId, number>;
}

/** R2 for one seller. */
export interface SingleSellerPayers {
  /** External payers with enough payments, all of them to this seller. Most payments first. */
  payers: Array<{ payer: AccountId; paid: FlowSide }>;
  /** Payments from those payers: the sample size. */
  paymentCount: number;
  /** External payers of this seller, for "3 of 7". */
  externalPayerCount: number;
  /** Payers that paid only this seller but fewer than the minimum number of times. */
  notEnoughHistoryCount: number;
  /** External revenue from `payers`, per asset. Part of `externalRaw`. */
  raw: Record<AssetId, string>;
  /** `raw` as a share of external revenue, in basis points per asset, rounded down. */
  shareBps: Record<AssetId, number>;
}

/** What is shown for one account. A field is absent when there is nothing to show. */
export interface AccountIndicators {
  twoWay?: TwoWayFlow;
  singleSeller?: SingleSellerPayers;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function amounts(raw: Record<AssetId, string>): Map<AssetId, bigint> {
  const out = new Map<AssetId, bigint>();
  for (const [asset, value] of Object.entries(raw)) {
    if (!/^\d+$/.test(value)) throw new Error(`amountRaw is not an integer string: ${value}`);
    const n = BigInt(value);
    if (n > 0n) out.set(asset, n);
  }
  return out;
}

function toRaw(m: ReadonlyMap<AssetId, bigint>): Record<AssetId, string> {
  return Object.fromEntries(
    [...m.entries()]
      .filter(([, v]) => v > 0n)
      .sort(([a], [b]) => byId(a, b))
      .map(([asset, v]) => [asset, v.toString()]),
  );
}

function shares(part: ReadonlyMap<AssetId, bigint>, whole: ReadonlyMap<AssetId, bigint>): Record<AssetId, number> {
  return Object.fromEntries(
    [...whole.entries()]
      .filter(([, total]) => total > 0n)
      .sort(([a], [b]) => byId(a, b))
      .map(([asset, total]) => [asset, Number(((part.get(asset) ?? 0n) * 10_000n) / total)]),
  );
}

interface Edge {
  count: number;
  amounts: Map<AssetId, bigint>;
  related: boolean;
}

const side = (e: Edge): FlowSide => ({ paymentCount: e.count, amountRaw: toRaw(e.amounts) });

/** True when, in one asset, `back` is at least the stated share of `received`. */
function returnedEnough(received: ReadonlyMap<AssetId, bigint>, back: (asset: AssetId) => bigint): boolean {
  const { numerator, denominator } = INDICATOR_THRESHOLDS.twoWay.returnedShare;
  for (const [asset, paid] of received) {
    if (paid > 0n && back(asset) * denominator >= paid * numerator) return true;
  }
  return false;
}

/**
 * Indicators R4 and R2 for every seller in a set of flows, keyed by seller. A seller with
 * nothing to show has no entry.
 *
 * `flows` is one window on one network: one entry per (payer, payee), as `paymentFlows` or
 * `flowsFromCounterparties` returns it. Only external payers are described: a payer with a
 * "related" hard link is already set aside by the rules. The legs of a circular path may be
 * related or not; what matters there is that the money moved.
 */
export function flowIndicators(
  flows: readonly PaymentFlow[],
  network: Network,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): Record<AccountId, AccountIndicators> {
  // payer -> payee -> edge, and payee -> payers
  const out = new Map<AccountId, Map<AccountId, Edge>>();
  const payersOf = new Map<AccountId, AccountId[]>();
  for (const f of flows) {
    if (f.payer === f.payee || f.paymentCount <= 0) continue;
    let row = out.get(f.payer);
    if (!row) out.set(f.payer, (row = new Map()));
    const edge = row.get(f.payee);
    if (edge) {
      edge.count += f.paymentCount;
      for (const [asset, v] of amounts(f.amountRaw)) edge.amounts.set(asset, (edge.amounts.get(asset) ?? 0n) + v);
      edge.related = edge.related || f.related;
    } else {
      row.set(f.payee, { count: f.paymentCount, amounts: amounts(f.amountRaw), related: f.related });
      const list = payersOf.get(f.payee);
      if (list) list.push(f.payer);
      else payersOf.set(f.payee, [f.payer]);
    }
  }

  const t = INDICATOR_THRESHOLDS;
  const result: Record<AccountId, AccountIndicators> = {};

  for (const seller of [...payersOf.keys()].sort(byId)) {
    const paidBySeller = out.get(seller) ?? new Map<AccountId, Edge>();
    const external = payersOf
      .get(seller)!
      .filter((payer) => !out.get(payer)!.get(seller)!.related)
      .sort(byId);
    if (external.length === 0) continue;

    const externalTotal = new Map<AssetId, bigint>();
    for (const payer of external) {
      for (const [asset, v] of out.get(payer)!.get(seller)!.amounts) {
        externalTotal.set(asset, (externalTotal.get(asset) ?? 0n) + v);
      }
    }

    // R4
    const twoWayPayers: TwoWayPayer[] = [];
    for (const payer of external) {
      const received = out.get(payer)!.get(seller)!;
      const direct = paidBySeller.get(payer) ?? null;
      const directEnough =
        direct !== null &&
        ((received.count >= t.twoWay.minPaymentsEachWay && direct.count >= t.twoWay.minPaymentsEachWay) ||
          returnedEnough(received.amounts, (asset) => direct.amounts.get(asset) ?? 0n));

      const paths: TwoWayPath[] = [];
      for (const [via, leg1] of paidBySeller) {
        if (via === payer || via === seller || isNonLinking(network, via, intermediaries)) continue;
        const leg2 = out.get(via)?.get(payer);
        if (!leg2) continue;
        const through = (asset: AssetId): bigint => {
          const a = leg1.amounts.get(asset) ?? 0n;
          const b = leg2.amounts.get(asset) ?? 0n;
          return a < b ? a : b;
        };
        const min = t.twoWay.minPaymentsEachWay;
        paths.push({
          via,
          out: side(leg1),
          back: side(leg2),
          enough:
            (received.count >= min && leg1.count >= min && leg2.count >= min) ||
            returnedEnough(received.amounts, through),
        });
      }
      if (direct === null && paths.length === 0) continue;
      paths.sort((a, b) => Number(b.enough) - Number(a.enough) || byId(a.via, b.via));
      twoWayPayers.push({
        payer,
        received: side(received),
        returned: direct ? side(direct) : null,
        paths,
        observed: directEnough ? "direct" : paths.some((p) => p.enough) ? "circular" : null,
      });
    }

    const entry: AccountIndicators = {};
    if (twoWayPayers.length > 0) {
      const order = { direct: 0, circular: 1, none: 2 } as const;
      twoWayPayers.sort(
        (a, b) =>
          order[a.observed ?? "none"] - order[b.observed ?? "none"] ||
          b.received.paymentCount - a.received.paymentCount ||
          byId(a.payer, b.payer),
      );
      const observed = twoWayPayers.filter((p) => p.observed !== null);
      const observedTotal = new Map<AssetId, bigint>();
      for (const p of observed) {
        for (const [asset, v] of amounts(p.received.amountRaw)) {
          observedTotal.set(asset, (observedTotal.get(asset) ?? 0n) + v);
        }
      }
      entry.twoWay = {
        payers: twoWayPayers,
        observedPayerCount: observed.length,
        directPayerCount: observed.filter((p) => p.observed === "direct").length,
        observedPaymentCount: observed.reduce((sum, p) => sum + p.received.paymentCount, 0),
        observedRaw: toRaw(observedTotal),
        shareBps: shares(observedTotal, externalTotal),
      };
    }

    // R2
    const single: Array<{ payer: AccountId; paid: FlowSide }> = [];
    const singleTotal = new Map<AssetId, bigint>();
    let notEnough = 0;
    for (const payer of external) {
      if (out.get(payer)!.size !== 1) continue;
      const paid = out.get(payer)!.get(seller)!;
      if (paid.count < t.singleSeller.minPayments) {
        notEnough += 1;
        continue;
      }
      single.push({ payer, paid: side(paid) });
      for (const [asset, v] of paid.amounts) singleTotal.set(asset, (singleTotal.get(asset) ?? 0n) + v);
    }
    if (single.length > 0 || notEnough > 0) {
      single.sort((a, b) => b.paid.paymentCount - a.paid.paymentCount || byId(a.payer, b.payer));
      entry.singleSeller = {
        payers: single,
        paymentCount: single.reduce((sum, p) => sum + p.paid.paymentCount, 0),
        externalPayerCount: external.length,
        notEnoughHistoryCount: notEnough,
        raw: toRaw(singleTotal),
        shareBps: shares(singleTotal, externalTotal),
      };
    }

    if (entry.twoWay || entry.singleSeller) result[seller] = entry;
  }
  return result;
}

/**
 * The flows of one window, from payments. The same filter and de-duplication as
 * `buildBooks`: one network, valued assets, `start` exclusive, `end` inclusive, and a
 * (consensusTs, leg) counted once.
 */
export function paymentFlows(
  payments: readonly Payment[],
  provenance: ProvenanceInput,
  window: Pick<BooksWindow, "start" | "end">,
  network: Network,
  options: BuildBooksOptions = {},
): PaymentFlow[] {
  const assets = valuedAssets(network);
  const lo = tsToNanos(window.start);
  const hi = tsToNanos(window.end);
  const index = provenanceIndex(provenance, network);
  const intermediaries = options.intermediaries ?? INTERMEDIARIES;

  const edges = new Map<string, { payer: AccountId; payee: AccountId; count: number; amounts: Map<AssetId, bigint> }>();
  const counted = new Set<string>();
  for (const p of payments) {
    if (p.network !== network || !assets.includes(p.asset)) continue;
    const ts = tsToNanos(p.consensusTs);
    if (ts <= lo || ts > hi) continue;
    const key = `${p.consensusTs}|${p.leg}`;
    if (counted.has(key)) continue;
    counted.add(key);
    if (!/^\d+$/.test(p.amountRaw)) throw new Error(`amountRaw is not an integer string: ${p.amountRaw}`);
    const pair = `${p.payer}|${p.payee}`;
    let e = edges.get(pair);
    if (!e) edges.set(pair, (e = { payer: p.payer, payee: p.payee, count: 0, amounts: new Map() }));
    e.count += 1;
    e.amounts.set(p.asset, (e.amounts.get(p.asset) ?? 0n) + BigInt(p.amountRaw));
  }
  return [...edges.values()]
    .sort((a, b) => byId(a.payee, b.payee) || byId(a.payer, b.payer))
    .map((e) => ({
      payer: e.payer,
      payee: e.payee,
      paymentCount: e.count,
      amountRaw: toRaw(e.amounts),
      related: isRelated(hardLinksIndexed(e.payee, e.payer, index, network, intermediaries)),
    }));
}

/** The part of a snapshot account that the flows are read from. */
export interface CounterpartyFlows {
  counterparties: ReadonlyArray<{
    payer: AccountId;
    paymentCount: number;
    amountRaw: Record<AssetId, string>;
    links: readonly Link[];
  }>;
}

/**
 * The flows of one window, from the counterparties a snapshot already holds. A snapshot
 * written before indicators existed has everything needed, so the board can compute them
 * for it with the same function.
 */
export function flowsFromCounterparties(accounts: Readonly<Record<AccountId, CounterpartyFlows>>): PaymentFlow[] {
  const flows: PaymentFlow[] = [];
  for (const payee of Object.keys(accounts).sort(byId)) {
    for (const c of accounts[payee]!.counterparties) {
      flows.push({
        payer: c.payer,
        payee,
        paymentCount: c.paymentCount,
        amountRaw: c.amountRaw,
        related: isRelated(c.links),
      });
    }
  }
  return flows;
}
