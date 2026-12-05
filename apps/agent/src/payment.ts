import { matchSettlement } from "@fortune402/books";
import type { MirrorTransaction } from "@fortune402/books";
import type { AccountId, AssetId, ConsensusTs, Network, Payment } from "@fortune402/shared";

// Payment checks, before and after settlement (docs/ARCHITECTURE.md sections 7 and 8).
// Pure functions: the settler and the mirror node are passed in as data.

export const CAIP2: Record<Network, `${string}:${string}`> = {
  testnet: "hedera:testnet",
  mainnet: "hedera:mainnet",
};

/** A Hedera transaction is valid for at most 180 seconds from its valid-start time. */
export const MAX_VALID_MS = 180_000;

/** What a payment must be: the quote, in the facilitator's terms. */
export interface Expected {
  network: Network;
  asset: AssetId;
  amountRaw: string;
  payTo: AccountId;
  feePayer: AccountId;
}

/** x402 v2 payment requirements for one quote. Direct `cryptoTransfer` only. */
export interface Requirements {
  scheme: "exact";
  network: `${string}:${string}`;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { feePayer: string };
}

export function requirementsFor(expected: Expected): Requirements {
  return {
    scheme: "exact",
    network: CAIP2[expected.network],
    asset: expected.asset,
    amount: expected.amountRaw,
    payTo: expected.payTo,
    maxTimeoutSeconds: MAX_VALID_MS / 1000,
    // No `assetTransferMethod`: the scheme's default is a transfer the payer signs itself.
    // Executor payments are not offered, so every payment carries the payer's signature.
    extra: { feePayer: expected.feePayer },
  };
}

/**
 * "0.0.X@seconds.nanos" (SDK and facilitator form) to "0.0.X-seconds-nanos" (mirror-node
 * form). A value already in mirror form is returned unchanged. Null when it is neither.
 */
export function toMirrorTxId(id: string): string | null {
  const m = /^(\d+\.\d+\.\d+)[@-](\d+)[.-](\d{1,9})$/.exec(id.trim());
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]!.padStart(9, "0")}`;
}

/** When the transaction behind a mirror-form id stops being valid, in epoch milliseconds. */
export function txValidUntilMs(mirrorTxId: string): number {
  const m = /^\d+\.\d+\.\d+-(\d+)-\d+$/.exec(mirrorTxId);
  if (!m) throw new Error(`bad transaction id: ${mirrorTxId}`);
  return Number(m[1]) * 1000 + MAX_VALID_MS;
}

/** A client's signed transfer, decoded before anything is sent to the facilitator. */
export interface InspectedPayment {
  /** Mirror-node form. */
  transactionId: string;
  /** The account in the transaction id: who pays the network fee. */
  txPayer: AccountId;
  /** False when the transaction does anything besides moving HBAR or fungible tokens. */
  onlyTransfers: boolean;
  /** asset -> account -> signed integer string. HBAR is "0.0.0". */
  transfers: Record<AssetId, Record<AccountId, string>>;
}

export type PreCheck = { ok: true; payer: AccountId } | { ok: false; code: PreCheckCode; detail: string };
export type PreCheckCode =
  | "not_a_transfer"
  | "wrong_fee_payer"
  | "wrong_asset"
  | "wrong_recipient"
  | "wrong_amount"
  | "extra_legs";

/**
 * Check a decoded transfer against the quote: the facilitator pays for it, it moves
 * exactly the quoted amount of the quoted asset from one account to `payTo`, and nothing
 * else. Runs before the transaction id is stored and before the facilitator is asked.
 */
export function checkInspected(tx: InspectedPayment, expected: Expected): PreCheck {
  const bad = (code: PreCheckCode, detail: string): PreCheck => ({ ok: false, code, detail });
  if (!tx.onlyTransfers) return bad("not_a_transfer", "the transaction does more than transfer");
  if (tx.txPayer !== expected.feePayer) {
    return bad("wrong_fee_payer", `the transaction is paid for by ${tx.txPayer}, not the facilitator ${expected.feePayer}`);
  }
  const moved = new Map<AssetId, [AccountId, bigint][]>();
  for (const [asset, legs] of Object.entries(tx.transfers)) {
    const nonZero = Object.entries(legs)
      .map(([account, amount]) => [account, BigInt(amount)] as [AccountId, bigint])
      .filter(([, amount]) => amount !== 0n);
    if (nonZero.length > 0) moved.set(asset, nonZero);
  }
  const legs = moved.get(expected.asset);
  if (!legs) return bad("wrong_asset", `the transaction does not move ${expected.asset}`);
  if (moved.size > 1) return bad("extra_legs", "the transaction moves more than one asset");
  const price = BigInt(expected.amountRaw);
  const credit = legs.find(([account]) => account === expected.payTo);
  if (!credit || credit[1] <= 0n) return bad("wrong_recipient", `the transaction does not pay ${expected.payTo}`);
  if (credit[1] !== price) return bad("wrong_amount", `the transaction pays ${credit[1]}, the price is ${price}`);
  if (legs.length !== 2) return bad("extra_legs", `${legs.length} accounts move ${expected.asset}; a payment has two`);
  const debit = legs.find(([account]) => account !== expected.payTo)!;
  if (debit[1] !== -price) return bad("wrong_amount", `the debit is ${debit[1]}, not ${-price}`);
  if (debit[0] === expected.feePayer) return bad("extra_legs", "the facilitator cannot be the payer");
  return { ok: true, payer: debit[0] };
}

export type Verification =
  | {
      ok: true;
      consensusTs: ConsensusTs;
      /** The account on the one remaining debit. Never the facilitator's `payer` field. */
      purchaser: AccountId;
      /** True when the debit was spent by an approved spender (executor), not signed by the purchaser. */
      isApproval: boolean;
      payment: Payment;
    }
  | {
      ok: false;
      /**
       * not_found: no record yet. failed: the transaction reached consensus and failed.
       * mismatch: a settlement, but not this quote. ambiguous: legs that cannot be read as
       * one payment; a person has to look.
       */
      kind: "not_found" | "failed" | "mismatch" | "ambiguous";
      detail: string;
    };

/**
 * Decide whether the mirror-node records under one transaction id are the payment for a
 * quote, with the settlement matcher the indexer uses. An executor settlement has three
 * records; the one that moves the money has `is_approval: true` on the payer's leg.
 */
export function verifyPayment(records: readonly MirrorTransaction[], expected: Expected): Verification {
  if (records.length === 0) return { ok: false, kind: "not_found", detail: "no record under this transaction id" };
  const match = matchSettlement(records, expected.feePayer, expected.network);
  if (!match.ok) {
    if (match.reason === "not_success") return { ok: false, kind: "failed", detail: match.detail };
    if (match.reason === "not_fee_payer") return { ok: false, kind: "mismatch", detail: match.detail };
    return { ok: false, kind: "ambiguous", detail: `${match.code ?? "quarantined"}: ${match.detail}` };
  }
  const p = match.payment;
  if (p.asset !== expected.asset) {
    return { ok: false, kind: "mismatch", detail: `asset is ${p.asset}, the quote is in ${expected.asset}` };
  }
  if (p.payee !== expected.payTo) {
    return { ok: false, kind: "mismatch", detail: `paid to ${p.payee}, not ${expected.payTo}` };
  }
  if (p.amountRaw !== expected.amountRaw) {
    return { ok: false, kind: "mismatch", detail: `amount is ${p.amountRaw}, the price is ${expected.amountRaw}` };
  }
  return { ok: true, consensusTs: p.consensusTs, purchaser: p.payer, isApproval: p.isApproval, payment: p };
}

/**
 * The visibility table of section 7: public only when the subject's own key paid by a
 * direct transfer and the order asked for it. Everything else is private.
 */
export function effectiveVisibility(
  requested: "public" | "private",
  subject: AccountId,
  purchaser: AccountId,
  isApproval: boolean,
): "public" | "private" {
  return requested === "public" && purchaser === subject && !isApproval ? "public" : "private";
}
