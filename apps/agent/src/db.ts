import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { openDb as openIndexerDb } from "@fortune402/indexer";
import type { Db, OpenDb, OpenDbOptions } from "@fortune402/indexer";

// The agent's tables live in the same database as the indexer's, which it reads payments
// and account provenance from. `openDb` is the indexer's (Postgres with a URL, embedded
// PGlite without), followed by the agent's own idempotent migration.
//
// Times are epoch milliseconds in bigint columns so that tests can drive the clock.

export type { Db, OpenDb };

export async function openDb(options: OpenDbOptions = {}): Promise<OpenDb> {
  const opened = await openIndexerDb(options);
  await migrateAgent(opened.db);
  return opened;
}

/** Idempotent. Additive: touches none of the indexer's tables. */
export async function migrateAgent(db: Db): Promise<void> {
  const statements = [
    sql`CREATE TABLE IF NOT EXISTS orders (
      id text PRIMARY KEY,
      network text NOT NULL,
      subject text NOT NULL,
      window_start text NOT NULL,
      window_end text NOT NULL,
      rule_version text NOT NULL,
      visibility_requested text NOT NULL,
      visibility text,
      secret_hash text NOT NULL,
      body_hash text NOT NULL,
      asset text NOT NULL,
      price_raw text NOT NULL CHECK (price_raw ~ '^[0-9]+$'),
      pay_to text NOT NULL,
      fee_payer text NOT NULL,
      state text NOT NULL,
      created_ms bigint NOT NULL,
      expires_ms bigint NOT NULL,
      updated_ms bigint NOT NULL,
      payment_tx_id text,
      payment_valid_until_ms bigint,
      paid_consensus_ts text,
      purchaser text,
      is_approval boolean,
      paid_ms bigint,
      report_id text,
      refund_tx_id text,
      refund_amount_raw text,
      refund_prepared_ms bigint,
      refund_submitted_ms bigint,
      flag text,
      error text
    )`,
    // One settled payment pays for exactly one order.
    sql`CREATE UNIQUE INDEX IF NOT EXISTS orders_paid_consensus_ts_uq
      ON orders (network, paid_consensus_ts) WHERE paid_consensus_ts IS NOT NULL`,
    // One signed transfer can be in flight for one order only.
    sql`CREATE UNIQUE INDEX IF NOT EXISTS orders_payment_tx_id_uq
      ON orders (network, payment_tx_id) WHERE payment_tx_id IS NOT NULL`,
    sql`CREATE INDEX IF NOT EXISTS orders_state_idx ON orders (network, state)`,
    // Every payment the agent has accepted, for an order or a lookup, keyed as everywhere
    // else on (network, consensus_ts). A second use of the same payment cannot be inserted.
    sql`CREATE TABLE IF NOT EXISTS used_payments (
      network text NOT NULL,
      consensus_ts text NOT NULL,
      tx_id text NOT NULL,
      purpose text NOT NULL,
      ref text NOT NULL,
      PRIMARY KEY (network, consensus_ts)
    )`,
    sql`CREATE TABLE IF NOT EXISTS jobs (
      order_id text PRIMARY KEY,
      network text NOT NULL,
      state text NOT NULL,
      lease_owner text,
      lease_until_ms bigint,
      attempts integer NOT NULL DEFAULT 0,
      last_error text,
      created_ms bigint NOT NULL,
      updated_ms bigint NOT NULL
    )`,
    sql`CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs (network, state, created_ms)`,
    sql`CREATE TABLE IF NOT EXISTS reports (
      id text PRIMARY KEY,
      order_id text NOT NULL UNIQUE,
      network text NOT NULL,
      subject text NOT NULL,
      purchaser text,
      window_start text NOT NULL,
      window_end text NOT NULL,
      rule_version text NOT NULL,
      visibility text NOT NULL,
      body text NOT NULL,
      sha256 text NOT NULL,
      hcs_topic_id text,
      hcs_sequence text,
      hcs_consensus_ts text,
      hcs_tx_id text,
      created_ms bigint NOT NULL
    )`,
    sql`CREATE INDEX IF NOT EXISTS reports_subject_idx
      ON reports (network, subject, window_start, window_end, rule_version, visibility)`,
    sql`CREATE TABLE IF NOT EXISTS ledger_entries (
      network text NOT NULL,
      n integer NOT NULL,
      kind text NOT NULL,
      asset text NOT NULL,
      amount_raw text NOT NULL CHECK (amount_raw ~ '^[0-9]+$'),
      usd text,
      ts text NOT NULL,
      counterparty text,
      order_id text,
      idem_key text NOT NULL UNIQUE,
      hcs_topic_id text,
      hcs_sequence text,
      hcs_consensus_ts text,
      hcs_tx_id text,
      created_ms bigint NOT NULL,
      PRIMARY KEY (network, n)
    )`,
    sql`CREATE TABLE IF NOT EXISTS lookups (
      id text PRIMARY KEY,
      network text NOT NULL,
      account text NOT NULL,
      asset text NOT NULL,
      price_raw text NOT NULL,
      pay_to text NOT NULL,
      fee_payer text NOT NULL,
      payment_tx_id text NOT NULL,
      payment_valid_until_ms bigint NOT NULL,
      state text NOT NULL,
      paid_consensus_ts text,
      payer text,
      error text,
      created_ms bigint NOT NULL,
      UNIQUE (network, payment_tx_id)
    )`,
    // The ledger read from the public record (ledger.ts). `event_ts` is the consensus
    // time at which the entry moved the account's balance: the payment for a receipt, the
    // refund transfer for a refund, the cutoff for a fees entry. `since_ts` is where a
    // fees entry's span starts.
    sql`ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS event_ts text`,
    sql`ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS since_ts text`,
    sql`ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS tx_id text`,
    // A receipt is booked with the consensus time of its payment.
    sql`UPDATE ledger_entries SET event_ts = ts WHERE event_ts IS NULL AND kind = 'receipt'`,
    // Every way a mirror-node record moved the CPA account, once, keyed as everywhere on
    // (network, consensus_ts). `part` is fee, in or out; `kind` is the ledger kind it was
    // classified as, or 'unexplained'. `entry_n` is the ledger entry it is booked under.
    sql`CREATE TABLE IF NOT EXISTS account_moves (
      network text NOT NULL,
      consensus_ts text NOT NULL,
      asset text NOT NULL,
      part text NOT NULL,
      amount_raw text NOT NULL CHECK (amount_raw ~ '^[0-9]+$'),
      kind text NOT NULL,
      counterparty text,
      tx_id text NOT NULL,
      self_paid boolean NOT NULL,
      memo text NOT NULL DEFAULT '',
      entry_n integer,
      needs_review boolean NOT NULL DEFAULT false,
      note text,
      created_ms bigint NOT NULL,
      PRIMARY KEY (network, consensus_ts, asset, part)
    )`,
    sql`CREATE INDEX IF NOT EXISTS account_moves_open_idx ON account_moves (network, part, entry_n)`,
    // One row per network: how far the account's records have been read, the last fees
    // cutoff, and the balance the mirror node gave at the reconciliation cutoff.
    sql`CREATE TABLE IF NOT EXISTS ledger_state (
      network text PRIMARY KEY,
      account text NOT NULL,
      created_ts text,
      scanned_through text,
      fees_cutoff text,
      fees_hour bigint,
      recon_hour bigint,
      recon_cutoff text,
      recon_balances text,
      recon_ms bigint,
      lease_owner text,
      lease_until_ms bigint,
      updated_ms bigint NOT NULL
    )`,
  ];
  for (const statement of statements) await db.execute(statement);
}

/** Run a statement and return its rows, on Postgres and PGlite alike. */
export async function rows<T>(db: Db, statement: SQL): Promise<T[]> {
  const res = await db.execute(statement);
  return (res as unknown as { rows: T[] }).rows;
}

/** bigint columns come back as a string from `pg` and as a number or bigint from PGlite. */
export function num(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}
