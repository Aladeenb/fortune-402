// The only door between the pages and the data.
// Two sources, chosen when a request arrives: Postgres when DATABASE_URL is set, otherwise
// a snapshot fetched from F402_SNAPSHOT_URL, otherwise the snapshot file named by F402_SNAPSHOT. With neither, or when the source cannot be
// read, the pages say that no data source is connected. There is no sample data.
// Keep this interface narrow: pages must not reach around it.

import type {
  AccountId,
  AssetId,
  BooksRow,
  ConsensusTs,
  Facilitator,
  Link,
  Network,
} from "@fortune402/shared";
import { compareTs } from "@fortune402/books";
import type { AccountIndicators, PayerCluster, Snapshot } from "@fortune402/books";
import { accountFromSnapshot, boardFromSnapshot, disconnectedBoard } from "./from-snapshot";
import { operatorAccount } from "./operator";
import { readDatabase } from "./source-db";
import { readSnapshotFile } from "./source-file";
import { readSnapshotUrl } from "./source-url";
import { networkModel, type NetModel } from "./network-graph";

export type WindowKey = "hackathon" | "7d" | "all";

export const NETWORKS: readonly Network[] = ["mainnet", "testnet"];
/** The windows offered as tabs. "hackathon" still parses, so older links keep working. */
export const WINDOWS: readonly WindowKey[] = ["7d", "all"];
/** Testnet holds the hackathon's traffic, so a first visit lands there. `boardHref` in lib/format.ts must agree. */
export const DEFAULT_NETWORK: Network = "testnet";
export const DEFAULT_WINDOW: WindowKey = "7d";

/** An amount as the books keep it: integer strings per asset, plus exact USD when it has been computed. */
export interface Money {
  raw: Record<AssetId, string>;
  /** Exact decimal string. Null on testnet, and on mainnet until USD values are computed. */
  usd: string | null;
}

export interface BoardRow {
  books: BooksRow;
  /** Display name a team claimed for the account; null when unclaimed. */
  name: string | null;
  /** True when a review report has been bought for this account. */
  reviewed: boolean;
  /** Hard links behind the related-party figure, and inconclusive ones. */
  links: Link[];
  /** Indicators R4 and R2. Display only; null when there is nothing to show. */
  flow: AccountIndicators | null;
}

export interface Board {
  network: Network;
  window: WindowKey;
  /** False when no data source is configured or the configured one could not be read. */
  connected: boolean;
  /** Ranked by external revenue from unclustered payers, then by clustered revenue. */
  rows: BoardRow[];
  /**
   * The row of the account that runs this board, taken out of `rows`: the operator is not
   * ranked. Null when it received nothing in the window or has no account on the network.
   */
  operator: BoardRow | null;
  /** The coverage registry for this network, each entry with its scan boundary. */
  facilitators: Facilitator[];
  /** Null when not connected or when no facilitator is registered for the network. */
  watermark: ConsensusTs | null;
  ruleVersion: string | null;
  intermediaryListVersion: string | null;
}

export interface Counterparty {
  payer: AccountId;
  name: string | null;
  memo: string | null;
  paymentCount: number;
  amount: Money;
  creator: AccountId | null;
  creatorIsSeller: boolean;
  /** The payer's creation transaction, when it could be read. */
  createdTs: ConsensusTs | null;
  /** This payer's first payment to the account in the window. */
  firstSeenTs: ConsensusTs;
  /** Null means no link found. */
  link: Link | null;
  /** Rule R6: the payer cluster this payer is in. Null when it is in none. */
  cluster: CounterpartyCluster | null;
}

export interface CounterpartyCluster {
  /** The account the cluster's payers trace back to. */
  creator: AccountId;
  /** Payer accounts in the cluster. */
  size: number;
  /** Creation steps from this payer up to `creator`; 0 when this payer is `creator`. */
  steps: number;
  /** The creation transaction by `creator` on this payer's path, when there is one. */
  evidenceTs: ConsensusTs | null;
}

export interface ReviewReport {
  id: string;
  publishedTs: ConsensusTs;
  hcsTopic: string;
  hcsSequence: number;
  sha256: string;
  visibility: "public" | "private";
}

export interface AccountView {
  window: WindowKey;
  books: BooksRow;
  name: string | null;
  reviewed: boolean;
  /** Null means not indexed. Never shown as zero. */
  fees: Money | null;
  links: Link[];
  /** Rule R6: clusters among the external payers, largest first. */
  clusters: PayerCluster[];
  /** Indicators R4 and R2. Display only; null when there is nothing to show. */
  flow: AccountIndicators | null;
  counterparties: Counterparty[];
  reports: ReviewReport[];
}

export type AccountResult =
  | { status: "ok"; view: AccountView }
  /** The source is connected and has no x402 activity for the account on that network. */
  | { status: "not_found" }
  | { status: "disconnected" };

/** The current data, or null when there is no source or it cannot be read. Never throws. */
async function load(): Promise<Snapshot | null> {
  try {
    if (process.env.DATABASE_URL) return await readDatabase(process.env.DATABASE_URL);
    if (process.env.F402_SNAPSHOT_URL) return await readSnapshotUrl(process.env.F402_SNAPSHOT_URL);
    if (process.env.F402_SNAPSHOT) return await readSnapshotFile(process.env.F402_SNAPSHOT);
    return null;
  } catch (err) {
    console.error(`data source could not be read: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * When indexing starts on a network: the earliest start of its facilitators. The order form needs
 * only this, so it reads it from the snapshot instead of building the whole board.
 */
export async function getIndexedSince(network: Network): Promise<string | null> {
  const snapshot = await load();
  const facilitators = snapshot?.networks[network]?.facilitators ?? [];
  return facilitators.map((f) => f.indexedSince).sort(compareTs)[0] ?? null;
}

export async function getBoard(network: Network, window: WindowKey): Promise<Board> {
  const snapshot = await load();
  if (!snapshot) return disconnectedBoard(network, window);
  try {
    return boardFromSnapshot(snapshot, network, window, operatorAccount(network));
  } catch (err) {
    console.error(`data source is malformed: ${err instanceof Error ? err.message : String(err)}`);
    return disconnectedBoard(network, window);
  }
}

export async function getAccount(
  network: Network,
  accountId: AccountId,
  window: WindowKey = DEFAULT_WINDOW,
): Promise<AccountResult> {
  const snapshot = await load();
  if (!snapshot) return { status: "disconnected" };
  try {
    const view = accountFromSnapshot(snapshot, network, accountId, window);
    return view ? { status: "ok", view } : { status: "not_found" };
  } catch (err) {
    console.error(`data source is malformed: ${err instanceof Error ? err.message : String(err)}`);
    return { status: "disconnected" };
  }
}

export type NetworkResult =
  | { status: "ok"; model: NetModel; watermark: ConsensusTs | null }
  | { status: "disconnected" };

// One model per snapshot window: the snapshot objects are cached by their sources, so a
// page reload inside their cache time does not build the model again.
const networkCache = new WeakMap<object, NetModel>();

/** Every account paid or paying over x402 in the window, and who paid whom. */
export async function getNetwork(network: Network, window: WindowKey): Promise<NetworkResult> {
  const snapshot = await load();
  if (!snapshot) return { status: "disconnected" };
  try {
    const net = snapshot.networks[network];
    const win = net.windows?.[window];
    if (!win) return { status: "ok", model: networkModel({ accounts: {} }, null), watermark: net.watermark };
    let model = networkCache.get(win);
    if (!model) {
      model = networkModel(win, operatorAccount(network));
      networkCache.set(win, model);
    }
    return { status: "ok", model, watermark: net.watermark };
  } catch (err) {
    console.error(`data source is malformed: ${err instanceof Error ? err.message : String(err)}`);
    return { status: "disconnected" };
  }
}

export function parseNetwork(value: unknown): Network | null {
  return value === "mainnet" || value === "testnet" ? value : null;
}

export function parseWindow(value: unknown): WindowKey | null {
  return value === "hackathon" || value === "7d" || value === "all" ? value : null;
}

export function isAccountId(value: string): boolean {
  return /^\d{1,5}\.\d{1,10}\.\d{1,12}$/.test(value);
}
