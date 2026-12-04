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

/** Hard links come only from account-creation evidence. */
export type HardRule = "R0" | "R1a" | "R1b" | "R1c";
/** Indicators are shown and never move revenue between buckets. */
export type IndicatorRule = "R2" | "R3" | "R4" | "R5";

export interface Link {
  network: Network;
  seller: AccountId;
  payer: AccountId;
  rule: HardRule;
  /** "inconclusive" when the shared creator is on the intermediary list. */
  kind: "related" | "inconclusive";
  evidenceTs: ConsensusTs;
  ruleVersion: string;
}

export interface Indicator {
  rule: IndicatorRule;
  payer: AccountId | null;
  sampleSize: number;
  /** Short neutral description for display. */
  text: string;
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
  /** External payers only: payers with no "related" hard link to this account. */
  payerCount: number;
  /** External payments only. */
  paymentCount: number;
  /** Every payer, related-party ones included. */
  totalPayerCount?: number;
  /** Every payment received, related-party ones included. */
  totalPaymentCount?: number;
  indicators: Indicator[];
  watermark: ConsensusTs;
  ruleVersion: string;
  /** Fewer than three external payers or five external payments. */
  notEnoughHistory: boolean;
}

export const RULE_VERSION = "1";
