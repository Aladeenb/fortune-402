// Reads payments, provenance and the coverage registry from the indexer's Postgres tables
// and computes the books on the server. Read-only: SELECT statements in a read-only
// transaction. Amounts stay integer strings.

import { Pool } from "pg";
import { buildSnapshot, type Snapshot } from "@fortune402/books";
import type { AccountProvenance, Facilitator, Network, Payment } from "@fortune402/shared";

/** A public review report, as the board needs it: enough to mark an account reviewed and link the report. */
export interface PublicReport {
  id: string;
  network: Network;
  subject: string;
  sha256: string;
  hcsTopic: string;
  hcsSequence: number;
  publishedTs: string;
}

/** The books snapshot plus what only the database source knows. */
export type SnapshotWithReports = Snapshot & { publicReports?: PublicReport[] };

const TTL_MS = 15_000;
/** How long a failed read is remembered, so a broken database is not asked on every request. */
const FAILURE_TTL_MS = 3_000;

interface State {
  url: string;
  pool: Pool;
  at: number;
  value: Snapshot | null;
  failedAt: number;
  error: Error | null;
  pending: Promise<Snapshot> | null;
}

// Kept on globalThis so a development reload does not open a second pool.
const store = globalThis as unknown as { __f402db?: State };

function state(url: string): State {
  let s = store.__f402db;
  if (!s || s.url !== url) {
    void s?.pool.end().catch(() => undefined);
    const pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 4_000, statement_timeout: 10_000 });
    // An idle client that loses its connection must not crash the server.
    pool.on("error", () => undefined);
    s = { url, pool, at: 0, value: null, failedAt: 0, error: null, pending: null };
    store.__f402db = s;
  }
  return s;
}

const network = (value: string): Network => {
  if (value === "testnet" || value === "mainnet") return value;
  throw new Error(`unknown network in database: ${value}`);
};

interface PaymentRow {
  network: string;
  consensus_ts: string;
  leg: number;
  tx_id: string;
  fee_payer: string;
  payer: string;
  payee: string;
  asset: string;
  amount_raw: string;
  is_approval: boolean;
}

interface AccountRow {
  network: string;
  account_id: string;
  created_ts: string | null;
  creator: string | null;
  initial_funder: string | null;
  confidence: string;
}

interface FacilitatorRow {
  network: string;
  fee_payer: string;
  name: string;
  indexed_since: string;
  scanned_through: string;
}

async function read(pool: Pool): Promise<Snapshot> {
  const client = await pool.connect();
  try {
    // One consistent view of the three tables.
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const payments = await client.query<PaymentRow>(
      "SELECT network, consensus_ts, leg, tx_id, fee_payer, payer, payee, asset, amount_raw, is_approval FROM payments ORDER BY network, consensus_ts, leg",
    );
    const accounts = await client.query<AccountRow>(
      "SELECT network, account_id, created_ts, creator, initial_funder, confidence FROM accounts",
    );
    const facilitators = await client.query<FacilitatorRow>(
      "SELECT network, fee_payer, name, indexed_since, scanned_through FROM facilitators",
    );
    await client.query("COMMIT");

    const snapshot: SnapshotWithReports = buildSnapshot({
      payments: payments.rows.map(
        (r): Payment => ({
          network: network(r.network),
          consensusTs: r.consensus_ts,
          leg: r.leg,
          txId: r.tx_id,
          feePayer: r.fee_payer,
          payer: r.payer,
          payee: r.payee,
          asset: r.asset,
          amountRaw: r.amount_raw,
          isApproval: r.is_approval,
        }),
      ),
      provenance: accounts.rows.map(
        (r): AccountProvenance => ({
          network: network(r.network),
          accountId: r.account_id,
          createdTs: r.created_ts,
          creator: r.creator,
          initialFunder: r.initial_funder,
          confidence: r.confidence === "confirmed" || r.confidence === "inferred" ? r.confidence : "unknown",
        }),
      ),
      facilitators: facilitators.rows.map(
        (r): Facilitator => ({
          network: network(r.network),
          feePayer: r.fee_payer,
          name: r.name,
          indexedSince: r.indexed_since,
          scannedThrough: r.scanned_through,
        }),
      ),
    });
    // Public review reports live in the agent's tables, in the same database when the agent
    // uses it. A database with only the indexer's tables simply has none.
    const has = await client.query<{ found: string | null }>("SELECT to_regclass('reports')::text AS found");
    if (has.rows[0]?.found) {
      const reports = await client.query<{
        id: string;
        network: string;
        subject: string;
        sha256: string;
        hcs_topic_id: string;
        hcs_sequence: string;
        hcs_consensus_ts: string;
      }>(
        "SELECT id, network, subject, sha256, hcs_topic_id, hcs_sequence, hcs_consensus_ts FROM reports " +
          "WHERE visibility = 'public' AND hcs_topic_id IS NOT NULL AND hcs_sequence IS NOT NULL AND hcs_consensus_ts IS NOT NULL " +
          "ORDER BY created_ms DESC LIMIT 2000",
      );
      snapshot.publicReports = reports.rows.map((r) => ({
        id: r.id,
        network: network(r.network),
        subject: r.subject,
        sha256: r.sha256,
        hcsTopic: r.hcs_topic_id,
        hcsSequence: Number(r.hcs_sequence),
        publishedTs: r.hcs_consensus_ts,
      }));
    }
    return snapshot;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** The books computed from Postgres, at most about 15 seconds old. Throws when it cannot be read. */
export async function readDatabase(url: string): Promise<Snapshot> {
  const s = state(url);
  const now = Date.now();
  if (s.value && now - s.at < TTL_MS) return s.value;
  if (s.error && now - s.failedAt < FAILURE_TTL_MS) throw s.error;
  if (!s.pending) {
    s.pending = read(s.pool)
      .then((value) => {
        s.value = value;
        s.at = Date.now();
        s.error = null;
        return value;
      })
      .catch((err: unknown) => {
        // A stale result is dropped: the page says the source is not connected instead.
        s.value = null;
        s.error = err instanceof Error ? err : new Error(String(err));
        s.failedAt = Date.now();
        throw s.error;
      })
      .finally(() => {
        s.pending = null;
      });
  }
  return s.pending;
}
