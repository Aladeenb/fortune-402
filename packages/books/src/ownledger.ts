import { HBAR } from "@fortune402/shared";
import type { AccountId, AssetId, ConsensusTs, LedgerKind } from "@fortune402/shared";
import { isNetworkAccount, txIdAccount } from "./ids";
import type { MirrorTransaction } from "./mirror";

// The CPA's own books, read from the public record (docs/ARCHITECTURE.md section 10).
// Pure functions: one turns a mirror-node record into the ways it moved one account's
// balance, the other sums ledger entries into a profit-and-loss summary.

/**
 * How a record moved the account:
 * - fee: network fees the account paid because it paid for the transaction, node query
 *   payments included
 * - in:  everything else that credited it
 * - out: everything else that debited it
 */
export type MovePart = "fee" | "in" | "out";

export interface AccountMove {
  consensusTs: ConsensusTs;
  /** Mirror-node form. */
  txId: string;
  asset: AssetId;
  part: MovePart;
  /** Always positive; the part gives the direction. */
  amountRaw: string;
  /** The one other account the amount came from or went to, when the record names exactly one. */
  counterparty: AccountId | null;
  /** True when the account itself paid for the transaction. */
  selfPaid: boolean;
  /** The transaction memo, decoded. */
  memo: string;
}

interface Leg {
  account: AccountId;
  amount: bigint;
}

function decodeMemo(base64: string | undefined): string {
  if (!base64) return "";
  try {
    const binary = atob(base64);
    return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
}

function legsOf(list: ReadonlyArray<{ account: string; amount: number }>): Leg[] {
  return list.map((t) => {
    // A JSON number above 2^53 has already lost precision; refuse rather than round.
    if (!Number.isSafeInteger(t.amount)) throw new Error(`amount ${t.amount} is not a safe integer`);
    return { account: t.account, amount: BigInt(t.amount) };
  });
}

/**
 * The single account on the other side of `amount`. `sign` is the side to look at: -1
 * for the accounts that were debited, +1 for those credited. An account that moved at
 * least `amount` wins; failing that, the only account on that side. Otherwise unknown.
 */
function otherSide(legs: Leg[], account: AccountId, sign: 1 | -1, amount: bigint, skipNetwork: boolean): AccountId | null {
  const side = legs.filter(
    (l) => l.account !== account && (sign === 1 ? l.amount > 0n : l.amount < 0n) && !(skipNetwork && isNetworkAccount(l.account)),
  );
  const big = side.filter((l) => (l.amount < 0n ? -l.amount : l.amount) >= amount);
  if (big.length === 1) return big[0]!.account;
  if (side.length === 1) return side[0]!.account;
  return null;
}

/**
 * Every way one record changed `account`'s balance, per asset. The signed sum of the
 * moves (in minus out minus fee) always equals the account's net change in the record,
 * whatever its result: a failed transaction still charges its payer a fee.
 *
 * When the account paid for the transaction, the fee is what the network charged
 * (`charged_tx_fee`), or everything credited to network accounts when that is more: a
 * record query pays the node a few tinybars on top of the charged fee.
 */
export function accountMoves(record: MirrorTransaction, account: AccountId): AccountMove[] {
  const selfPaid = txIdAccount(record.transaction_id) === account;
  const base = {
    consensusTs: record.consensus_timestamp,
    txId: record.transaction_id,
    selfPaid,
    memo: decodeMemo(record.memo_base64),
  };
  const moves: AccountMove[] = [];

  const hbar = legsOf(record.transfers ?? []);
  const own = hbar.filter((l) => l.account === account).reduce((sum, l) => sum + l.amount, 0n);
  let fee = 0n;
  if (selfPaid) {
    const charged = record.charged_tx_fee ?? 0;
    if (!Number.isSafeInteger(charged) || charged < 0) throw new Error(`charged_tx_fee ${charged} is not a safe integer`);
    const toNetwork = hbar
      .filter((l) => l.account !== account && l.amount > 0n && isNetworkAccount(l.account))
      .reduce((sum, l) => sum + l.amount, 0n);
    fee = toNetwork > BigInt(charged) ? toNetwork : BigInt(charged);
  }
  if (fee > 0n) moves.push({ ...base, asset: HBAR, part: "fee", amountRaw: fee.toString(), counterparty: null });
  const rest = own + fee;
  if (rest > 0n) {
    moves.push({ ...base, asset: HBAR, part: "in", amountRaw: rest.toString(), counterparty: otherSide(hbar, account, -1, rest, false) });
  } else if (rest < 0n) {
    const out = -rest;
    // The fee legs are credits to network accounts as well; when the account paid them, they are not the recipient.
    moves.push({ ...base, asset: HBAR, part: "out", amountRaw: out.toString(), counterparty: otherSide(hbar, account, 1, out, selfPaid) });
  }

  const tokens = new Map<AssetId, Leg[]>();
  for (const t of record.token_transfers ?? []) {
    let legs = tokens.get(t.token_id);
    if (!legs) tokens.set(t.token_id, (legs = []));
    legs.push(...legsOf([t]));
  }
  for (const [asset, legs] of [...tokens].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const net = legs.filter((l) => l.account === account).reduce((sum, l) => sum + l.amount, 0n);
    if (net > 0n) {
      moves.push({ ...base, asset, part: "in", amountRaw: net.toString(), counterparty: otherSide(legs, account, -1, net, false) });
    } else if (net < 0n) {
      moves.push({ ...base, asset, part: "out", amountRaw: (-net).toString(), counterparty: otherSide(legs, account, 1, -net, false) });
    }
  }
  return moves;
}

/** Profit and loss for one asset, from the ledger entries. Every amount is an integer string; sums can be negative. */
export interface LedgerSummary {
  asset: AssetId;
  receipts_raw: string;
  refunds_raw: string;
  /** Receipts minus refunds. */
  revenue_raw: string;
  /** The part of the revenue whose counterparty is one of our own accounts. */
  related_revenue_raw: string;
  /** Revenue minus the related-party part. */
  external_revenue_raw: string;
  fees_raw: string;
  inputs_raw: string;
  /** Fees plus inputs: what the account itself paid to run. */
  costs_raw: string;
  /** Costs that never touched the account (`offledger_input`, `subsidy`). */
  offledger_costs_raw: string;
  capital_raw: string;
  /** Unsolicited transfers kept: received minus handed back (`returned_raw`). */
  unsolicited_raw: string;
  /**
   * Unsolicited transfers handed back: refund entries whose `ts` names an unsolicited entry
   * of the same amount from the same account. Not in `refunds_raw`: no revenue was returned.
   */
  returned_raw: string;
  draws_raw: string;
  /** Revenue minus costs minus off-ledger costs. Capital, unsolicited transfers and draws are not in it. */
  net_raw: string;
  /** The same with related-party revenue left out. */
  external_net_raw: string;
}

/**
 * Sum the entries per asset. `related` is the set of our own accounts: revenue from them
 * is counted, shown apart, and left out of `external_revenue_raw`.
 */
export function ledgerSummary(
  entries: ReadonlyArray<{ kind: LedgerKind; asset: AssetId; amountRaw: string; counterparty: AccountId | null; ts?: ConsensusTs }>,
  related: ReadonlySet<AccountId>,
): LedgerSummary[] {
  type Sums = Record<LedgerKind, bigint> & { related: bigint; returned: bigint };
  // A refund entry's `ts` is the time of the payment it returns. When that payment was
  // booked as unsolicited (no order for it in this database), the refund hands money back
  // and returns no revenue.
  const key = (e: { ts?: ConsensusTs; asset: AssetId; amountRaw: string; counterparty: AccountId | null }) =>
    `${e.ts}|${e.asset}|${e.amountRaw}|${e.counterparty}`;
  const unsolicited = new Map<string, number>();
  for (const e of entries) {
    if (e.kind === "unsolicited" && e.ts) unsolicited.set(key(e), (unsolicited.get(key(e)) ?? 0) + 1);
  }
  const zero = (): Sums => ({
    receipt: 0n,
    refund: 0n,
    input: 0n,
    fees: 0n,
    capital: 0n,
    draw: 0n,
    unsolicited: 0n,
    offledger_input: 0n,
    subsidy: 0n,
    related: 0n,
    returned: 0n,
  });
  const byAsset = new Map<AssetId, Sums>();
  for (const e of entries) {
    if (!/^\d+$/.test(e.amountRaw)) throw new Error(`ledger amount is not a non-negative integer string: ${e.amountRaw}`);
    let s = byAsset.get(e.asset);
    if (!s) byAsset.set(e.asset, (s = zero()));
    if (s[e.kind] === undefined) throw new Error(`unknown ledger kind ${String(e.kind)}`);
    const amount = BigInt(e.amountRaw);
    if (e.kind === "refund" && e.ts && (unsolicited.get(key(e)) ?? 0) > 0) {
      unsolicited.set(key(e), unsolicited.get(key(e))! - 1);
      s.returned += amount;
      continue;
    }
    s[e.kind] += amount;
    if (e.counterparty !== null && related.has(e.counterparty)) {
      if (e.kind === "receipt") s.related += amount;
      if (e.kind === "refund") s.related -= amount;
    }
  }
  return [...byAsset]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([asset, s]) => {
      const revenue = s.receipt - s.refund;
      const costs = s.fees + s.input;
      const offledger = s.offledger_input + s.subsidy;
      return {
        asset,
        receipts_raw: s.receipt.toString(),
        refunds_raw: s.refund.toString(),
        revenue_raw: revenue.toString(),
        related_revenue_raw: s.related.toString(),
        external_revenue_raw: (revenue - s.related).toString(),
        fees_raw: s.fees.toString(),
        inputs_raw: s.input.toString(),
        costs_raw: costs.toString(),
        offledger_costs_raw: offledger.toString(),
        capital_raw: s.capital.toString(),
        unsolicited_raw: (s.unsolicited - s.returned).toString(),
        returned_raw: s.returned.toString(),
        draws_raw: s.draw.toString(),
        net_raw: (revenue - costs - offledger).toString(),
        external_net_raw: (revenue - s.related - costs - offledger).toString(),
      };
    });
}
