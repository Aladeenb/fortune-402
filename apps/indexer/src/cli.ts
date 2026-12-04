import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FACILITATORS } from "@fortune402/shared";
import type { Network } from "@fortune402/shared";
import { openDb } from "./db/index";
import type { Db } from "./db/index";
import { MirrorClient } from "./mirror-client";
import { resolveMissingProvenance } from "./provenance";
import { scanFacilitator, secondsToTs } from "./scan";
import { ensureFacilitator, storedCounts, watermark } from "./store";

/** 2026-12-03 17:00 UTC. Backfills start here unless INDEXED_SINCE says otherwise. */
const DEFAULT_INDEXED_SINCE = 1796317200;
const LOOP_SLEEP_MS = 10_000;

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function parseNetwork(value: string | undefined): Network {
  if (value === "testnet" || value === "mainnet") return value;
  throw new Error(`--network must be testnet or mainnet, got ${value ?? "nothing"}`);
}

function parseSeconds(name: string, value: string | undefined): number {
  if (!value || !/^\d+$/.test(value)) throw new Error(`${name} must be unix seconds, got ${value ?? "nothing"}`);
  return Number(value);
}

function open() {
  const databaseUrl = process.env.DATABASE_URL || undefined;
  const pgliteDir =
    process.env.PGLITE_DIR || fileURLToPath(new URL("../.pglite", import.meta.url));
  return openDb({ databaseUrl, pgliteDir });
}

function facilitatorsFor(network: Network, feePayer?: string) {
  const known = FACILITATORS.filter((f) => f.network === network);
  if (!feePayer) return known;
  return [known.find((f) => f.feePayer === feePayer) ?? { network, feePayer, name: feePayer }];
}

/** A bounded one-off scan: read (since, horizon] for a network and print what is stored. */
async function scan(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      network: { type: "string" },
      since: { type: "string" },
      until: { type: "string" },
      "fee-payer": { type: "string" },
      provenance: { type: "boolean", default: false },
    },
  });
  const network = parseNetwork(values.network);
  const since = secondsToTs(parseSeconds("--since", values.since));
  const until = values.until ? secondsToTs(parseSeconds("--until", values.until)) : undefined;

  const { db, kind, close } = await open();
  try {
    const client = new MirrorClient(network);
    log(`scan ${network} from ${since}${until ? ` to ${until}` : ""} (database: ${kind})`);
    for (const f of facilitatorsFor(network, values["fee-payer"])) {
      await ensureFacilitator(db, { ...f, indexedSince: since });
      const before = await storedCounts(db, network, f.feePayer);
      const run = await scanFacilitator(db, client, network, f.feePayer, { from: since, horizon: until });
      const after = await storedCounts(db, network, f.feePayer);
      const inRange = await storedCounts(db, network, f.feePayer, { since, until: run.horizon });
      console.log(
        JSON.stringify(
          {
            facilitator: f.name,
            feePayer: f.feePayer,
            network,
            from: run.from,
            horizon: run.horizon,
            scannedThrough: run.scannedThrough,
            thisRun: {
              pages: run.pages,
              emptyPages: run.emptyPages,
              recordsRead: run.records,
              paymentsRead: run.payments,
              quarantinedRead: run.quarantined,
              notSuccessRead: run.notSuccess,
              notFeePayerRead: run.notFeePayer,
              newRecordRows: after.records - before.records,
              newPaymentRows: after.payments - before.payments,
            },
            storedInRange: inRange,
          },
          null,
          2,
        ),
      );
    }
    if (values.provenance) {
      let total = 0;
      let unknown = 0;
      for (;;) {
        const r = await resolveMissingProvenance(db, client, network, 100);
        total += r.resolved;
        unknown += r.unknown;
        if (r.resolved === 0) break;
      }
      console.log(JSON.stringify({ provenance: { resolved: total, unknown } }, null, 2));
    }
    log(`mirror-node requests: ${client.requests}`);
  } finally {
    await close();
  }
}

async function scanAll(db: Db, clients: Map<Network, MirrorClient>, networks: Network[]): Promise<void> {
  for (const network of networks) {
    const client = clients.get(network)!;
    for (const f of FACILITATORS.filter((x) => x.network === network)) {
      try {
        const r = await scanFacilitator(db, client, network, f.feePayer);
        if (r.records > 0 || r.pages > 1) {
          log(
            `${network} ${f.name} ${f.feePayer}: ${r.records} records, ${r.payments} payments, ` +
              `${r.quarantined} quarantined, ${r.pages} pages, through ${r.scannedThrough}`,
          );
        }
      } catch (err) {
        // The boundary did not move past what was stored, so the next pass picks it up.
        log(`${network} ${f.name} ${f.feePayer}: scan failed, will retry: ${(err as Error).message}`);
      }
    }
    try {
      const p = await resolveMissingProvenance(db, client, network, 50);
      if (p.resolved > 0) log(`${network}: provenance for ${p.resolved} accounts (${p.unknown} unknown)`);
    } catch (err) {
      log(`${network}: provenance failed, will retry: ${(err as Error).message}`);
    }
    log(`${network}: watermark ${await watermark(db, network)}`);
  }
}

/** The long-running loop: backfill from INDEXED_SINCE, then tail every ten seconds. */
async function start(): Promise<void> {
  const networks = (process.env.HEDERA_NETWORKS || "testnet,mainnet")
    .split(",")
    .map((s) => parseNetwork(s.trim()));
  const since = secondsToTs(
    process.env.INDEXED_SINCE ? parseSeconds("INDEXED_SINCE", process.env.INDEXED_SINCE) : DEFAULT_INDEXED_SINCE,
  );
  const { db, kind, close } = await open();
  const clients = new Map(networks.map((n) => [n, new MirrorClient(n)] as const));
  for (const f of FACILITATORS.filter((x) => networks.includes(x.network))) {
    await ensureFacilitator(db, { ...f, indexedSince: since });
  }
  log(`indexer started: ${networks.join(", ")}; new facilitators index from ${since}; database: ${kind}`);

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  while (!stopping) {
    await scanAll(db, clients, networks);
    for (let waited = 0; waited < LOOP_SLEEP_MS && !stopping; waited += 250) await sleep(250);
  }
  await close();
  log("indexer stopped");
}

async function main(): Promise<void> {
  // pnpm passes a literal "--" through; parseArgs would treat everything after it as positional.
  const [command, ...rest] = process.argv.slice(2).filter((a) => a !== "--");
  if (command === "start") return start();
  if (command === "scan") return scan(rest);
  console.error(
    "usage:\n  indexer start\n  indexer scan --network <testnet|mainnet> --since <unix seconds> [--until <unix seconds>] [--fee-payer <id>] [--provenance]",
  );
  process.exitCode = 2;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
