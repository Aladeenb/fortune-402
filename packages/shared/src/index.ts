// Shared contract between the indexer, the books package, the agent and the web app.
// Source of truth for meaning: docs/ARCHITECTURE.md sections 4 to 6.

export type Network = "testnet" | "mainnet";

/** Hedera entity id such as "0.0.1234". */
export type AccountId = string;

/** Consensus timestamp as the mirror node prints it, "seconds.nanos". Kept as a string. */
export type ConsensusTs = string;

/** "0.0.0" is HBAR; any other value is an HTS token id. */
export type AssetId = string;

export const HBAR: AssetId = "0.0.0";

export const USDC: Record<Network, AssetId> = {
  testnet: "0.0.429274",
  mainnet: "0.0.456858",
};

export interface Facilitator {
  network: Network;
  feePayer: AccountId;
  name: string;
  /** Earliest time we index from. */
  indexedSince: ConsensusTs;
  /** Every completed scan moves this forward, even when it finds nothing. */
  scannedThrough: ConsensusTs;
}

export const FACILITATORS: ReadonlyArray<Pick<Facilitator, "network" | "feePayer" | "name">> = [
  { network: "testnet", feePayer: "0.0.7162784", name: "Blocky402" },
  { network: "mainnet", feePayer: "0.0.10571514", name: "Blocky402" },
  { network: "testnet", feePayer: "0.0.9185802", name: "x402.org" },
  { network: "testnet", feePayer: "0.0.9839454", name: "Launa" },
];

/** One settled x402 payment, after normalizing a mirror-node record. */
export interface Payment {
  network: Network;
  consensusTs: ConsensusTs;
  /** Position within the record; almost always 0. */
  leg: number;
  txId: string;
  feePayer: AccountId;
  payer: AccountId;
  payee: AccountId;
  asset: AssetId;
  /** Integer string in the asset's smallest unit. Never a float. */
  amountRaw: string;
  /** True when the payer leg was an approved-spender transfer (executor settlement). */
  isApproval: boolean;
}

export type ProvenanceConfidence = "confirmed" | "inferred" | "unknown";

export interface AccountProvenance {
  network: Network;
  accountId: AccountId;
  createdTs: ConsensusTs | null;
  creator: AccountId | null;
  initialFunder: AccountId | null;
  confidence: ProvenanceConfidence;
}

/** One step of a creation chain: `creator` created `account` at `createdTs`. */
export interface CreationStep {
  account: AccountId;
  creator: AccountId;
  createdTs: ConsensusTs;
}

/**
 * Hard links come only from account-creation evidence.
 *
 * R0, R1a, R1b and R1c look one creation step back. Since rule version 2 the chain rules
 * look up to three steps back and never pass through an intermediary or a system account:
 * R1d the seller is an ancestor of the payer (two or three steps)
 * R1e the payer is an ancestor of the seller (two or three steps)
 * R1f both descend from one account that is not an intermediary
 */
export type HardRule = "R0" | "R1a" | "R1b" | "R1c" | "R1d" | "R1e" | "R1f";
/**
 * Indicators are shown and never move revenue between buckets.
 * R6 (rule version 2): two or more of a seller's external payers trace back to one creating
 * account. They are counted as one independent payer.
 */
export type IndicatorRule = "R2" | "R3" | "R4" | "R5" | "R6";

export interface Link {
  network: Network;
  seller: AccountId;
  payer: AccountId;
  rule: HardRule;
  /** "inconclusive" when the shared creator is on the intermediary list. */
  kind: "related" | "inconclusive";
  evidenceTs: ConsensusTs;
  ruleVersion: string;
  /**
   * Chain rules only: every creation step the link rests on, the payer's side first, each
   * with its creation timestamp. `evidenceTs` is the latest of them.
   */
  path?: CreationStep[];
  /** R1f only: the ancestor both accounts descend from. */
  sharedAncestor?: AccountId;
}

export interface Indicator {
  rule: IndicatorRule;
  payer: AccountId | null;
  sampleSize: number;
  /** Short neutral description for display. */
  text: string;
  /** R6 only: the account the clustered payers trace back to. */
  creator?: AccountId;
  /** R6 only: how many payer accounts are in the cluster. */
  payerCount?: number;
  /** R6 only: a creation transaction behind the cluster, when there is one. */
  evidenceTs?: ConsensusTs | null;
}

export interface BooksRow {
  network: Network;
  accountId: AccountId;
  windowStart: ConsensusTs;
  windowEnd: ConsensusTs;
  /** Per-asset integer totals. Testnet is shown in these units. */
  externalRaw: Record<AssetId, string>;
  relatedRaw: Record<AssetId, string>;
  paidOutRaw: Record<AssetId, string>;
  /** Mainnet only; null on testnet. Exact decimal string. */
  externalUsd: string | null;
  relatedUsd: string | null;
  paidOutUsd: string | null;
  /**
   * External revenue that came from clustered payers (rule R6), per asset. It is part of
   * `externalRaw`, not on top of it. Absent in rows computed before rule version 2.
   */
  clusteredRaw?: Record<AssetId, string>;
  /**
   * Independent payers: external payers (no "related" hard link to this account), with
   * each payer cluster counted as one.
   */
  payerCount: number;
  /** External payer accounts before each cluster is counted as one. */
  externalAccountCount?: number;
  /** External payments only. */
  paymentCount: number;
  /** Every payer, related-party ones included. */
  totalPayerCount?: number;
  /** Every payment received, related-party ones included. */
  totalPaymentCount?: number;
  indicators: Indicator[];
  watermark: ConsensusTs;
  ruleVersion: string;
  /** Fewer than three independent payers (a cluster counts as one) or five external payments. */
  notEnoughHistory: boolean;
}

export const RULE_VERSION = "2";

export * from "./report";
