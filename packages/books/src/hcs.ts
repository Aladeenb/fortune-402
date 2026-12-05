import { LEDGER_KINDS } from "@fortune402/shared";
import type { AccountId, AssetId, ConsensusTs, LedgerEntry, LedgerKind, Network } from "@fortune402/shared";
import { canonicalJson } from "./canonical";

// HCS message builders (docs/ARCHITECTURE.md section 10). Every message is canonical
// JSON and at most 1024 bytes of UTF-8; a builder throws instead of returning more.

export const HCS_MESSAGE_VERSION = 1;
export const HCS_MAX_BYTES = 1024;

const ID = /^\d+\.\d+\.\d+$/;
const TS = /^\d+\.\d{9}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const UINT = /^\d+$/;

function bounded(kind: string, message: object): string {
  const text = canonicalJson(message);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > HCS_MAX_BYTES) throw new Error(`${kind} message is ${bytes} bytes, over the ${HCS_MAX_BYTES}-byte limit`);
  return text;
}

function need(ok: boolean, what: string): void {
  if (!ok) throw new Error(`HCS message: ${what}`);
}

export interface ReportMessageInput {
  id: string;
  network: Network;
  subject: AccountId;
  window: { start: ConsensusTs; end: ConsensusTs };
  ruleVersion: string;
  sha256: string;
  url: string;
  /** The report id this one replaces, when it corrects an earlier report. */
  supersedes?: string | null;
}

/** The only shape a report id has (see `reportId`). */
export const REPORT_ID = /^rpt_[0-9a-f]{32}$/;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Check that a report URL is on the service's own origin and names this report: https
 * (http only on a loopback host), no credentials, query or fragment, and a path that ends
 * in `/<id>`. Throws otherwise. A message on the topic is permanent, so nothing that
 * points elsewhere may be published.
 */
export function assertReportUrl(url: string, id: string, allowedOrigin: string): void {
  let parsed: URL;
  let allowed: URL;
  try {
    parsed = new URL(url);
    allowed = new URL(allowedOrigin);
  } catch {
    throw new Error("HCS message: url or allowed origin is not a URL");
  }
  const local = LOCAL_HOSTS.has(parsed.hostname);
  need(parsed.protocol === "https:" || (parsed.protocol === "http:" && local), "url must be https");
  need(parsed.origin === allowed.origin, `url is not on the service's own origin ${allowed.origin}`);
  need(parsed.username === "" && parsed.password === "", "url carries credentials");
  need(parsed.search === "" && parsed.hash === "", "url carries a query or fragment");
  need(parsed.pathname.endsWith(`/${id}`), "url path does not end in the report id");
  need(url === parsed.href, "url is not in normal form");
}

/**
 * One message on the report topic per public report. `allowedOrigin` is the service's own
 * configured base URL; the report URL must be on it.
 */
export function reportMessage(input: ReportMessageInput, allowedOrigin: string): string {
  need(REPORT_ID.test(input.id), "id is not a report id");
  need(input.supersedes == null || REPORT_ID.test(input.supersedes), "supersedes is not a report id");
  need(input.supersedes !== input.id, "a report cannot supersede itself");
  need(ID.test(input.subject), `subject ${input.subject} is not an account id`);
  need(TS.test(input.window.start) && TS.test(input.window.end), "window is not two consensus timestamps");
  need(/^[0-9A-Za-z._-]{1,16}$/.test(input.ruleVersion), "rule version is malformed");
  need(HEX64.test(input.sha256), "sha256 is not 64 hex characters");
  assertReportUrl(input.url, input.id, allowedOrigin);
  return bounded("report", {
    t: "f402.report",
    v: HCS_MESSAGE_VERSION,
    id: input.id,
    net: input.network,
    subject: input.subject,
    win: [input.window.start, input.window.end],
    rules: input.ruleVersion,
    sha256: input.sha256,
    url: input.url,
    supersedes: input.supersedes ?? null,
  });
}

/**
 * One message on the ledger topic per entry in the CPA's own books. A `fees` entry also
 * says where its span starts: it sums the fees the account paid after `since`, up to and
 * including `ts`. The field is left out of every other entry.
 */
export function ledgerMessage(
  entry: Omit<LedgerEntry, "network"> & { network?: Network; since?: ConsensusTs | null },
): string {
  need(Number.isSafeInteger(entry.n) && entry.n > 0, "n is not a positive integer");
  need((LEDGER_KINDS as readonly string[]).includes(entry.kind), `unknown kind ${entry.kind}`);
  need(ID.test(entry.asset), `asset ${entry.asset} is not an id`);
  need(UINT.test(entry.amountRaw), "amount is not a non-negative integer string");
  need(entry.usd === null || /^\d+(\.\d+)?$/.test(entry.usd), "usd is not a decimal string");
  need(entry.counterparty === null || ID.test(entry.counterparty), "counterparty is not an account id");
  need(entry.since == null || TS.test(entry.since), "since is not a consensus timestamp");
  return bounded("ledger", {
    t: "f402.ledger",
    v: HCS_MESSAGE_VERSION,
    n: entry.n,
    kind: entry.kind,
    asset: entry.asset,
    amount: entry.amountRaw,
    usd: entry.usd,
    ts: entry.ts,
    counterparty: entry.counterparty,
    order: entry.orderId,
    ...(entry.since ? { since: entry.since } : {}),
  });
}

/**
 * How each kind moves the account's balance: +1 in, -1 out, 0 for costs that never
 * touched the account and so stay out of the reconciliation.
 */
export const LEDGER_SIGN: Record<LedgerKind, 1 | -1 | 0> = {
  receipt: 1,
  capital: 1,
  unsolicited: 1,
  refund: -1,
  input: -1,
  fees: -1,
  draw: -1,
  offledger_input: 0,
  subsidy: 0,
};

export interface Reconciliation {
  asset: AssetId;
  /** Signed sum of the on-ledger entries. */
  booked: string;
  /** Signed balance change read from the mirror node. */
  observed: string;
  /** observed - booked. "0" when the books agree with the ledger. */
  difference: string;
  ok: boolean;
}

/**
 * Per asset: do the on-ledger entries up to a cutoff equal the account's balance change
 * over the same span? `balanceChange` is a signed integer string per asset. An asset that
 * appears on only one side is compared with zero. The caller picks the cutoff and passes
 * only entries at or before it.
 */
export function reconcile(
  entries: ReadonlyArray<Pick<LedgerEntry, "kind" | "asset" | "amountRaw">>,
  balanceChange: Readonly<Record<AssetId, string>>,
): Reconciliation[] {
  const booked = new Map<AssetId, bigint>();
  for (const e of entries) {
    const sign = LEDGER_SIGN[e.kind];
    if (sign === undefined) throw new Error(`unknown ledger kind ${String(e.kind)}`);
    if (!UINT.test(e.amountRaw)) throw new Error(`ledger amount is not a non-negative integer string: ${e.amountRaw}`);
    if (sign === 0) continue;
    booked.set(e.asset, (booked.get(e.asset) ?? 0n) + BigInt(sign) * BigInt(e.amountRaw));
  }
  const observed = new Map<AssetId, bigint>();
  for (const [asset, v] of Object.entries(balanceChange)) {
    if (!/^-?\d+$/.test(v)) throw new Error(`balance change is not an integer string: ${v}`);
    observed.set(asset, BigInt(v));
  }
  const assets = [...new Set([...booked.keys(), ...observed.keys()])].sort();
  return assets.map((asset) => {
    const b = booked.get(asset) ?? 0n;
    const o = observed.get(asset) ?? 0n;
    return { asset, booked: b.toString(), observed: o.toString(), difference: (o - b).toString(), ok: o === b };
  });
}
