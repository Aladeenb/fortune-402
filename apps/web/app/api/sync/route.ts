// One bounded pass of the indexer, called every minute by the database's scheduler.
// The caller sends a secret that was generated inside the database and never leaves it;
// this side knows only its SHA-256 (SYNC_SECRET_SHA256). The pass holds a lease so two calls
// never overlap, and stops starting new work well inside the host's time limit.

import { createHash, timingSafeEqual } from "node:crypto";
import { openDb, secondsToTs, syncOnce, type OpenDb } from "@fortune402/indexer";
import type { Network } from "@fortune402/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 2026-12-03 17:00 UTC, when hacking began. */
const DEFAULT_INDEXED_SINCE = 1796317200;
const BUDGET_MS = 40_000;

// Kept across warm invocations so each call does not open a new pool.
const store = globalThis as unknown as { __f402sync?: { url: string; opened: Promise<OpenDb> } };

function database(url: string): Promise<OpenDb> {
  if (!store.__f402sync || store.__f402sync.url !== url) {
    store.__f402sync = { url, opened: openDb({ databaseUrl: url }) };
    store.__f402sync.opened.catch(() => {
      store.__f402sync = undefined;
    });
  }
  return store.__f402sync.opened;
}

function authorized(request: Request, expectedSha256: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const given = createHash("sha256").update(header.slice("Bearer ".length)).digest();
  const expected = Buffer.from(expectedSha256, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function networks(): Network[] {
  const out = (process.env.HEDERA_NETWORKS || "testnet,mainnet")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is Network => s === "testnet" || s === "mainnet");
  return out.length > 0 ? out : ["testnet", "mainnet"];
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export async function POST(request: Request): Promise<Response> {
  const secret = (process.env.SYNC_SECRET_SHA256 ?? "").trim().toLowerCase();
  const url = process.env.SYNC_DATABASE_URL || process.env.DATABASE_URL || "";
  // Without both, the endpoint does not exist.
  if (!/^[0-9a-f]{64}$/.test(secret) || !url) return json({ error: "not found" }, 404);
  if (!authorized(request, secret)) return json({ error: "unauthorized" }, 401);

  try {
    const { db } = await database(url);
    const since = Number(process.env.INDEXED_SINCE);
    const result = await syncOnce(db, {
      networks: networks(),
      indexedSince: secondsToTs(Number.isInteger(since) && since > 0 ? since : DEFAULT_INDEXED_SINCE),
      budgetMs: BUDGET_MS,
      holder: crypto.randomUUID(),
    });
    return json(result, 200);
  } catch (err) {
    console.error(`sync failed: ${err instanceof Error ? err.message : String(err)}`);
    return json({ error: "sync failed" }, 500);
  }
}
