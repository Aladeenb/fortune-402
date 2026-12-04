// Reads the snapshot the indexer writes from a public https URL (for example object storage).
// Used on hosts that cannot see a local file and have no Postgres connection.

import type { Snapshot } from "@fortune402/books";
import { assertSnapshot } from "./from-snapshot";

const TTL_MS = 30_000;
const TIMEOUT_MS = 8_000;

let cached: { url: string; at: number; snapshot: Snapshot } | null = null;

export async function readSnapshotUrl(url: string): Promise<Snapshot> {
  if (!url.startsWith("https://")) throw new Error("F402_SNAPSHOT_URL must be an https URL");
  const now = Date.now();
  if (cached && cached.url === url && now - cached.at < TTL_MS) return cached.snapshot;
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`snapshot URL answered ${res.status}`);
    const snapshot = assertSnapshot(await res.json());
    cached = { url, at: now, snapshot };
    return snapshot;
  } catch (err) {
    // A brief outage of the storage host should not blank the board: serve the last good copy.
    if (cached && cached.url === url) return cached.snapshot;
    throw err;
  }
}
