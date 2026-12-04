// Reads the snapshot file the indexer writes (pnpm --filter indexer snapshot -- --out <file>).

import { readFile, stat } from "node:fs/promises";
import type { Snapshot } from "@fortune402/books";
import { assertSnapshot } from "./from-snapshot";

let cached: { path: string; mtimeMs: number; size: number; snapshot: Snapshot } | null = null;

/** Parsed once per version of the file: a rewritten file is picked up on the next request. */
export async function readSnapshotFile(path: string): Promise<Snapshot> {
  const info = await stat(path);
  if (cached && cached.path === path && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    return cached.snapshot;
  }
  const snapshot = assertSnapshot(JSON.parse(await readFile(path, "utf8")));
  cached = { path, mtimeMs: info.mtimeMs, size: info.size, snapshot };
  return snapshot;
}
