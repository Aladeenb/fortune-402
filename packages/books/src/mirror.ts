// The parts of a mirror-node transaction record that the books rely on.
// Shape as returned by GET /api/v1/transactions on a Hedera mirror node.

export interface MirrorTransfer {
  account: string;
  /** Tinybars. Negative is a debit. */
  amount: number;
  is_approval?: boolean;
}

export interface MirrorTokenTransfer {
  token_id: string;
  account: string;
  /** Smallest token unit. Negative is a debit. */
  amount: number;
  is_approval?: boolean;
}

export interface MirrorTransaction {
  consensus_timestamp: string;
  transaction_id: string;
  name: string;
  result: string;
  nonce: number;
  parent_consensus_timestamp?: string | null;
  entity_id?: string | null;
  charged_tx_fee?: number;
  memo_base64?: string;
  transfers?: MirrorTransfer[];
  token_transfers?: MirrorTokenTransfer[];
  nft_transfers?: unknown[];
  [key: string]: unknown;
}
