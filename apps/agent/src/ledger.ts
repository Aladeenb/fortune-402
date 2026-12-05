import { sql } from "drizzle-orm";
import { LEDGER_SIGN, accountMoves, ledgerSummary, nanosToTs, reconcile, tsToNanos } from "@fortune402/books";
import type { AccountMove, MirrorTransaction } from "@fortune402/books";
import { MIRROR_BASE } from "@fortune402/indexer";
import { HBAR } from "@fortune402/shared";
import type { AccountId, AssetId, ConsensusTs, LedgerKind, Network } from "@fortune402/shared";
import type { AgentConfig, NetworkConfig } from "./config";
import { num, rows } from "./db";
import type { Db } from "./db";
import { Crash } from "./faults";
import type { FaultPoint } from "./faults";
import type { BalanceAt, MirrorReader } from "./mirror";

// The CPA's own books, completed from the public record (docs/ARCHITECTURE.md section 10).
//
// Receipts and refunds are booked by the order flow as they happen. Everything else is
// read back from the mirror node: one pass lists the account's own transactions, books
// every one that moved its balance exactly once, sums the fees it paid into one entry per
// UTC hour, and stores the balance the mirror node holds at a fixed cutoff, so that the
// entries up to that cutoff can be compared with it.
//
// Nothing here is remembered from what the agent did. A transfer is a refund only when it
// matches a refund of an order; a credit is a receipt only when it paid an order. What
// matches nothing is booked as `unsolicited` (in) or left unbooked and shown as
// unexplained (out), where it makes the reconciliation fail in plain sight.

const HOUR_NS = 3_600_000_000_000n;
/**
 * The account's records are read up to this far behind the newest transaction the mirror
 * node has, so that a record still on its way into the account listing is never skipped.
 */
const SCAN_MARGIN_NS = 15_000_000_000n;
/** Pages of the account's records read in one pass. */
const MAX_PAGES = 5;
/** Hours of fees looked at in one pass. */
const MAX_FEE_HOURS = 24;
const LEASE_MS = 2 * 60_000;
/**
 * Publishing a fees entry costs a fee. When that fee is all that happened since the last
 * fees entry, it waits for the next entry with something else to report, at most this
 * long. Otherwise the ledger would write one entry an hour, for ever, about itself.
 */
const FEES_TAIL_MAX_NS = 24n * HOUR_NS;
/** A lookup that has not confirmed its payment this long after it was made never will. */
const LOOKUP_SETTLE_MS = 11 * 60_000;

/** Add `eventTs`, `since` and `txId` to what the order flow already books. */
export interface BookInput {
  network: Network;
  kind: LedgerKind;
  asset: AssetId;
  amountRaw: string;
  /** What the entry refers to: the payment, the transfer, the fee cutoff. */
  ts: ConsensusTs;
  counterparty: AccountId | null;
  orderId: string | null;
  idemKey: string;
  /** When the account's balance moved. Null while that is not known yet. */
  eventTs?: ConsensusTs | null;
  /** Fees entries only: where the span starts. */
  since?: ConsensusTs | null;
  txId?: string | null;
}

/**
 * Add one entry to the CPA's own books and return its number. Idempotent on `idemKey`:
 * a repeat returns the number of the entry that is already there and changes nothing.
 * Call inside a transaction.
 */
export async function bookEntry(t: Db, nowMs: number, e: BookInput): Promise<number> {
  // One writer per network at a time, so the sequence has no gaps and no collisions.
  await t.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`f402-ledger-${e.network}`}))`);
  await t.execute(sql`INSERT INTO ledger_entries
    (network, n, kind, asset, amount_raw, usd, ts, counterparty, order_id, idem_key, created_ms, event_ts, since_ts, tx_id)
    SELECT ${e.network}, coalesce(max(n), 0) + 1, ${e.kind}, ${e.asset}, ${e.amountRaw}, NULL, ${e.ts},
      ${e.counterparty}, ${e.orderId}, ${e.idemKey}, ${nowMs}, ${e.eventTs ?? null}, ${e.since ?? null}, ${e.txId ?? null}
    FROM ledger_entries WHERE network = ${e.network}
    ON CONFLICT (idem_key) DO NOTHING`);
  const [row] = await rows<{ n: unknown }>(t, sql`SELECT n FROM ledger_entries WHERE idem_key = ${e.idemKey}`);
  if (!row) throw new Error(`ledger entry ${e.idemKey} was not stored`);
  return Number(row.n);
}

export interface LedgerDeps {
  db: Db;
  config: AgentConfig;
  mirror: (network: Network) => MirrorReader;
  now: () => number;
  log: (message: string) => void;
  fault?: (point: FaultPoint, ref: string) => void | Promise<void>;
  /** Names this process in the lease, so two agents do not read the same records at once. */
  owner: string;
}

interface StateRow {
  network: Network;
  account: string;
  created_ts: string | null;
  scanned_through: string | null;
  fees_cutoff: string | null;
  fees_hour: unknown;
  recon_hour: unknown;
  recon_cutoff: string | null;
  recon_balances: string | null;
  recon_ms: unknown;
}

interface MoveRow {
  consensus_ts: string;
  asset: string;
  part: "fee" | "in" | "out";
  amount_raw: string;
  kind: string;
  counterparty: string | null;
  tx_id: string;
  self_paid: boolean;
  memo: string;
  entry_n: number | null;
  note: string | null;
}

/** The columns of a ledger entry the reconciliation reads. */
export interface EntryView {
  n: number;
  kind: LedgerKind;
  asset: string;
  amount_raw: string;
  counterparty: string | null;
  /** For a refund: the time of the payment it returns. */
  ts: string;
  event_ts: string | null;
}

interface Classified {
  kind: LedgerKind | "unexplained";
  entryN: number | null;
  needsReview: boolean;
  note: string | null;
}

/** Thrown inside a record's transaction to undo it: the record waits for an order that is still settling. */
class Defer extends Error {}

const hourEnd = (hour: bigint): ConsensusTs => nanosToTs(hour * HOUR_NS);
/** The UTC hour a time falls in, counted so that an hour ends on, and includes, its last instant. */
const hourOf = (ts: ConsensusTs): bigint => (tsToNanos(ts) + HOUR_NS - 1n) / HOUR_NS;
const idemKey = (kind: string, network: Network, ts: ConsensusTs, asset: AssetId) =>
  `${kind}:${network}:${ts}${asset === HBAR ? "" : `:${asset}`}`;

export class OwnLedger {
  constructor(private readonly d: LedgerDeps) {}

  private async state(network: Network): Promise<StateRow | null> {
    const [row] = await rows<StateRow>(this.d.db, sql`SELECT * FROM ledger_state WHERE network = ${network}`);
    return row ?? null;
  }

  /** One bounded pass for one network. Safe to repeat, and to run while orders are being paid and refunded. */
  async pass(network: Network): Promise<void> {
    const cfg = this.d.config.networks[network];
    if (!cfg) return;
    const { db, owner } = this.d;
    const now = this.d.now();
    await db.execute(sql`INSERT INTO ledger_state (network, account, updated_ms)
      VALUES (${network}, ${cfg.payTo}, ${now}) ON CONFLICT (network) DO NOTHING`);
    const claimed = await rows<{ network: string }>(
      db,
      sql`UPDATE ledger_state SET lease_owner = ${owner}, lease_until_ms = ${now + LEASE_MS}, updated_ms = ${now}
          WHERE network = ${network} AND (lease_owner IS NULL OR lease_owner = ${owner} OR lease_until_ms < ${now})
          RETURNING network`,
    );
    if (claimed.length === 0) return;
    const release = () =>
      db.execute(sql`UPDATE ledger_state SET lease_owner = NULL, lease_until_ms = NULL
        WHERE network = ${network} AND lease_owner = ${owner}`);
    try {
      await this.run(cfg);
    } catch (err) {
      // A dead process releases nothing; its lease runs out.
      if (!(err instanceof Crash)) await release();
      throw err;
    }
    await release();
  }

  private async run(cfg: NetworkConfig): Promise<void> {
    const { db } = this.d;
    const network = cfg.network;
    const mirror = this.d.mirror(network);
    let st = (await this.state(network))!;
    if (st.account !== cfg.payTo) {
      // The entries on file belong to another account. Mixing two accounts in one ledger would hide both.
      this.d.log(`ledger ${network}: the books on file are for ${st.account}, not ${cfg.payTo}; nothing is read`);
      return;
    }

    if (!st.created_ts || !st.scanned_through) {
      const info = await mirror.getAccount(cfg.payTo);
      if (!info?.createdTs) {
        this.d.log(`ledger ${network}: the mirror node does not know ${cfg.payTo} yet`);
        return;
      }
      // Reading starts just before the account existed, so nothing it ever did is left out.
      const start = nanosToTs(tsToNanos(info.createdTs) - 1n);
      await db.execute(sql`UPDATE ledger_state SET created_ts = ${info.createdTs}, scanned_through = ${start}
        WHERE network = ${network}`);
      st = (await this.state(network))!;
    }
    const created = st.created_ts!;
    let scanned = st.scanned_through!;

    // Read the mirror node's high-water mark first, then the account's records up to a
    // little before it: everything at or before that point is then known to be listed.
    const head = await mirror.latestConsensusTs();
    if (head && tsToNanos(head) - SCAN_MARGIN_NS > tsToNanos(scanned)) {
      const target = nanosToTs(tsToNanos(head) - SCAN_MARGIN_NS);
      const got = await mirror.accountTransactions(cfg.payTo, scanned, target, MAX_PAGES);
      let through = got.through;
      for (const record of got.records) {
        if (tsToNanos(record.consensus_timestamp) <= tsToNanos(scanned)) continue;
        if (!(await this.ingest(cfg, created, record))) {
          // An order is still settling under this transaction. Stop just before it and come back.
          through = nanosToTs(tsToNanos(record.consensus_timestamp) - 1n);
          break;
        }
        await this.d.fault?.("after_ledger_book", record.consensus_timestamp);
      }
      if (tsToNanos(through) > tsToNanos(scanned)) {
        await db.execute(sql`UPDATE ledger_state SET scanned_through = ${through}, updated_ms = ${this.d.now()}
          WHERE network = ${network}`);
        scanned = through;
      }
    }

    await this.retryUnexplained(cfg);
    const asked = await this.bookFees(cfg, created, scanned);
    await this.setCutoff(cfg, scanned, asked);
  }

  // --- one record -----------------------------------------------------------------------

  /** Book everything one record did to the account. False: it has to wait, and nothing was stored. */
  private async ingest(cfg: NetworkConfig, created: ConsensusTs, record: MirrorTransaction): Promise<boolean> {
    const network = cfg.network;
    const moves = accountMoves(record, cfg.payTo);
    if (moves.length === 0) return true;

    // Capital is the funding that created the account: a credit in the very transaction
    // that created it. Only a record within a second of the creation can be that.
    let creation = false;
    const age = tsToNanos(record.consensus_timestamp) - tsToNanos(created);
    if (moves.some((m) => m.part === "in") && age >= 0n && age <= 1_000_000_000n) {
      creation =
        record.consensus_timestamp === created ||
        (await this.d.mirror(network).getTransactionsById(record.transaction_id)).some(
          (r) => r.consensus_timestamp === created,
        );
    }

    try {
      await this.d.db.transaction(async (tx) => {
        const t = tx as unknown as Db;
        for (const m of moves) {
          const seen = await rows<{ x: number }>(
            t,
            sql`SELECT 1 AS x FROM account_moves WHERE network = ${network} AND consensus_ts = ${m.consensusTs}
                AND asset = ${m.asset} AND part = ${m.part}`,
          );
          if (seen.length > 0) continue;
          const c =
            m.part === "fee"
              ? ({ kind: "fees", entryN: null, needsReview: false, note: null } satisfies Classified)
              : m.part === "in"
                ? await this.classifyIn(t, cfg, m, creation)
                : await this.classifyOut(t, cfg, m);
          await t.execute(sql`INSERT INTO account_moves
            (network, consensus_ts, asset, part, amount_raw, kind, counterparty, tx_id, self_paid, memo, entry_n,
             needs_review, note, created_ms)
            VALUES (${network}, ${m.consensusTs}, ${m.asset}, ${m.part}, ${m.amountRaw}, ${c.kind}, ${m.counterparty},
             ${m.txId}, ${m.selfPaid}, ${m.memo.slice(0, 200)}, ${c.entryN}, ${c.needsReview}, ${c.note}, ${this.d.now()})
            ON CONFLICT (network, consensus_ts, asset, part) DO NOTHING`);
          if (c.kind === "unexplained") {
            this.d.log(`ledger ${network}: ${m.amountRaw} of ${m.asset} left the account at ${m.consensusTs} and matches nothing: ${c.note}`);
          }
        }
      });
    } catch (err) {
      if (err instanceof Defer) return false;
      throw err;
    }
    return true;
  }

  /** A credit: the receipt of a paid order, capital, or unsolicited. */
  private async classifyIn(t: Db, cfg: NetworkConfig, m: AccountMove, creation: boolean): Promise<Classified> {
    const network = cfg.network;
    const now = this.d.now();
    // An order stores its transaction id before the facilitator is asked to settle, so a
    // payment that is still being confirmed is always found here. Look for it before
    // looking for the confirmed payment: the order may be confirmed between the two reads.
    const settling = await rows<{ x: number }>(
      t,
      sql`SELECT 1 AS x FROM orders WHERE network = ${network} AND payment_tx_id = ${m.txId}
            AND state = 'PAYING' AND flag IS NULL
          UNION ALL SELECT 1 FROM lookups WHERE network = ${network} AND payment_tx_id = ${m.txId}
            AND state = 'PAYING' AND created_ms > ${now - LOOKUP_SETTLE_MS}`,
    );
    if (settling.length > 0) throw new Defer();

    const [used] = await rows<{ purpose: string; ref: string }>(
      t,
      sql`SELECT purpose, ref FROM used_payments WHERE network = ${network} AND consensus_ts = ${m.consensusTs}`,
    );
    if (used) {
      const [paid] = await rows<{ asset: string; price_raw: string; payer: string | null }>(
        t,
        used.purpose === "lookup"
          ? sql`SELECT asset, price_raw, payer FROM lookups WHERE id = ${used.ref}`
          : sql`SELECT asset, price_raw, purchaser AS payer FROM orders WHERE id = ${used.ref}`,
      );
      if (paid && paid.asset === m.asset) {
        // The order flow booked this receipt when it accepted the payment. Same key: never twice.
        const n = await bookEntry(t, now, {
          network,
          kind: "receipt",
          asset: paid.asset,
          amountRaw: paid.price_raw,
          ts: m.consensusTs,
          counterparty: paid.payer,
          orderId: used.ref,
          idemKey: `receipt:${network}:${m.consensusTs}`,
          eventTs: m.consensusTs,
          txId: m.txId,
        });
        await t.execute(sql`UPDATE ledger_entries SET event_ts = coalesce(event_ts, ${m.consensusTs}),
          tx_id = coalesce(tx_id, ${m.txId}) WHERE network = ${network} AND n = ${n}`);
        const differs = paid.price_raw !== m.amountRaw;
        return {
          kind: "receipt",
          entryN: n,
          needsReview: differs,
          note: differs ? `the account received ${m.amountRaw}, the receipt says ${paid.price_raw}` : null,
        };
      }
    }

    const capital = creation || (m.counterparty !== null && cfg.capitalAccounts.includes(m.counterparty));
    const kind: LedgerKind = capital ? "capital" : "unsolicited";
    const n = await bookEntry(t, now, {
      network,
      kind,
      asset: m.asset,
      amountRaw: m.amountRaw,
      ts: m.consensusTs,
      counterparty: m.counterparty,
      orderId: null,
      idemKey: idemKey(kind, network, m.consensusTs, m.asset),
      eventTs: m.consensusTs,
      txId: m.txId,
    });
    return { kind, entryN: n, needsReview: false, note: null };
  }

  /** A debit: the refund of an order, a paid input, an owner draw, or unexplained. */
  private async classifyOut(
    t: Db,
    cfg: NetworkConfig,
    m: Pick<AccountMove, "consensusTs" | "txId" | "asset" | "amountRaw" | "counterparty" | "selfPaid" | "memo">,
  ): Promise<Classified> {
    const network = cfg.network;
    const now = this.d.now();
    const unexplained = (note: string): Classified => ({ kind: "unexplained", entryN: null, needsReview: true, note });

    // A refund the signer made for an order. The signer writes the payment's consensus
    // time into the memo, and the order holds the refund's transaction id. Either finds
    // the order; the recipient, the asset and the amount must then all be the order's.
    const memoTs = /^f402 refund (\d+\.\d{9})$/.exec(m.memo)?.[1] ?? null;
    const idParts = /^(\d+\.\d+\.\d+)-(\d+)-(\d+)$/.exec(m.txId);
    // The signer gives the id in SDK form, with or without leading zeros in the nanoseconds.
    const sdkIds = idParts ? [`${idParts[1]}@${idParts[2]}.${idParts[3]}`, `${idParts[1]}@${idParts[2]}.${Number(idParts[3])}`] : [];
    const orders = await rows<{
      id: string;
      asset: string;
      price_raw: string;
      refund_amount_raw: string | null;
      purchaser: string | null;
      paid_consensus_ts: string;
    }>(
      t,
      sql`SELECT id, asset, price_raw, refund_amount_raw, purchaser, paid_consensus_ts FROM orders
          WHERE network = ${network} AND state IN ('REFUND_DUE', 'REFUNDING', 'REFUNDED')
            AND paid_consensus_ts IS NOT NULL
            AND (paid_consensus_ts = ${memoTs} OR refund_tx_id = ${sdkIds[0] ?? null} OR refund_tx_id = ${sdkIds[1] ?? null})`,
    );
    const order = orders[0];
    if (order && orders.length === 1 && m.selfPaid) {
      const amount = order.refund_amount_raw ?? order.price_raw;
      if (m.asset !== order.asset || m.amountRaw !== amount || m.counterparty !== order.purchaser) {
        return unexplained(`it names the refund of order ${order.id} but is not ${amount} of ${order.asset} to ${order.purchaser}`);
      }
      // The same key the order flow books the refund under: one refund entry per payment.
      const n = await bookEntry(t, now, {
        network,
        kind: "refund",
        asset: order.asset,
        amountRaw: amount,
        ts: order.paid_consensus_ts,
        counterparty: order.purchaser,
        orderId: order.id,
        idemKey: `refund:${network}:${order.paid_consensus_ts}`,
        eventTs: m.consensusTs,
        txId: m.txId,
      });
      const other = await rows<{ x: number }>(
        t,
        sql`SELECT 1 AS x FROM account_moves WHERE network = ${network} AND entry_n = ${n} AND part = 'out'
            AND consensus_ts <> ${m.consensusTs}`,
      );
      if (other.length > 0) return unexplained(`order ${order.id} was already refunded by another transfer`);
      await t.execute(sql`UPDATE ledger_entries SET event_ts = coalesce(event_ts, ${m.consensusTs}),
        tx_id = coalesce(tx_id, ${m.txId}) WHERE network = ${network} AND n = ${n}`);
      return { kind: "refund", entryN: n, needsReview: false, note: null };
    }

    // A refund the signer made for a payment whose order this database does not hold (it was
    // taken by another instance of the agent, or its database was lost). Only the signer can
    // send a transfer the account pays for, and it refunds only a payment it has checked on
    // the mirror node, so its memo names a real payment. The credit at that time must then
    // be exactly this amount and asset, from the account the refund goes to.
    if (!order && memoTs && m.selfPaid && m.counterparty !== null) {
      const [paid] = await rows<{ entry_n: unknown }>(
        t,
        sql`SELECT entry_n FROM account_moves WHERE network = ${network} AND consensus_ts = ${memoTs}
              AND part = 'in' AND asset = ${m.asset} AND amount_raw = ${m.amountRaw}
              AND counterparty = ${m.counterparty} AND entry_n IS NOT NULL`,
      );
      if (paid) {
        const n = await bookEntry(t, now, {
          network,
          kind: "refund",
          asset: m.asset,
          amountRaw: m.amountRaw,
          ts: memoTs,
          counterparty: m.counterparty,
          orderId: null,
          idemKey: `refund:${network}:${memoTs}`,
          eventTs: m.consensusTs,
          txId: m.txId,
        });
        const other = await rows<{ x: number }>(
          t,
          sql`SELECT 1 AS x FROM account_moves WHERE network = ${network} AND entry_n = ${n} AND part = 'out'
              AND consensus_ts <> ${m.consensusTs}`,
        );
        if (other.length > 0) return unexplained(`the payment at ${memoTs} was already refunded by another transfer`);
        await t.execute(sql`UPDATE ledger_entries SET event_ts = coalesce(event_ts, ${m.consensusTs}),
          tx_id = coalesce(tx_id, ${m.txId}) WHERE network = ${network} AND n = ${n}`);
        return { kind: "refund", entryN: n, needsReview: false, note: null };
      }
    }

    // A payment the signer made to an allowlisted provider: it writes this memo, and only
    // the signer can send a transfer the account pays for.
    const input = m.selfPaid && m.counterparty !== null && /^f402 input \S/.test(m.memo);
    const draw = m.counterparty !== null && cfg.ownerAccounts.includes(m.counterparty);
    if (input || draw) {
      const kind: LedgerKind = input ? "input" : "draw";
      const n = await bookEntry(t, now, {
        network,
        kind,
        asset: m.asset,
        amountRaw: m.amountRaw,
        ts: m.consensusTs,
        counterparty: m.counterparty,
        orderId: null,
        idemKey: idemKey(kind, network, m.consensusTs, m.asset),
        eventTs: m.consensusTs,
        txId: m.txId,
      });
      return { kind, entryN: n, needsReview: false, note: null };
    }
    return unexplained(
      m.counterparty
        ? `a transfer to ${m.counterparty} that is no refund of an order, no input payment and no owner draw`
        : "a transfer out with no single recipient",
    );
  }

  /** Look again at every debit that matched nothing: an order or a setting may explain it now. */
  private async retryUnexplained(cfg: NetworkConfig): Promise<void> {
    const network = cfg.network;
    const open = await rows<MoveRow>(
      this.d.db,
      sql`SELECT * FROM account_moves WHERE network = ${network} AND kind = 'unexplained' AND entry_n IS NULL
          ORDER BY consensus_ts`,
    );
    for (const row of open) {
      await this.d.db.transaction(async (tx) => {
        const t = tx as unknown as Db;
        const c = await this.classifyOut(t, cfg, {
          consensusTs: row.consensus_ts,
          txId: row.tx_id,
          asset: row.asset,
          amountRaw: row.amount_raw,
          counterparty: row.counterparty,
          selfPaid: row.self_paid,
          memo: row.memo,
        });
        if (c.kind === "unexplained") return;
        await t.execute(sql`UPDATE account_moves SET kind = ${c.kind}, entry_n = ${c.entryN}, needs_review = false, note = NULL
          WHERE network = ${network} AND consensus_ts = ${row.consensus_ts} AND asset = ${row.asset} AND part = ${row.part}`);
      });
    }
  }

  // --- fees and the cutoff ---------------------------------------------------------------

  /**
   * One `fees` entry per UTC hour that has fees to book, each up to a stated cutoff: the
   * latest balance snapshot the mirror node holds at or before the end of the hour, so
   * that the books can be compared with a balance at exactly that time. A fee paid after
   * that snapshot, the fee for publishing a ledger entry included, falls into a later
   * hour's entry. An hour with nothing to book gets no entry.
   *
   * Returns the balance it was given for the last hour it asked about, for `setCutoff`.
   */
  private async bookFees(
    cfg: NetworkConfig,
    created: ConsensusTs,
    scanned: ConsensusTs,
  ): Promise<{ hour: bigint; balance: BalanceAt | null } | null> {
    const { db } = this.d;
    const network = cfg.network;
    const mirror = this.d.mirror(network);
    let asked: { hour: bigint; balance: BalanceAt | null } | null = null;
    for (let i = 0; i < MAX_FEE_HOURS; i += 1) {
      const st = (await this.state(network))!;
      const [oldest] = await rows<{ consensus_ts: string }>(
        db,
        sql`SELECT consensus_ts FROM account_moves WHERE network = ${network} AND part = 'fee' AND entry_n IS NULL
            ORDER BY consensus_ts LIMIT 1`,
      );
      if (!oldest) break;
      // The hour the oldest unbooked fee falls in, or the hour after the last one handled.
      let hour = hourOf(oldest.consensus_ts);
      const done = num(st.fees_hour);
      if (done !== null && BigInt(done) + 1n > hour) hour = BigInt(done) + 1n;
      // Only an hour the reading has passed: all of its records are in.
      if (hour * HOUR_NS > tsToNanos(scanned)) break;

      const balance = await mirror.balanceAt(cfg.payTo, hourEnd(hour));
      asked = { hour, balance };
      const since = st.fees_cutoff ?? created;
      const cutoff = balance?.ts ?? null;
      const skip = () => db.execute(sql`UPDATE ledger_state SET fees_hour = ${Number(hour)} WHERE network = ${network}`);
      // No snapshot in this hour that is newer than the last cutoff and holds a fee: nothing to book here.
      if (!cutoff || tsToNanos(cutoff) > hour * HOUR_NS || tsToNanos(cutoff) <= tsToNanos(since) || tsToNanos(oldest.consensus_ts) > tsToNanos(cutoff)) {
        await skip();
        continue;
      }
      // Something other than the ledger's own publishing must have happened since the
      // last fees entry, or the oldest fee must have waited long enough.
      const [other] = await rows<{ x: number }>(
        db,
        sql`SELECT 1 AS x FROM ledger_entries WHERE network = ${network} AND kind NOT IN ('fees', 'offledger_input', 'subsidy')
            AND event_ts > ${since} AND event_ts <= ${cutoff} LIMIT 1`,
      );
      const waited = tsToNanos(cutoff) - tsToNanos(oldest.consensus_ts) >= FEES_TAIL_MAX_NS;
      if (!other && !waited) {
        await skip();
        continue;
      }

      await db.transaction(async (tx) => {
        const t = tx as unknown as Db;
        // Take the ledger lock first, then sum: nothing can be added underneath.
        await t.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`f402-ledger-${network}`}))`);
        const open = await rows<{ amount_raw: string }>(
          t,
          sql`SELECT amount_raw FROM account_moves WHERE network = ${network} AND part = 'fee' AND entry_n IS NULL
              AND consensus_ts <= ${cutoff}`,
        );
        const sum = open.reduce((total, r) => total + BigInt(r.amount_raw), 0n);
        if (sum > 0n) {
          const n = await bookEntry(t, this.d.now(), {
            network,
            kind: "fees",
            asset: HBAR,
            amountRaw: sum.toString(),
            ts: cutoff,
            counterparty: null,
            orderId: null,
            // One entry per UTC hour, whatever happens.
            idemKey: `fees:${network}:${hourEnd(hour)}`,
            eventTs: cutoff,
            since,
          });
          await t.execute(sql`UPDATE account_moves SET entry_n = ${n} WHERE network = ${network} AND part = 'fee'
            AND entry_n IS NULL AND consensus_ts <= ${cutoff}`);
        }
        await t.execute(sql`UPDATE ledger_state SET fees_cutoff = ${cutoff}, fees_hour = ${Number(hour)}
          WHERE network = ${network}`);
      });
    }
    return asked;
  }

  /**
   * Fix the reconciliation cutoff: the latest balance snapshot at or before the end of the
   * last complete hour, once every fee up to it is in an entry. The balance is stored with
   * it; `view` compares the entries with it whenever the ledger is read.
   */
  private async setCutoff(
    cfg: NetworkConfig,
    scanned: ConsensusTs,
    asked: { hour: bigint; balance: BalanceAt | null } | null,
  ): Promise<void> {
    const { db } = this.d;
    const network = cfg.network;
    const st = (await this.state(network))!;
    const hour = tsToNanos(scanned) / HOUR_NS;
    const done = num(st.recon_hour);
    if (done !== null && BigInt(done) >= hour) return;
    const balance = asked && asked.hour === hour ? asked.balance : await this.d.mirror(network).balanceAt(cfg.payTo, hourEnd(hour));
    if (!balance || tsToNanos(balance.ts) > hour * HOUR_NS) return;
    const [open] = await rows<{ x: number }>(
      db,
      sql`SELECT 1 AS x FROM account_moves WHERE network = ${network} AND part = 'fee' AND entry_n IS NULL
          AND consensus_ts <= ${balance.ts} LIMIT 1`,
    );
    if (open || (st.recon_cutoff && tsToNanos(balance.ts) <= tsToNanos(st.recon_cutoff))) {
      // A fee before this snapshot is still waiting for its entry, or the snapshot is not
      // newer: the last cutoff stands. Do not ask again for this hour.
      await db.execute(sql`UPDATE ledger_state SET recon_hour = ${Number(hour)} WHERE network = ${network}`);
      return;
    }
    await db.execute(sql`UPDATE ledger_state SET recon_hour = ${Number(hour)}, recon_cutoff = ${balance.ts},
      recon_balances = ${JSON.stringify(balance.balances)}, recon_ms = ${this.d.now()} WHERE network = ${network}`);
  }

  // --- what the ledger endpoint shows ----------------------------------------------------

  /**
   * The reconciliation and the summary for `GET /ledger`, computed from the entries as
   * they are now against the balance stored at the cutoff.
   */
  async view(cfg: NetworkConfig, entries: ReadonlyArray<EntryView>): Promise<{
    reconciliation: Record<string, unknown>;
    summary: Record<string, unknown>[];
    observed: Set<number>;
  }> {
    const { db } = this.d;
    const network = cfg.network;
    const st = await this.state(network);
    const moves = await rows<MoveRow>(
      db,
      sql`SELECT * FROM account_moves WHERE network = ${network} AND (entry_n IS NULL OR part <> 'fee') ORDER BY consensus_ts`,
    );
    const observed = new Set(moves.filter((m) => m.entry_n !== null).map((m) => Number(m.entry_n)));
    const unexplained = moves
      .filter((m) => m.kind === "unexplained" && m.entry_n === null)
      .map((m) => ({
        consensus_ts: m.consensus_ts,
        asset: m.asset,
        amount_raw: m.amount_raw,
        counterparty: m.counterparty,
        transaction_id: m.tx_id,
        reason: m.note,
        hashscan: `https://hashscan.io/${network}/transaction/${m.consensus_ts}`,
      }));
    const pending = moves.filter((m) => m.part === "fee" && m.entry_n === null);
    const pendingFees = pending.reduce((total, m) => total + BigInt(m.amount_raw), 0n);

    // Booked, but its movement has not been read on the mirror node (yet).
    const scanned = st?.scanned_through ?? null;
    const unobserved = entries
      .filter((e) => LEDGER_SIGN[e.kind] !== 0 && e.kind !== "fees" && !observed.has(e.n))
      .filter((e) => e.event_ts === null || (scanned !== null && tsToNanos(e.event_ts) <= tsToNanos(scanned)))
      .map((e) => e.n);

    const related = new Set(cfg.relatedAccounts);
    const summary = ledgerSummary(
      entries.map((e) => ({ kind: e.kind, asset: e.asset, amountRaw: e.amount_raw, counterparty: e.counterparty, ts: e.ts })),
      related,
    ).map((row) => ({ ...row, pending_fees_raw: row.asset === HBAR ? pendingFees.toString() : "0" }));

    const extras = {
      scanned_through: scanned,
      pending_fees: { asset: HBAR, amount_raw: pendingFees.toString(), transactions: pending.length },
      unexplained,
      unobserved_entries: unobserved,
    };
    if (!st?.recon_cutoff || !st.recon_balances) {
      return {
        reconciliation: {
          status: unexplained.length > 0 ? "mismatch" : "not_run",
          detail:
            unexplained.length > 0
              ? "A transfer out of the account matches nothing in the books. See `unexplained`."
              : "The books have not been compared with the account's balance yet. The first cutoff is the first balance snapshot after the account was created, once a full UTC hour has passed.",
          cutoff: null,
          per_asset: [],
          ...extras,
        },
        summary,
        observed,
      };
    }
    const cutoff = st.recon_cutoff;
    const balances = JSON.parse(st.recon_balances) as Record<AssetId, string>;
    const upTo = entries.filter((e) => e.event_ts !== null && tsToNanos(e.event_ts) <= tsToNanos(cutoff));
    const compared = reconcile(
      upTo.map((e) => ({ kind: e.kind, asset: e.asset, amountRaw: e.amount_raw })),
      balances,
    ).filter((r) => r.asset === HBAR || r.booked !== "0" || r.observed !== "0");
    const agree = compared.every((r) => r.ok);
    const ok = agree && unexplained.length === 0;
    return {
      reconciliation: {
        status: ok ? "ok" : "mismatch",
        detail: ok
          ? "Every entry up to the cutoff adds up to the balance the mirror node holds for the account at the cutoff."
          : agree
            ? "The entries agree with the balance at the cutoff, but a later transfer out of the account matches nothing in the books. See `unexplained`."
            : "The entries up to the cutoff do not add up to the balance the mirror node holds at the cutoff. See `per_asset` and `unexplained`.",
        cutoff,
        per_asset: compared.map((r) => ({
          asset: r.asset,
          booked_raw: r.booked,
          balance_raw: r.observed,
          difference_raw: r.difference,
        })),
        checked_at: st.recon_ms === null ? null : new Date(Number(st.recon_ms)).toISOString(),
        // Anyone can ask the mirror node the same question.
        balance_source: `${MIRROR_BASE[network]}/api/v1/balances?account.id=${cfg.payTo}&timestamp=lte:${cutoff}`,
        ...extras,
      },
      summary,
      observed,
    };
  }
}
