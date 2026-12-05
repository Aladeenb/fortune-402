import { HBAR, RULE_VERSION, USDC } from "@fortune402/shared";
import type {
  AccountId,
  AccountProvenance,
  AssetId,
  BooksRow,
  ConsensusTs,
  Facilitator,
  Link,
  Network,
  Payment,
} from "@fortune402/shared";
import { buildBooks, valuedAssets } from "./books";
import { payerClusters } from "./clusters";
import type { PayerCluster } from "./clusters";
import { nanosToTs, tsToNanos } from "./ids";
import { INDICATOR_VERSION, flowIndicators, flowsFromCounterparties } from "./indicators";
import type { AccountIndicators, CounterpartyFlows } from "./indicators";
import { INTERMEDIARIES, INTERMEDIARY_LIST_VERSION } from "./intermediaries";
import type { Intermediary } from "./intermediaries";
import { hardLinksIndexed, isRelated, provenanceIndex } from "./links";

// Everything the board and the account pages show, computed once from payments and
// account provenance. The indexer writes it to a file; the web app either reads that
// file or builds the same structure from Postgres.

export const SNAPSHOT_VERSION = 1;

/** 2026-12-03 17:00 UTC: when hacking began. */
export const HACK_START: ConsensusTs = "1796317200.000000000";

export type SnapshotWindowKey = "hackathon" | "7d" | "all";
export const SNAPSHOT_WINDOWS: readonly SnapshotWindowKey[] = ["hackathon", "7d", "all"];

const SEVEN_DAYS_NANOS = 7n * 24n * 3600n * 1_000_000_000n;

export interface SnapshotCounterparty {
  payer: AccountId;
  paymentCount: number;
  /** Integer strings per valued asset; assets with nothing paid are left out. */
  amountRaw: Record<AssetId, string>;
  /** The payer's creator, when its creation record could be read. */
  creator: AccountId | null;
  /** Consensus timestamp of the payer's creation, the evidence behind `creator`. */
  createdTs: ConsensusTs | null;
  /** Consensus timestamps of this payer's first and last payment in the window. */
  firstSeenTs: ConsensusTs;
  lastSeenTs: ConsensusTs;
  /** Hard links to the seller, related and inconclusive, each with its evidence timestamp. */
  links: Link[];
  /**
   * Rule R6: the creator of the payer cluster this payer is in, as in the account's
   * `clusters`. Absent when the payer is not in a cluster.
   */
  cluster?: AccountId;
}

export interface SnapshotAccount {
  links: Link[];
  /** Rule R6: clusters among this account's external payers, largest first. */
  clusters?: PayerCluster[];
  /** Most payments first. */
  counterparties: SnapshotCounterparty[];
  /**
   * Indicators R4 and R2 (`flowIndicators`). Display only: nothing in `rows` or in the
   * ranking reads them. Absent when there is nothing to show, and in a snapshot written
   * before indicators existed; `windowIndicators` computes them for such a snapshot.
   */
  indicators?: AccountIndicators;
}

export interface SnapshotWindow {
  /** Exclusive. */
  start: ConsensusTs;
  /** Inclusive; equal to the watermark. */
  end: ConsensusTs;
  /** One row per account that received or made a payment in the window, by account id. */
  rows: BooksRow[];
  /** Keyed by account id; one entry per row. */
  accounts: Record<AccountId, SnapshotAccount>;
}

export interface SnapshotNetwork {
  /** The coverage registry: each facilitator with the time it is indexed from and its scan boundary. */
  facilitators: Facilitator[];
  /** The oldest scan boundary. Null when no facilitator is registered for the network. */
  watermark: ConsensusTs | null;
  /** Null when there is no watermark. */
  windows: Record<SnapshotWindowKey, SnapshotWindow> | null;
}

export interface Snapshot {
  version: typeof SNAPSHOT_VERSION;
  /** ISO time the snapshot was computed. */
  generatedAt: string;
  ruleVersion: string;
  intermediaryListVersion: string;
  /**
   * Version of the indicator definitions and thresholds behind `accounts[].indicators`.
   * Not a rule version: indicators move no revenue. Absent in a snapshot written before
   * indicators existed.
   */
  indicatorVersion?: string;
  networks: Record<Network, SnapshotNetwork>;
}

export interface SnapshotInput {
  payments: readonly Payment[];
  provenance: readonly AccountProvenance[];
  facilitators: readonly Facilitator[];
}

export interface BuildSnapshotOptions {
  intermediaries?: ReadonlyArray<Intermediary>;
  generatedAt?: Date;
}

/** True when a completed scan has moved the facilitator's boundary past where indexing starts. */
export function wasScanned(f: Pick<Facilitator, "indexedSince" | "scannedThrough">): boolean {
  return tsToNanos(f.scannedThrough) > tsToNanos(f.indexedSince);
}

function minTs(values: readonly ConsensusTs[]): ConsensusTs | null {
  let best: ConsensusTs | null = null;
  for (const v of values) if (best === null || tsToNanos(v) < tsToNanos(best)) best = v;
  return best;
}

/** Where each window starts, given the watermark and the earliest time anything is indexed from. */
export function windowStarts(
  watermark: ConsensusTs,
  indexedSince: ConsensusTs,
): Record<SnapshotWindowKey, ConsensusTs> {
  const w = tsToNanos(watermark);
  return {
    hackathon: HACK_START,
    "7d": nanosToTs(w > SEVEN_DAYS_NANOS ? w - SEVEN_DAYS_NANOS : 0n),
    all: indexedSince,
  };
}

/**
 * Books, links, clusters and counterparties for every account in one window. The board
 * and the paid report both go through here, so they cannot disagree.
 */
export function buildWindow(
  network: Network,
  payments: readonly Payment[],
  provenance: readonly AccountProvenance[],
  start: ConsensusTs,
  end: ConsensusTs,
  intermediaries: ReadonlyArray<Intermediary>,
): SnapshotWindow {
  const rows = buildBooks(payments, provenance, { start, end }, network, { intermediaries });
  const index = provenanceIndex(provenance, network);
  const assets = valuedAssets(network);
  const lo = tsToNanos(start);
  const hi = tsToNanos(end);

  interface Acc {
    count: number;
    amounts: Map<AssetId, bigint>;
    first: ConsensusTs;
    last: ConsensusTs;
  }
  // payee -> payer -> totals. The same filter and de-duplication as buildBooks, so a
  // payee's counterparties always add up to its row.
  const byPayee = new Map<AccountId, Map<AccountId, Acc>>();
  const counted = new Set<string>();
  for (const p of payments) {
    if (p.network !== network || !assets.includes(p.asset)) continue;
    const ts = tsToNanos(p.consensusTs);
    if (ts <= lo || ts > hi) continue;
    const key = `${p.consensusTs}|${p.leg}`;
    if (counted.has(key)) continue;
    counted.add(key);
    let payers = byPayee.get(p.payee);
    if (!payers) byPayee.set(p.payee, (payers = new Map()));
    let acc = payers.get(p.payer);
    if (!acc) payers.set(p.payer, (acc = { count: 0, amounts: new Map(), first: p.consensusTs, last: p.consensusTs }));
    acc.count += 1;
    acc.amounts.set(p.asset, (acc.amounts.get(p.asset) ?? 0n) + BigInt(p.amountRaw));
    if (ts < tsToNanos(acc.first)) acc.first = p.consensusTs;
    if (ts > tsToNanos(acc.last)) acc.last = p.consensusTs;
  }

  const accounts: Record<AccountId, SnapshotAccount> = {};
  for (const row of rows) {
    const payers = byPayee.get(row.accountId) ?? new Map<AccountId, Acc>();
    const counterparties: SnapshotCounterparty[] = [...payers.entries()].map(([payer, acc]) => {
      const prov = index.get(payer);
      return {
        payer,
        paymentCount: acc.count,
        amountRaw: Object.fromEntries(
          assets.filter((a) => acc.amounts.has(a)).map((a) => [a, acc.amounts.get(a)!.toString()]),
        ),
        creator: prov?.creator ?? null,
        createdTs: prov?.createdTs ?? null,
        firstSeenTs: acc.first,
        lastSeenTs: acc.last,
        links: hardLinksIndexed(row.accountId, payer, index, network, intermediaries),
      };
    });
    counterparties.sort((a, b) => b.paymentCount - a.paymentCount || (a.payer < b.payer ? -1 : a.payer > b.payer ? 1 : 0));
    // The same input as buildBooks: the payers that no hard link set aside.
    const clusters = payerClusters(
      counterparties.filter((c) => !isRelated(c.links)).map((c) => c.payer),
      index,
      network,
      intermediaries,
    );
    for (const cluster of clusters) {
      for (const c of counterparties) if (cluster.payers.includes(c.payer)) c.cluster = cluster.creator;
    }
    accounts[row.accountId] = { links: counterparties.flatMap((c) => c.links), clusters, counterparties };
  }
  // Display only, and computed after the rows: nothing above reads it.
  const indicators = windowIndicators(accounts, network, intermediaries);
  for (const [accountId, found] of Object.entries(indicators)) accounts[accountId]!.indicators = found;
  return { start, end, rows, accounts };
}

/**
 * Indicators R4 and R2 for every account of one window, from the counterparties the
 * window holds. `buildWindow` stores the result; a reader holding a snapshot written
 * before indicators existed calls this to get the same thing.
 */
export function windowIndicators(
  accounts: Readonly<Record<AccountId, CounterpartyFlows>>,
  network: Network,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): Record<AccountId, AccountIndicators> {
  return flowIndicators(flowsFromCounterparties(accounts), network, intermediaries);
}

export function buildSnapshotNetwork(
  network: Network,
  input: SnapshotInput,
  options: BuildSnapshotOptions = {},
): SnapshotNetwork {
  const facilitators = input.facilitators
    .filter((f) => f.network === network)
    .sort((a, b) => (a.feePayer < b.feePayer ? -1 : a.feePayer > b.feePayer ? 1 : 0));
  const watermark = minTs(facilitators.map((f) => f.scannedThrough));
  const indexedSince = minTs(facilitators.map((f) => f.indexedSince));
  if (watermark === null || indexedSince === null) return { facilitators, watermark: null, windows: null };

  const intermediaries = options.intermediaries ?? INTERMEDIARIES;
  const payments = input.payments.filter((p) => p.network === network);
  const provenance = input.provenance.filter((p) => p.network === network);
  const starts = windowStarts(watermark, indexedSince);
  const win = (key: SnapshotWindowKey) =>
    buildWindow(network, payments, provenance, starts[key], watermark, intermediaries);
  return {
    facilitators,
    watermark,
    windows: { hackathon: win("hackathon"), "7d": win("7d"), all: win("all") },
  };
}

export function buildSnapshot(input: SnapshotInput, options: BuildSnapshotOptions = {}): Snapshot {
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: (options.generatedAt ?? new Date()).toISOString(),
    ruleVersion: RULE_VERSION,
    intermediaryListVersion: INTERMEDIARY_LIST_VERSION,
    indicatorVersion: INDICATOR_VERSION,
    networks: {
      testnet: buildSnapshotNetwork("testnet", input, options),
      mainnet: buildSnapshotNetwork("mainnet", input, options),
    },
  };
}

/**
 * Rank value for the board. External revenue that did not come from clustered payers
 * first, then revenue from clustered payers; within each, HBAR first, then that network's
 * USDC. Exact integers.
 */
export function externalRank(row: BooksRow): [bigint, bigint, bigint, bigint] {
  const usdc = USDC[row.network];
  const clustered = [BigInt(row.clusteredRaw?.[HBAR] ?? "0"), BigInt(row.clusteredRaw?.[usdc] ?? "0")] as const;
  return [
    BigInt(row.externalRaw[HBAR] ?? "0") - clustered[0],
    BigInt(row.externalRaw[usdc] ?? "0") - clustered[1],
    clustered[0],
    clustered[1],
  ];
}

/** True when two rows have the same rank value and so share a place on the board. */
export function sameRank(a: BooksRow, b: BooksRow): boolean {
  const x = externalRank(a);
  const y = externalRank(b);
  return x.every((v, i) => v === y[i]);
}

/**
 * Board order: accounts that received at least one payment in the window, ranked by
 * external revenue from payers that are not in a cluster, then by revenue from clustered
 * payers. Accounts that only paid are left out; they still have a row in the window for
 * their own page.
 */
export function rankRows(rows: readonly BooksRow[]): BooksRow[] {
  return rows
    .filter((r) => (r.totalPaymentCount ?? r.paymentCount) > 0)
    .sort((a, b) => {
      const x = externalRank(a);
      const y = externalRank(b);
      for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i]! > y[i]! ? -1 : 1;
      return a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0;
    });
}
