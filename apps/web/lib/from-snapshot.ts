// Turns a snapshot (from the file or built from Postgres) into what the pages show.
// Pure: no file or network access here.

import {
  compareTs,
  INDICATOR_VERSION,
  SNAPSHOT_VERSION,
  rankRows,
  windowIndicators,
  type AccountIndicators,
  type Snapshot,
  type SnapshotWindow,
} from "@fortune402/books";
import type { AccountId, Link, Network } from "@fortune402/shared";
import type { AccountView, Board, Counterparty, ReviewReport, WindowKey } from "./data";
import type { SnapshotWithReports } from "./source-db";

export function disconnectedBoard(network: Network, window: WindowKey): Board {
  return {
    network,
    window,
    connected: false,
    rows: [],
    operator: null,
    facilitators: [],
    watermark: null,
    ruleVersion: null,
    intermediaryListVersion: null,
  };
}

/** Throws when the value is not a snapshot this build understands. */
export function assertSnapshot(value: unknown): Snapshot {
  const s = value as Partial<Snapshot> | null;
  if (!s || typeof s !== "object") throw new Error("snapshot is not an object");
  if (s.version !== SNAPSHOT_VERSION) throw new Error(`snapshot version ${String(s.version)} is not ${SNAPSHOT_VERSION}`);
  if (typeof s.ruleVersion !== "string" || typeof s.intermediaryListVersion !== "string") {
    throw new Error("snapshot has no rule or intermediary-list version");
  }
  for (const network of ["testnet", "mainnet"] as const) {
    const n = s.networks?.[network];
    if (!n || !Array.isArray(n.facilitators)) throw new Error(`snapshot has no ${network} section`);
    if (n.windows !== null) {
      for (const key of ["hackathon", "7d", "all"] as const) {
        const w = n.windows?.[key];
        if (!w || !Array.isArray(w.rows) || typeof w.accounts !== "object" || w.accounts === null) {
          throw new Error(`snapshot has no ${network} ${key} window`);
        }
      }
    }
  }
  return s as Snapshot;
}

// Indicators per window, read from the snapshot or computed for it, once.
const indicatorCache = new WeakMap<SnapshotWindow, Record<AccountId, AccountIndicators>>();

/**
 * Indicators R4 and R2 per account. The database path builds its snapshot with this build,
 * so they are already in it. A snapshot file written by an older build has none, or an
 * older version: for that one the same function runs here, on the counterparties it holds.
 */
/** Public reports for one account, newest first. Only the database source carries them. */
function reportsOf(snapshot: Snapshot, network: Network, accountId: AccountId): ReviewReport[] {
  const all = (snapshot as SnapshotWithReports).publicReports ?? [];
  return all
    .filter((r) => r.network === network && r.subject === accountId)
    .map((r) => ({
      id: r.id,
      publishedTs: r.publishedTs,
      hcsTopic: r.hcsTopic,
      hcsSequence: r.hcsSequence,
      sha256: r.sha256,
      visibility: "public" as const,
    }));
}

function reviewedSet(snapshot: Snapshot, network: Network): Set<AccountId> {
  const all = (snapshot as SnapshotWithReports).publicReports ?? [];
  return new Set(all.filter((r) => r.network === network).map((r) => r.subject));
}

function indicatorsOf(snapshot: Snapshot, network: Network, win: SnapshotWindow): Record<AccountId, AccountIndicators> {
  let found = indicatorCache.get(win);
  if (!found) {
    found =
      snapshot.indicatorVersion === INDICATOR_VERSION
        ? Object.fromEntries(Object.entries(win.accounts).flatMap(([id, a]) => (a.indicators ? [[id, a.indicators]] : [])))
        : windowIndicators(win.accounts, network);
    indicatorCache.set(win, found);
  }
  return found;
}

/**
 * `operator` is the account that runs the board. Its row is taken out of the ranking and
 * returned on its own; its books and its account page are untouched.
 */
export function boardFromSnapshot(
  snapshot: Snapshot,
  network: Network,
  window: WindowKey,
  operator: AccountId | null = null,
): Board {
  const net = snapshot.networks[network];
  const win = net.windows?.[window];
  const flow = win ? indicatorsOf(snapshot, network, win) : {};
  const reviewed = reviewedSet(snapshot, network);
  const ranked = win
    ? rankRows(win.rows).map((books) => ({
        books,
        name: null,
        reviewed: reviewed.has(books.accountId),
        links: win.accounts[books.accountId]?.links ?? [],
        flow: flow[books.accountId] ?? null,
        lastPaidTs: lastPaid(win, books.accountId),
      }))
    : [];
  return {
    network,
    window,
    connected: true,
    rows: ranked.filter((row) => row.books.accountId !== operator),
    operator: ranked.find((row) => row.books.accountId === operator) ?? null,
    facilitators: net.facilitators,
    watermark: net.watermark,
    ruleVersion: snapshot.ruleVersion,
    intermediaryListVersion: snapshot.intermediaryListVersion,
  };
}

/** The latest payment the account received in the window, from its counterparties. */
function lastPaid(win: SnapshotWindow, accountId: AccountId): string | null {
  let best: string | null = null;
  for (const c of win.accounts[accountId]?.counterparties ?? []) {
    if (best === null || compareTs(c.lastSeenTs, best) > 0) best = c.lastSeenTs;
  }
  return best;
}

/** The link shown for a payer: one that moves revenue first, then an inconclusive one. */
function mainLink(links: readonly Link[]): Link | null {
  return links.find((l) => l.kind === "related") ?? links[0] ?? null;
}

/** Null when the account has no indexed x402 activity on that network in the window. */
export function accountFromSnapshot(
  snapshot: Snapshot,
  network: Network,
  accountId: AccountId,
  window: WindowKey,
): AccountView | null {
  const win = snapshot.networks[network].windows?.[window];
  const books = win?.rows.find((r) => r.accountId === accountId);
  if (!win || !books) return null;
  const account = win.accounts[accountId] ?? { links: [], counterparties: [] };
  const flow = indicatorsOf(snapshot, network, win)[accountId] ?? null;
  const clusters = account.clusters ?? [];
  const clusterOf = (payer: AccountId): Counterparty["cluster"] => {
    const cluster = clusters.find((x) => x.payers.includes(payer));
    if (!cluster) return null;
    const path = cluster.paths[payer] ?? [];
    return {
      creator: cluster.creator,
      size: cluster.payers.length,
      steps: path.length,
      evidenceTs: path.at(-1)?.createdTs ?? null,
    };
  };
  const counterparties: Counterparty[] = account.counterparties.map((c) => ({
    payer: c.payer,
    name: null,
    memo: null,
    paymentCount: c.paymentCount,
    amount: { raw: c.amountRaw, usd: null },
    creator: c.creator,
    creatorIsSeller: c.creator === accountId,
    createdTs: c.createdTs,
    firstSeenTs: c.firstSeenTs,
    link: mainLink(c.links),
    cluster: clusterOf(c.payer),
  }));
  return {
    window,
    books,
    name: null,
    reviewed: reportsOf(snapshot, network, accountId).length > 0,
    // Fees the account paid itself are not indexed; the facilitator pays for a settlement.
    fees: null,
    links: account.links,
    clusters,
    flow,
    counterparties,
    reports: reportsOf(snapshot, network, accountId),
  };
}
