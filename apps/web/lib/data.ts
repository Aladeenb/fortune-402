// The only door between the pages and the data.
// Today it is backed by fixtures; a later change swaps in a read-only database reader.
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
import { fixtureSource } from "./fixtures";
import { STRESS_SOURCES, type Scenario } from "./fixtures-stress";

export type { Scenario };

export type WindowKey = "hackathon" | "7d" | "all";

export const NETWORKS: readonly Network[] = ["mainnet", "testnet"];
export const WINDOWS: readonly WindowKey[] = ["hackathon", "7d", "all"];
export const DEFAULT_NETWORK: Network = "mainnet";
export const DEFAULT_WINDOW: WindowKey = "hackathon";

/** An amount as the books keep it: integer strings per asset, plus exact USD on mainnet. */
export interface Money {
  raw: Record<AssetId, string>;
  /** Mainnet only; null on testnet. Exact decimal string. */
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
}

/** The board's operator. Listed in its own panel and never in the ranking. */
export interface OperatorDisclosure {
  accountId: AccountId;
  revenue: Money;
  customerCount: number;
  costs: Money;
  ledgerTopic: string;
}

export interface Board {
  network: Network;
  window: WindowKey;
  /** Ranked by external revenue, highest first. The operator is not in here. */
  rows: BoardRow[];
  facilitators: Facilitator[];
  watermark: ConsensusTs;
  ruleVersion: string;
  operator: OperatorDisclosure;
  /** True while the data comes from fixtures. The UI shows a marker. */
  sample: boolean;
}

export interface Counterparty {
  payer: AccountId;
  name: string | null;
  memo: string | null;
  paymentCount: number;
  amount: Money;
  creator: AccountId | null;
  creatorIsSeller: boolean;
  firstSeenTs: ConsensusTs;
  /** Null means no link found. */
  link: Link | null;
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
  fees: Money;
  links: Link[];
  counterparties: Counterparty[];
  reports: ReviewReport[];
  sample: boolean;
}

export interface DataSource {
  getBoard(network: Network, window: WindowKey): Promise<Board>;
  /** Null when the account has no indexed x402 activity on that network. */
  getAccount(network: Network, accountId: AccountId, window?: WindowKey): Promise<AccountView | null>;
}

const source: DataSource = fixtureSource;

export const getBoard: DataSource["getBoard"] = (network, window) => source.getBoard(network, window);
export const getAccount: DataSource["getAccount"] = (network, accountId, window) =>
  source.getAccount(network, accountId, window);

/**
 * Worst-case data sets for layout testing ("?data=worst"). Never on in production unless
 * the server is started with F402_STRESS=1, which is how the production build is checked.
 */
export function stressEnabled(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.F402_STRESS === "1";
}

export const SCENARIOS: readonly Scenario[] = ["demo", "worst", "empty", "one", "many"];

export function parseScenario(value: unknown): Scenario {
  if (!stressEnabled()) return "demo";
  return SCENARIOS.find((s) => s === value) ?? "demo";
}

export function dataFor(scenario: Scenario): DataSource {
  return scenario === "demo" ? source : STRESS_SOURCES[scenario];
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
