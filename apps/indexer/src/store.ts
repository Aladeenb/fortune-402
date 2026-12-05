import { and, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import { normalizeRecord, txIdAccount } from "@fortune402/books";
import type { MirrorTransaction } from "@fortune402/books";
import type { AccountId, AccountProvenance, ConsensusTs, Facilitator, Network, Payment } from "@fortune402/shared";
import type { Db } from "./db/index";
import { accounts, facilitators, payments, transactions } from "./db/schema";

export interface PageCounts {
  records: number;
  payments: number;
  quarantined: number;
  notSuccess: number;
  notFeePayer: number;
}

export const emptyCounts = (): PageCounts => ({
  records: 0,
  payments: 0,
  quarantined: 0,
  notSuccess: 0,
  notFeePayer: 0,
});

/** Create the facilitator row if it is missing. An existing row is left alone. */
export async function ensureFacilitator(
  db: Db,
  f: Pick<Facilitator, "network" | "feePayer" | "name" | "indexedSince">,
): Promise<Facilitator> {
  await db
    .insert(facilitators)
    .values({ ...f, scannedThrough: f.indexedSince })
    .onConflictDoNothing();
  const row = await getFacilitator(db, f.network, f.feePayer);
  if (!row) throw new Error(`facilitator ${f.network} ${f.feePayer} could not be created`);
  return row;
}

export async function getFacilitator(db: Db, network: Network, feePayer: AccountId): Promise<Facilitator | null> {
  const rows = await db
    .select()
    .from(facilitators)
    .where(and(eq(facilitators.network, network), eq(facilitators.feePayer, feePayer)));
  const r = rows[0];
  if (!r) return null;
  return {
    network: r.network as Network,
    feePayer: r.feePayer,
    name: r.name,
    indexedSince: r.indexedSince,
    scannedThrough: r.scannedThrough,
  };
}

export async function listFacilitators(db: Db, network?: Network): Promise<Facilitator[]> {
  const rows = await db
    .select()
    .from(facilitators)
    .where(network ? eq(facilitators.network, network) : undefined);
  return rows.map((r) => ({
    network: r.network as Network,
    feePayer: r.feePayer,
    name: r.name,
    indexedSince: r.indexedSince,
    scannedThrough: r.scannedThrough,
  }));
}

/** Move the scan boundary. It only ever moves forward. */
export async function advanceScannedThrough(
  db: Db,
  network: Network,
  feePayer: AccountId,
  through: ConsensusTs,
): Promise<void> {
  await db
    .update(facilitators)
    .set({ scannedThrough: through, updatedAt: sql`now()` })
    .where(
      and(
        eq(facilitators.network, network),
        eq(facilitators.feePayer, feePayer),
        sql`${facilitators.scannedThrough} < ${through}`,
      ),
    );
}

/** Widen the indexed range backwards after an earlier range has been scanned completely. */
export async function lowerIndexedSince(
  db: Db,
  network: Network,
  feePayer: AccountId,
  since: ConsensusTs,
): Promise<void> {
  await db
    .update(facilitators)
    .set({ indexedSince: since })
    .where(
      and(
        eq(facilitators.network, network),
        eq(facilitators.feePayer, feePayer),
        sql`${facilitators.indexedSince} > ${since}`,
      ),
    );
}

/** The oldest scan boundary across a network's facilitators, or null when there are none. */
export async function watermark(db: Db, network: Network): Promise<ConsensusTs | null> {
  const rows = await db
    .select({ w: sql<string | null>`min(${facilitators.scannedThrough})` })
    .from(facilitators)
    .where(eq(facilitators.network, network));
  return rows[0]?.w ?? null;
}

/**
 * Store one page of a fee-payer listing: every raw record with its classification, and
 * the payments made from the records that qualify. Safe to run any number of times with
 * the same records. Call it inside a database transaction.
 */
export async function upsertRecords(
  db: Db,
  network: Network,
  feePayer: AccountId,
  records: readonly MirrorTransaction[],
): Promise<PageCounts> {
  const counts = emptyCounts();
  // A page never repeats a consensus timestamp, but one statement must not touch a row twice.
  const unique = [...new Map(records.map((r) => [r.consensus_timestamp, r])).values()];
  if (unique.length === 0) return counts;

  const txRows: (typeof transactions.$inferInsert)[] = [];
  const paymentRows: Payment[] = [];
  const legsByTs = new Map<ConsensusTs, number>();

  for (const record of unique) {
    const res = normalizeRecord(record, feePayer, network);
    counts.records += 1;
    if (res.ok) {
      counts.payments += res.payments.length;
      paymentRows.push(...res.payments);
      legsByTs.set(record.consensus_timestamp, res.payments.length);
    } else {
      legsByTs.set(record.consensus_timestamp, 0);
      if (res.reason === "quarantined") counts.quarantined += 1;
      else if (res.reason === "not_success") counts.notSuccess += 1;
      else counts.notFeePayer += 1;
    }
    txRows.push({
      network,
      consensusTs: record.consensus_timestamp,
      feePayer,
      txId: record.transaction_id,
      txPayer: txIdAccount(record.transaction_id),
      name: record.name,
      result: record.result,
      nonce: record.nonce,
      parentConsensusTs: record.parent_consensus_timestamp ?? null,
      status: res.ok ? "payment" : res.reason,
      reasonCode: res.ok ? null : (res.code ?? null),
      detail: res.ok ? null : res.detail,
      raw: record,
    });
  }

  // A record can show up in two facilitators' listings. The listing of the facilitator
  // that paid for it is the one that may call it a payment; the other must not undo that.
  await db
    .insert(transactions)
    .values(txRows)
    .onConflictDoUpdate({
      target: [transactions.network, transactions.consensusTs],
      set: {
        feePayer: sql`excluded.fee_payer`,
        txId: sql`excluded.tx_id`,
        txPayer: sql`excluded.tx_payer`,
        name: sql`excluded.name`,
        result: sql`excluded.result`,
        nonce: sql`excluded.nonce`,
        parentConsensusTs: sql`excluded.parent_consensus_ts`,
        status: sql`excluded.status`,
        reasonCode: sql`excluded.reason_code`,
        detail: sql`excluded.detail`,
        raw: sql`excluded.raw`,
      },
      setWhere: sql`excluded.status = 'payment' OR ${transactions.status} <> 'payment' OR ${transactions.feePayer} = excluded.fee_payer`,
    });

  // Remove payment legs this facilitator's reading no longer produces (a rule change, or
  // a record that turned out not to be a payment), then write the current ones.
  // One statement for the whole page: a round trip per record is slow on a remote database.
  const stale = sql.join(
    [...legsByTs].map(([ts, legs]) => sql`(${ts}::text, ${legs}::int)`),
    sql`, `,
  );
  await db.execute(sql`
    DELETE FROM payments p USING (VALUES ${stale}) AS v(consensus_ts, legs)
    WHERE p.network = ${network} AND p.fee_payer = ${feePayer}
      AND p.consensus_ts = v.consensus_ts AND p.leg >= v.legs`);
  if (paymentRows.length > 0) {
    await db
      .insert(payments)
      .values(paymentRows)
      .onConflictDoUpdate({
        target: [payments.network, payments.consensusTs, payments.leg],
        set: {
          txId: sql`excluded.tx_id`,
          feePayer: sql`excluded.fee_payer`,
          payer: sql`excluded.payer`,
          payee: sql`excluded.payee`,
          asset: sql`excluded.asset`,
          amountRaw: sql`excluded.amount_raw`,
          isApproval: sql`excluded.is_approval`,
        },
      });
  }
  return counts;
}

export interface StoredCounts {
  records: number;
  payments: number;
  quarantined: number;
  notSuccess: number;
  notFeePayer: number;
  distinctPayees: number;
  distinctPayers: number;
}

/** What the database holds for one facilitator, optionally limited to (since, until]. */
export async function storedCounts(
  db: Db,
  network: Network,
  feePayer: AccountId,
  range: { since?: ConsensusTs; until?: ConsensusTs } = {},
): Promise<StoredCounts> {
  const txWhere = and(
    eq(transactions.network, network),
    eq(transactions.feePayer, feePayer),
    range.since ? gt(transactions.consensusTs, range.since) : undefined,
    range.until ? lte(transactions.consensusTs, range.until) : undefined,
  );
  const byStatus = await db
    .select({ status: transactions.status, n: sql<number>`count(*)::int` })
    .from(transactions)
    .where(txWhere)
    .groupBy(transactions.status);
  const n = (status: string) => byStatus.find((r) => r.status === status)?.n ?? 0;

  const pay = await db
    .select({
      n: sql<number>`count(*)::int`,
      payees: sql<number>`count(distinct ${payments.payee})::int`,
      payers: sql<number>`count(distinct ${payments.payer})::int`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.network, network),
        eq(payments.feePayer, feePayer),
        range.since ? gt(payments.consensusTs, range.since) : undefined,
        range.until ? lte(payments.consensusTs, range.until) : undefined,
      ),
    );

  return {
    records: byStatus.reduce((sum, r) => sum + r.n, 0),
    payments: pay[0]?.n ?? 0,
    quarantined: n("quarantined"),
    notSuccess: n("not_success"),
    notFeePayer: n("not_fee_payer"),
    distinctPayees: pay[0]?.payees ?? 0,
    distinctPayers: pay[0]?.payers ?? 0,
  };
}

export async function listPayments(
  db: Db,
  network: Network,
  range: { since?: ConsensusTs; until?: ConsensusTs } = {},
): Promise<Payment[]> {
  const rows = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.network, network),
        range.since ? gt(payments.consensusTs, range.since) : undefined,
        range.until ? lte(payments.consensusTs, range.until) : undefined,
      ),
    )
    .orderBy(payments.consensusTs, payments.leg);
  return rows.map((r) => ({ ...r, network: r.network as Network }));
}

export async function upsertProvenance(db: Db, p: AccountProvenance): Promise<void> {
  await db
    .insert(accounts)
    .values(p)
    .onConflictDoUpdate({
      target: [accounts.network, accounts.accountId],
      set: {
        createdTs: sql`excluded.created_ts`,
        creator: sql`excluded.creator`,
        initialFunder: sql`excluded.initial_funder`,
        confidence: sql`excluded.confidence`,
        resolvedAt: sql`now()`,
      },
    });
}

export async function listProvenance(
  db: Db,
  network: Network,
  accountIds?: readonly AccountId[],
): Promise<AccountProvenance[]> {
  if (accountIds && accountIds.length === 0) return [];
  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.network, network), accountIds ? inArray(accounts.accountId, [...accountIds]) : undefined));
  return rows.map((r) => ({
    network: r.network as Network,
    accountId: r.accountId,
    createdTs: r.createdTs,
    creator: r.creator,
    initialFunder: r.initialFunder,
    confidence: r.confidence as AccountProvenance["confidence"],
  }));
}

/** Every account that paid or was paid on the network. */
export async function paymentAccounts(db: Db, network: Network): Promise<AccountId[]> {
  const res = await db.execute(sql`
    SELECT payer AS id FROM payments WHERE network = ${network}
    UNION
    SELECT payee AS id FROM payments WHERE network = ${network}
    ORDER BY id
  `);
  return (res as unknown as { rows: { id: string }[] }).rows.map((r) => r.id);
}

/** Payers and payees that have no provenance row yet. */
export async function accountsWithoutProvenance(db: Db, network: Network, limit = 200): Promise<AccountId[]> {
  const res = await db.execute(sql`
    SELECT a.id FROM (
      SELECT payer AS id FROM payments WHERE network = ${network}
      UNION
      SELECT payee AS id FROM payments WHERE network = ${network}
    ) a
    LEFT JOIN accounts acc ON acc.network = ${network} AND acc.account_id = a.id
    WHERE acc.account_id IS NULL
    ORDER BY a.id
    LIMIT ${limit}
  `);
  const rows = (res as unknown as { rows: { id: string }[] }).rows;
  return rows.map((r) => r.id);
}
