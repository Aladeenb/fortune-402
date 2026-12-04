import { HBAR, RULE_VERSION, USDC } from "@fortune402/shared";
import type {
  AccountId,
  AssetId,
  BooksRow,
  ConsensusTs,
  Indicator,
  Link,
  Network,
  Payment,
} from "@fortune402/shared";
import { clusterText, payerClusters } from "./clusters";
import { tsToNanos } from "./ids";
import { INTERMEDIARIES } from "./intermediaries";
import type { Intermediary } from "./intermediaries";
import { hardLinksIndexed, isRelated, provenanceIndex } from "./links";
import type { ProvenanceInput } from "./links";

export interface BooksWindow {
  /** Exclusive: a payment at exactly `start` is outside. Matches the scan's `gt:`. */
  start: ConsensusTs;
  /** Inclusive. Matches the scan's `lte:`. */
  end: ConsensusTs;
  /** Indexer watermark the rows are computed at. Defaults to `end`. */
  watermark?: ConsensusTs;
}

export interface BuildBooksOptions {
  intermediaries?: ReadonlyArray<Intermediary>;
}

export const MIN_PAYERS = 3;
export const MIN_PAYMENTS = 5;

/** The only assets that are added up. A token that merely calls itself USDC is not here. */
export function valuedAssets(network: Network): AssetId[] {
  return [HBAR, USDC[network]];
}

interface Acc {
  external: Map<AssetId, bigint>;
  related: Map<AssetId, bigint>;
  paidOut: Map<AssetId, bigint>;
  /** External payer -> what it paid, per asset, and how many payments. */
  externalPayers: Map<AccountId, { amounts: Map<AssetId, bigint>; count: number }>;
  externalPaymentCount: number;
  payers: Set<AccountId>;
  paymentCount: number;
}

/** Every hard link (related or inconclusive) between a payee and a payer seen in `payments`. */
export function findLinks(
  payments: readonly Payment[],
  provenance: ProvenanceInput,
  network: Network,
  options: BuildBooksOptions = {},
): Link[] {
  const index = provenanceIndex(provenance, network);
  const seen = new Set<string>();
  const out: Link[] = [];
  for (const p of payments) {
    if (p.network !== network) continue;
    const key = `${p.payee}|${p.payer}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(...hardLinksIndexed(p.payee, p.payer, index, network, options.intermediaries ?? INTERMEDIARIES));
  }
  return out;
}

/**
 * Observed x402 cash flow per account for one network and window.
 *
 * - Only HBAR and that network's USDC token id are added up. Payments in any other
 *   token are left out of the totals and the counts.
 * - A payment is "related" when a hard link of kind "related" joins payee and payer;
 *   an "inconclusive" link changes nothing.
 * - `payerCount`, `paymentCount` and `notEnoughHistory` look at external payments only,
 *   so a seller cannot clear the threshold with accounts it created itself. The counts
 *   that include related-party payments are in `totalPayerCount` and `totalPaymentCount`.
 * - External payers that trace back to one creating account form a cluster (rule R6,
 *   `payerClusters`). A cluster is one payer in `payerCount`, so it is one payer for
 *   `notEnoughHistory` too. Its revenue stays in `externalRaw` and is also totalled in
 *   `clusteredRaw`, and each cluster adds one R6 indicator with its creator as evidence.
 * - Totals are integer strings in the asset's smallest unit. USD fields are left null.
 * - Payments with the same (consensusTs, leg) are counted once.
 */
export function buildBooks(
  payments: readonly Payment[],
  provenance: ProvenanceInput,
  window: BooksWindow,
  network: Network,
  options: BuildBooksOptions = {},
): BooksRow[] {
  const assets = valuedAssets(network);
  const start = tsToNanos(window.start);
  const end = tsToNanos(window.end);
  const index = provenanceIndex(provenance, network);
  const intermediaries = options.intermediaries ?? INTERMEDIARIES;

  const accounts = new Map<AccountId, Acc>();
  const acc = (id: AccountId): Acc => {
    let a = accounts.get(id);
    if (!a) {
      a = { external: new Map(), related: new Map(), paidOut: new Map(),
        externalPayers: new Map(),
        externalPaymentCount: 0,
        payers: new Set(),
        paymentCount: 0,
      };
      accounts.set(id, a);
    }
    return a;
  };
  const bump = (m: Map<AssetId, bigint>, asset: AssetId, amount: bigint) =>
    m.set(asset, (m.get(asset) ?? 0n) + amount);

  const relatedCache = new Map<string, boolean>();
  const related = (payee: AccountId, payer: AccountId): boolean => {
    const key = `${payee}|${payer}`;
    let r = relatedCache.get(key);
    if (r === undefined) {
      r = isRelated(hardLinksIndexed(payee, payer, index, network, intermediaries));
      relatedCache.set(key, r);
    }
    return r;
  };

  const counted = new Set<string>();
  for (const p of payments) {
    if (p.network !== network || !assets.includes(p.asset)) continue;
    const ts = tsToNanos(p.consensusTs);
    if (ts <= start || ts > end) continue;
    const key = `${p.consensusTs}|${p.leg}`;
    if (counted.has(key)) continue;
    counted.add(key);
    if (!/^\d+$/.test(p.amountRaw)) throw new Error(`amountRaw is not an integer string: ${p.amountRaw}`);
    const amount = BigInt(p.amountRaw);

    const payee = acc(p.payee);
    if (related(p.payee, p.payer)) {
      bump(payee.related, p.asset, amount);
    } else {
      bump(payee.external, p.asset, amount);
      let from = payee.externalPayers.get(p.payer);
      if (!from) payee.externalPayers.set(p.payer, (from = { amounts: new Map(), count: 0 }));
      bump(from.amounts, p.asset, amount);
      from.count += 1;
      payee.externalPaymentCount += 1;
    }
    payee.payers.add(p.payer);
    payee.paymentCount += 1;
    bump(acc(p.payer).paidOut, p.asset, amount);
  }

  const totals = (m: Map<AssetId, bigint>): Record<AssetId, string> =>
    Object.fromEntries(assets.map((a) => [a, (m.get(a) ?? 0n).toString()]));

  return [...accounts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([accountId, a]) => {
      const clusters = payerClusters(a.externalPayers.keys(), index, network, intermediaries);
      const clustered = new Map<AssetId, bigint>();
      const indicators: Indicator[] = clusters.map((c) => {
        let sampleSize = 0;
        for (const payer of c.payers) {
          const from = a.externalPayers.get(payer)!;
          sampleSize += from.count;
          for (const [asset, amount] of from.amounts) bump(clustered, asset, amount);
        }
        return {
          rule: "R6",
          payer: null,
          sampleSize,
          text: clusterText(c),
          creator: c.creator,
          payerCount: c.payers.length,
          evidenceTs: c.evidenceTs,
        };
      });
      const payerCount = a.externalPayers.size - clusters.reduce((sum, c) => sum + c.payers.length - 1, 0);
      return {
      network,
      accountId,
      windowStart: window.start,
      windowEnd: window.end,
      externalRaw: totals(a.external),
      relatedRaw: totals(a.related),
      paidOutRaw: totals(a.paidOut),
      externalUsd: null,
      relatedUsd: null,
      paidOutUsd: null,
      clusteredRaw: totals(clustered),
      payerCount,
      externalAccountCount: a.externalPayers.size,
      paymentCount: a.externalPaymentCount,
      totalPayerCount: a.payers.size,
      totalPaymentCount: a.paymentCount,
      indicators,
      watermark: window.watermark ?? window.end,
      ruleVersion: RULE_VERSION,
      notEnoughHistory: payerCount < MIN_PAYERS || a.externalPaymentCount < MIN_PAYMENTS,
      };
    });
}
