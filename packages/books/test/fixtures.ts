import type { MirrorTransaction, MirrorTransfer, MirrorTokenTransfer } from "../src/mirror";

export const FEE_PAYER = "0.0.7162784";
export const PAYER = "0.0.11339178";
export const PAYEE = "0.0.11334686";

let seq = 0;

/** A record shaped like the live mirror node's, with a facilitator-paid fee by default. */
export function record(over: Partial<MirrorTransaction> = {}): MirrorTransaction {
  seq += 1;
  const start = 1796317376 + seq;
  return {
    consensus_timestamp: `${start + 8}.623638781`,
    transaction_id: `${FEE_PAYER}-${start}-527191045`,
    name: "CRYPTOTRANSFER",
    result: "SUCCESS",
    nonce: 0,
    parent_consensus_timestamp: null,
    entity_id: null,
    charged_tx_fee: 383141,
    transfers: [...feeLegs()],
    token_transfers: [],
    nft_transfers: [],
    ...over,
  };
}

export function feeLegs(payer = FEE_PAYER, fee = 383141): MirrorTransfer[] {
  return [
    { account: "0.0.6", amount: 16000, is_approval: false },
    { account: "0.0.802", amount: fee - 16000, is_approval: false },
    { account: payer, amount: -fee, is_approval: false },
  ];
}

export function hbar(from: string, to: string, amount: number, approval = false): MirrorTransfer[] {
  return [
    { account: to, amount, is_approval: false },
    { account: from, amount: -amount, is_approval: approval },
  ];
}

export function token(
  tokenId: string,
  from: string,
  to: string,
  amount: number,
  approval = false,
): MirrorTokenTransfer[] {
  return [
    { token_id: tokenId, account: to, amount, is_approval: false },
    { token_id: tokenId, account: from, amount: -amount, is_approval: approval },
  ];
}

/** A plain HBAR settlement sponsored by the facilitator. */
export function hbarSettlement(from = PAYER, to = PAYEE, amount = 100000): MirrorTransaction {
  return record({ transfers: [...feeLegs(), ...hbar(from, to, amount)] });
}

/**
 * An executor settlement: three records under one transaction id. The CONTRACTCALL
 * parent carries only fee legs; one child moves the money as an approved spender.
 */
export function executorSettlement(tokenId: string, amount = 250000): MirrorTransaction[] {
  const txId = `${FEE_PAYER}-1796320000-000000001`;
  const parentTs = "1796320008.100000000";
  return [
    record({
      consensus_timestamp: parentTs,
      transaction_id: txId,
      name: "CONTRACTCALL",
      entity_id: "0.0.7300001",
      transfers: feeLegs(),
    }),
    record({
      consensus_timestamp: "1796320008.100000001",
      transaction_id: txId,
      nonce: 1,
      parent_consensus_timestamp: parentTs,
      charged_tx_fee: 0,
      transfers: [],
      token_transfers: token(tokenId, PAYER, PAYEE, amount, true),
    }),
    record({
      consensus_timestamp: "1796320008.100000002",
      transaction_id: txId,
      name: "CONTRACTCALL",
      nonce: 2,
      parent_consensus_timestamp: parentTs,
      charged_tx_fee: 0,
      transfers: [],
    }),
  ];
}
