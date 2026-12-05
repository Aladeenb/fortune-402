import { sql } from "drizzle-orm";
import { FACILITATORS } from "@fortune402/shared";
import type { ConsensusTs, Network } from "@fortune402/shared";
import type { Db } from "./db/index";
import { MirrorClient } from "./mirror-client";
import { resolveMissingAncestry, resolveMissingProvenance } from "./provenance";
import { scanFacilitator } from "./scan";
import { ensureFacilitator, watermark } from "./store";

// One bounded pass of the indexer, made for a host that runs short requests instead of a
// long-lived process: a scheduler calls it every minute. Every step is resumable (a page is
// stored together with the boundary it proves), so a pass that is cut off loses nothing.

export interface SyncOptions {
  networks: Network[];
  /** New facilitators are indexed from here. */
  indexedSince: ConsensusTs;
  /** Stop starting new work after this many milliseconds. */
  budgetMs: number;
  /** Who is running this pass; stored on the lease. */
  holder: string;
  /** A lease older than this is taken over: its holder was cut off. */
  leaseMs?: number;
  now?: () => number;
  clientFor?: (network: Network) => MirrorClient;
}

export interface SyncResult {
  ran: boolean;
  /** Why nothing ran, when `ran` is false. */
  skipped?: "lease_held";
  tookMs: number;
  outOfTime: boolean;
  networks: Partial<
    Record<
      Network,
      { records: number; payments: number; provenance: number; ancestry: number; watermark: ConsensusTs | null; errors: string[] }
    >
  >;
}

const PROVENANCE_BATCH = 10;

async function ensureLeaseTable(db: Db): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS sync_lease (
    id integer PRIMARY KEY,
    holder text NOT NULL,
    until_ms bigint NOT NULL
  )`);
}

/** One row, taken with a single statement, so two passes can never both hold it. */
async function takeLease(db: Db, holder: string, now: number, leaseMs: number): Promise<boolean> {
  const res = await db.execute(sql`
    INSERT INTO sync_lease (id, holder, until_ms) VALUES (1, ${holder}, ${now + leaseMs})
    ON CONFLICT (id) DO UPDATE SET holder = EXCLUDED.holder, until_ms = EXCLUDED.until_ms
    WHERE sync_lease.until_ms <= ${now}
    RETURNING holder`);
  return ((res as unknown as { rows: unknown[] }).rows ?? []).length > 0;
}

async function releaseLease(db: Db, holder: string): Promise<void> {
  await db.execute(sql`UPDATE sync_lease SET until_ms = 0 WHERE id = 1 AND holder = ${holder}`);
}

export async function syncOnce(db: Db, options: SyncOptions): Promise<SyncResult> {
  const now = options.now ?? Date.now;
  const started = now();
  const left = () => options.budgetMs - (now() - started);
  const result: SyncResult = { ran: false, tookMs: 0, outOfTime: false, networks: {} };

  await ensureLeaseTable(db);
  if (!(await takeLease(db, options.holder, started, options.leaseMs ?? 90_000))) {
    result.skipped = "lease_held";
    result.tookMs = now() - started;
    return result;
  }
  result.ran = true;

  try {
    // Every network is scanned before any provenance is resolved, so a backlog of accounts
    // on one network cannot hold up fresh payments on another.
    const clients = new Map<Network, MirrorClient>();
    for (const network of options.networks) {
      const client = options.clientFor ? options.clientFor(network) : new MirrorClient(network);
      clients.set(network, client);
      const out = { records: 0, payments: 0, provenance: 0, ancestry: 0, watermark: null as ConsensusTs | null, errors: [] as string[] };
      result.networks[network] = out;

      for (const f of FACILITATORS.filter((x) => x.network === network)) {
        if (left() <= 0) {
          result.outOfTime = true;
          break;
        }
        try {
          await ensureFacilitator(db, { ...f, indexedSince: options.indexedSince });
          const r = await scanFacilitator(db, client, network, f.feePayer);
          out.records += r.records;
          out.payments += r.payments;
        } catch (err) {
          // The boundary did not move past what was stored, so the next pass picks it up.
          out.errors.push(`${f.name}: ${(err as Error).message}`.slice(0, 200));
        }
      }
      out.watermark = await watermark(db, network);
    }

    // Provenance in turns, one small batch per network, until nothing is left or time is up.
    const busy = new Set(options.networks);
    while (busy.size > 0 && left() > 0) {
      for (const network of [...busy]) {
        if (left() <= 0) break;
        const out = result.networks[network]!;
        try {
          const p = await resolveMissingProvenance(db, clients.get(network)!, network, PROVENANCE_BATCH);
          out.provenance += p.resolved;
          if (p.resolved > 0) continue;
          const a = await resolveMissingAncestry(db, clients.get(network)!, network, PROVENANCE_BATCH);
          out.ancestry += a.resolved;
          if (a.resolved === 0) busy.delete(network);
        } catch (err) {
          out.errors.push(`provenance: ${(err as Error).message}`.slice(0, 200));
          busy.delete(network);
        }
      }
    }
    if (busy.size > 0) result.outOfTime = true;
  } finally {
    await releaseLease(db, options.holder);
    result.tookMs = now() - started;
  }
  return result;
}
