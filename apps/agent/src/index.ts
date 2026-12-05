// The CPA agent: orders, x402 payment, verification, reports, ledger.
// It holds no keys. Anything that needs a signature goes to apps/signer.
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import type { Network } from "@fortune402/shared";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { Cpa } from "./cpa";
import { openDb } from "./db";
import { HttpMirrorReader } from "./mirror";
import type { MirrorReader } from "./mirror";
import { makeNoteWriter } from "./note";
import { X402Settler } from "./settler";
import { HttpSignerClient } from "./signer-client";

const log = (message: string) => console.log(`${new Date().toISOString()} agent: ${message}`);

const config = loadConfig();
// The agent reads the indexer's tables, so it opens the same database. Without
// DATABASE_URL that is the indexer's embedded PGlite directory, which only one process
// can hold open: run the indexer and the agent together only against real Postgres.
const opened = await openDb({
  databaseUrl: process.env.DATABASE_URL || undefined,
  pgliteDir: process.env.PGLITE_DIR || fileURLToPath(new URL("../../indexer/.pglite", import.meta.url)),
});

const mirrors = new Map<Network, MirrorReader>();
const cpa = new Cpa({
  db: opened.db,
  config,
  settler: new X402Settler(config),
  signer: new HttpSignerClient({ url: config.signerUrl, token: config.signerToken }),
  mirror: (network) => {
    let m = mirrors.get(network);
    if (!m) mirrors.set(network, (m = new HttpMirrorReader(network)));
    return m;
  },
  writeNote: makeNoteWriter(config),
  log,
});

const serving = Object.keys(config.networks);
if (serving.length === 0) {
  log("no network has a CPA account (CPA_TESTNET_ACCOUNT_ID / CPA_MAINNET_ACCOUNT_ID): no orders are taken");
}
if (!config.signerToken) log("SIGNER_TOKEN is empty: publishing and refunds will fail");

try {
  await cpa.recover();
} catch (err) {
  log(`recovery pass failed, the loops will retry: ${(err as Error).message}`);
}
const stop = cpa.start();

const server = serve({ fetch: createApp(cpa).fetch, port: config.port }, () => {
  log(`listening on :${config.port} (${opened.kind}); networks: ${serving.join(", ") || "none"}; signer at ${config.signerUrl}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stop();
    server.close();
    void opened.close().finally(() => process.exit(0));
  });
}
