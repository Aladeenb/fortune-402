import { compareTs, nanosToTs, tsToNanos } from "@fortune402/books";
import type { AccountId, ConsensusTs, Network } from "@fortune402/shared";
import type { Db } from "./db/index";
import type { MirrorClient } from "./mirror-client";
import { advanceScannedThrough, emptyCounts, getFacilitator, lowerIndexedSince, upsertRecords } from "./store";
import type { PageCounts } from "./store";

/** Each run re-reads this much before the last boundary. Upserts make that harmless. */
export const OVERLAP_SECONDS = 60;
/** The mirror node lags the network; never scan closer to "now" than this. */
export const HORIZON_LAG_SECONDS = 15;
export const PAGE_LIMIT = 100;

export interface ScanOptions {
  /** Scan from here (exclusive) instead of from the stored boundary minus the overlap. */
  from?: ConsensusTs;
  /** Scan up to here (inclusive) instead of now minus the lag. */
  horizon?: ConsensusTs;
  /** Unix seconds. Injectable for tests. */
  now?: () => number;
  overlapSeconds?: number;
  lagSeconds?: number;
}

export interface ScanResult extends PageCounts {
  network: Network;
  feePayer: AccountId;
  from: ConsensusTs;
  horizon: ConsensusTs;
  pages: number;
  emptyPages: number;
  scannedThrough: ConsensusTs;
}

export const secondsToTs = (seconds: number): ConsensusTs => `${Math.floor(seconds)}.000000000`;

export function listingPath(feePayer: AccountId, from: ConsensusTs, horizon: ConsensusTs): string {
  return (
    `/api/v1/transactions?account.id=${feePayer}` +
    `&transactiontype=CRYPTOTRANSFER&order=asc&limit=${PAGE_LIMIT}` +
    `&timestamp=gt:${from}&timestamp=lte:${horizon}`
  );
}

/**
 * One pass over a facilitator's fee-payer listing, from the stored boundary (minus the
 * overlap) to the horizon. Each page is stored in one database transaction together with
 * the boundary it proves, so a crash mid-backfill resumes from the last stored page and
 * re-reading it changes nothing. When the pass completes the boundary is set to the
 * horizon, even if no record was found.
 */
export async function scanFacilitator(
  db: Db,
  client: MirrorClient,
  network: Network,
  feePayer: AccountId,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const facilitator = await getFacilitator(db, network, feePayer);
  if (!facilitator) throw new Error(`unknown facilitator ${network} ${feePayer}`);

  const now = options.now ?? (() => Date.now() / 1000);
  const horizon = options.horizon ?? secondsToTs(now() - (options.lagSeconds ?? HORIZON_LAG_SECONDS));
  let from = options.from;
  if (!from) {
    const overlap = BigInt(options.overlapSeconds ?? OVERLAP_SECONDS) * 1_000_000_000n;
    const back = nanosToTs(tsToNanos(facilitator.scannedThrough) - overlap);
    from = compareTs(back, facilitator.indexedSince) < 0 ? facilitator.indexedSince : back;
  }

  const result: ScanResult = {
    network,
    feePayer,
    from,
    horizon,
    pages: 0,
    emptyPages: 0,
    scannedThrough: facilitator.scannedThrough,
    ...emptyCounts(),
  };
  if (compareTs(horizon, from) <= 0) return result;

  // The boundary may only move when the range being read touches what is already
  // covered; a scan that starts later would otherwise leave an unread gap behind it.
  const contiguous = compareTs(from, facilitator.scannedThrough) <= 0;

  for await (const page of client.transactionPages(listingPath(feePayer, from, horizon))) {
    result.pages += 1;
    if (page.transactions.length === 0) {
      result.emptyPages += 1;
      continue;
    }
    const last = page.transactions.reduce(
      (max, r) => (compareTs(r.consensus_timestamp, max) > 0 ? r.consensus_timestamp : max),
      page.transactions[0]!.consensus_timestamp,
    );
    const counts = await db.transaction(async (tx) => {
      const c = await upsertRecords(tx as unknown as Db, network, feePayer, page.transactions);
      if (contiguous) await advanceScannedThrough(tx as unknown as Db, network, feePayer, last);
      return c;
    });
    result.records += counts.records;
    result.payments += counts.payments;
    result.quarantined += counts.quarantined;
    result.notSuccess += counts.notSuccess;
    result.notFeePayer += counts.notFeePayer;
  }

  if (contiguous) await advanceScannedThrough(db, network, feePayer, horizon);
  // The whole range from `from` is now read, so the indexed range may start there.
  if (compareTs(from, facilitator.indexedSince) < 0 && compareTs(horizon, facilitator.indexedSince) >= 0) {
    await lowerIndexedSince(db, network, feePayer, from);
  }
  result.scannedThrough = (await getFacilitator(db, network, feePayer))?.scannedThrough ?? result.scannedThrough;
  return result;
}
