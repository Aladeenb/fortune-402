// Paid review reports and the CPA's own ledger (docs/ARCHITECTURE.md sections 7 to 10).
import type { AccountId, AssetId, ConsensusTs, CreationStep, HardRule, IndicatorRule, Network } from "./index";

export type OrderState =
  | "QUOTED"
  | "PAYING"
  | "PAID"
  | "BUILDING"
  | "PUBLISHING"
  | "DELIVERED"
  | "REFUND_DUE"
  | "REFUNDING"
  | "REFUNDED"
  | "EXPIRED";

/** Public only when the subject's own key paid by direct transfer and asked for it. */
export type Visibility = "public" | "private";

export const REPORT_SCHEMA = 1;

/** Per-asset integer totals in the asset's smallest unit. */
export type AssetTotals = Record<AssetId, string>;

export interface EvidenceCounterparty {
  account: AccountId;
  payment_count: number;
  amount_raw: AssetTotals;
  /** True when a hard link of kind "related" joins this payer and the subject. */
  related: boolean;
  /** Rule R6: the creator of the payer cluster this payer is in, or null. */
  cluster: AccountId | null;
  creator: AccountId | null;
  created_ts: ConsensusTs | null;
  first_seen_ts: ConsensusTs;
  last_seen_ts: ConsensusTs;
}

export interface EvidenceLink {
  payer: AccountId;
  rule: HardRule;
  kind: "related" | "inconclusive";
  evidence_ts: ConsensusTs;
  shared_ancestor: AccountId | null;
  path: CreationStep[];
}

export interface EvidenceCluster {
  creator: AccountId;
  payers: AccountId[];
  evidence_ts: ConsensusTs | null;
}

export interface EvidenceIndicator {
  rule: IndicatorRule;
  payer: AccountId | null;
  sample_size: number;
  creator: AccountId | null;
  payer_count: number | null;
}

/**
 * The evidence object and the report body are the same structure (schema 1). It holds
 * account ids and numbers only: no memos, names or URLs, so nothing in it can instruct a
 * model. `note` is the only free text, and it is checked against the rest.
 */
export interface ReportBody {
  report_id: string;
  schema: typeof REPORT_SCHEMA;
  rule_version: string;
  intermediary_list_version: string;
  network: Network;
  subject: AccountId;
  purchaser: AccountId | null;
  window: { start: ConsensusTs; end: ConsensusTs };
  watermark: ConsensusTs;
  /** Null on testnet and whenever no USD figure is given. */
  rate_version: string | null;
  totals: {
    service_receipts: AssetTotals;
    related_party: AssetTotals;
    inputs: AssetTotals;
    network_fees: AssetTotals;
    unclassified_in: AssetTotals;
    unclassified_out: AssetTotals;
  };
  counts: {
    independent_payers: number;
    external_accounts: number;
    external_payments: number;
    total_payers: number;
    total_payments: number;
    not_enough_history: boolean;
  };
  counterparties: EvidenceCounterparty[];
  links: EvidenceLink[];
  clusters: EvidenceCluster[];
  indicators: EvidenceIndicator[];
  coverage: {
    /** Settlements and other account records read for this report. */
    transactions: number;
    /** True when the transaction cap was reached or the account's own records were not read. */
    partial: boolean;
    /** False when only facilitator settlements were read (no fees, no unclassified movements). */
    account_records: boolean;
    facilitators: { fee_payer: AccountId; name: string; indexed_since: ConsensusTs; scanned_through: ConsensusTs }[];
  };
  limits: string[];
  note: string | null;
}

/** A report as stored and served: the body plus the SHA-256 of its canonical form. */
export type Report = ReportBody & { sha256: string };

export const LEDGER_KINDS = [
  "receipt",
  "refund",
  "input",
  "fees",
  "capital",
  "draw",
  "unsolicited",
  "offledger_input",
  "subsidy",
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** One entry in the CPA's own books. `amountRaw` is always positive; the kind gives the sign. */
export interface LedgerEntry {
  network: Network;
  /** Sequence number within the network, from 1. */
  n: number;
  kind: LedgerKind;
  asset: AssetId;
  amountRaw: string;
  /** Exact decimal string; null on testnet. */
  usd: string | null;
  /** Consensus timestamp the entry refers to (the payment, the refund, the fee cutoff). */
  ts: ConsensusTs;
  counterparty: AccountId | null;
  orderId: string | null;
}
