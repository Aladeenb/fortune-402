import { HBAR } from "@fortune402/shared";
import type { AccountId, AssetId, Network, Payment } from "@fortune402/shared";
import { isNetworkAccount, txIdAccount } from "./ids";
import type { MirrorTransaction } from "./mirror";

/**
 * Why a record is not a payment.
 * - not_success: the record's result is not SUCCESS.
 * - not_fee_payer: the facilitator did not pay for it (someone sent a transfer to the fee payer).
 * - quarantined: paid for by the facilitator, but the legs are not one clean debit and credit.
 */
export type RejectionReason = "not_success" | "not_fee_payer" | "quarantined";

export type QuarantineCode =
  | "no_legs"
  | "legs_not_one_debit_one_credit"
  | "nft_transfer"
  | "unsafe_amount"
  | "mixed_transaction_ids"
  | "no_records"
  | "more_than_one_payment";

export interface Rejection {
  ok: false;
  reason: RejectionReason;
  /** Set when reason is "quarantined". */
  code?: QuarantineCode;
  detail: string;
}

export type NormalizeResult = { ok: true; payments: Payment[] } | Rejection;
export type MatchResult = { ok: true; payment: Payment } | Rejection;

interface Leg {
  account: AccountId;
  amount: bigint;
  isApproval: boolean;
}

function reject(reason: RejectionReason, detail: string, code?: QuarantineCode): Rejection {
  return code ? { ok: false, reason, code, detail } : { ok: false, reason, detail };
}

/**
 * Turn ONE mirror-node record into payments. This is what the indexer runs on every
 * record of a fee-payer listing. A record yields one payment per asset (leg 0, 1, ...);
 * in practice that is a single payment.
 */
export function normalizeRecord(
  record: MirrorTransaction,
  feePayer: AccountId,
  network: Network,
): NormalizeResult {
  if (record.result !== "SUCCESS") {
    return reject("not_success", `result is ${record.result}`);
  }
  const txPayer = txIdAccount(record.transaction_id);
  if (txPayer !== feePayer) {
    return reject("not_fee_payer", `transaction was paid for by ${txPayer}, not ${feePayer}`);
  }
  if ((record.nft_transfers?.length ?? 0) > 0) {
    return reject("quarantined", "record moves an NFT", "nft_transfer");
  }

  const byAsset = new Map<AssetId, Leg[]>();
  const all = [
    ...(record.transfers ?? []).map((t) => ({ ...t, asset: HBAR })),
    ...(record.token_transfers ?? []).map((t) => ({ ...t, asset: t.token_id })),
  ];
  for (const t of all) {
    // A JSON number above 2^53 has already lost precision; refuse rather than round.
    if (!Number.isSafeInteger(t.amount)) {
      return reject("quarantined", `amount ${t.amount} is not a safe integer`, "unsafe_amount");
    }
    if (t.account === feePayer || isNetworkAccount(t.account)) continue;
    let legs = byAsset.get(t.asset);
    if (!legs) byAsset.set(t.asset, (legs = []));
    legs.push({ account: t.account, amount: BigInt(t.amount), isApproval: t.is_approval === true });
  }

  if (byAsset.size === 0) {
    return reject("quarantined", "no legs left after dropping fee legs", "no_legs");
  }

  const payments: Payment[] = [];
  for (const [asset, legs] of byAsset) {
    const debits = legs.filter((l) => l.amount < 0n);
    const credits = legs.filter((l) => l.amount > 0n);
    const debit = debits[0];
    const credit = credits[0];
    if (
      legs.length !== 2 ||
      debits.length !== 1 ||
      credits.length !== 1 ||
      !debit ||
      !credit ||
      -debit.amount !== credit.amount ||
      debit.account === credit.account
    ) {
      return reject(
        "quarantined",
        `asset ${asset}: ${debits.length} debit(s) and ${credits.length} credit(s) among ${legs.length} leg(s)`,
        "legs_not_one_debit_one_credit",
      );
    }
    payments.push({
      network,
      consensusTs: record.consensus_timestamp,
      leg: payments.length,
      txId: record.transaction_id,
      feePayer,
      payer: debit.account,
      payee: credit.account,
      asset,
      amountRaw: credit.amount.toString(),
      isApproval: debit.isApproval,
    });
  }
  return { ok: true, payments };
}

/**
 * Decide whether the record(s) behind one transaction id are exactly one settled payment.
 *
 * Accepts a single record, or every record that shares the transaction id. An executor
 * settlement has three: a CONTRACTCALL parent that carries only fee legs, and child
 * records (nonce above 0), one of which moves the money with `is_approval: true` on the
 * payer's leg. Records left with no legs are ignored when there are several; anything
 * else that is not exactly one payment is quarantined.
 */
export function matchSettlement(
  records: MirrorTransaction | readonly MirrorTransaction[],
  feePayer: AccountId,
  network: Network,
): MatchResult {
  const list: readonly MirrorTransaction[] = Array.isArray(records)
    ? (records as readonly MirrorTransaction[])
    : [records as MirrorTransaction];
  const first = list[0];
  if (!first) return reject("quarantined", "no records", "no_records");
  if (list.some((r) => r.transaction_id !== first.transaction_id)) {
    return reject("quarantined", "records belong to different transaction ids", "mixed_transaction_ids");
  }
  const failed = list.find((r) => r.result !== "SUCCESS");
  if (failed) {
    return reject("not_success", `record ${failed.consensus_timestamp} has result ${failed.result}`);
  }

  const payments: Payment[] = [];
  for (const record of list) {
    const res = normalizeRecord(record, feePayer, network);
    if (res.ok) payments.push(...res.payments);
    else if (res.reason === "quarantined" && res.code === "no_legs" && list.length > 1) continue;
    else return res;
  }
  const payment = payments[0];
  if (!payment) {
    return reject("quarantined", "no record carries a payment", "no_legs");
  }
  if (payments.length > 1) {
    return reject("quarantined", `${payments.length} payments under one transaction id`, "more_than_one_payment");
  }
  return { ok: true, payment };
}
