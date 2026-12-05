// The paid half of the site: orders, reports and the agent's own books.
// Everything here is pure and reads what the agent returns tolerantly: a field that is
// missing or of the wrong type becomes null, and a kind or state we do not know is shown
// as it came. Amounts stay integer strings; arithmetic is on BigInt, never on floats.

import { HBAR, USDC, type Network } from "@fortune402/shared";
import type { WindowKey } from "./data";

/** The address the agent publishes: the links written to HCS and the buyer script use it. */
export const PUBLIC_SITE = "https://fortune-402.vercel.app";

// lib/data.ts holds the same lists and the same account pattern, but it also opens the
// database, so nothing that runs in a browser may import it. These are the browser's copies.
export const ORDER_NETWORKS: readonly Network[] = ["testnet", "mainnet"];
export const ORDER_WINDOWS: readonly WindowKey[] = ["hackathon", "7d", "all"];
export const isAccountId = (value: string): boolean => /^\d{1,5}\.\d{1,10}\.\d{1,12}$/.test(value);

export const ORDER_ID = /^ord_[0-9a-f]{32}$/;
export const REPORT_ID = /^rpt_[0-9a-f]{32}$/;
export const ORDER_SECRET = /^[0-9a-f]{64}$/;

// --- reading unknown JSON -----------------------------------------------------------------

export type Json = Record<string, unknown>;

export function obj(value: unknown): Json | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The objects in a list; anything else in it is dropped. */
export function objs(value: unknown): Json[] {
  return arr(value).filter((v): v is Json => obj(v) !== null);
}

/** The non-empty strings in a list. */
export function strs(value: unknown): string[] {
  return arr(value).filter((v): v is string => typeof v === "string" && v !== "");
}

export function str(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** A whole number, whether it came as a number or as a string of digits. */
export function int(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  if (typeof value === "string" && /^\d{1,15}$/.test(value)) return Number(value);
  return null;
}

export function network(value: unknown): Network | null {
  return value === "testnet" || value === "mainnet" ? value : null;
}

/** Every `{asset: "digits"}` pair of a totals object; anything else in it is dropped. */
export function rawTotals(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [asset, raw] of Object.entries(obj(value) ?? {})) {
    if (typeof raw === "string" && /^\d+$/.test(raw)) out[asset] = raw;
  }
  return out;
}

// --- amounts ------------------------------------------------------------------------------

export function assetInfo(net: Network, asset: string): { symbol: string; decimals: number } {
  if (asset === HBAR) return { symbol: "HBAR", decimals: 8 };
  if (asset === USDC[net]) return { symbol: "USDC", decimals: 6 };
  return { symbol: asset, decimals: 0 };
}

function group(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * The whole amount, nothing cut: "2.00 HBAR", "0.00496188 HBAR". At least two decimals,
 * and beyond that only as many as the amount has. Null when `raw` is not an integer string.
 */
export function exactAmount(net: Network, asset: string, raw: string): string | null {
  const m = /^(-?)(\d+)$/.exec(raw);
  if (!m) return null;
  const { symbol, decimals } = assetInfo(net, asset);
  const digits = m[2]!.replace(/^0+(?=\d)/, "");
  const sign = m[1] && /[1-9]/.test(digits) ? "−" : "";
  if (decimals === 0) return `${sign}${group(digits)} ${symbol}`;
  const padded = digits.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals);
  const frac = padded.slice(padded.length - decimals).replace(/0+$/, "").padEnd(2, "0");
  return `${sign}${group(whole)}.${frac} ${symbol}`;
}

/** True when two decimals cannot show the amount in full. */
export function isCut(net: Network, asset: string, raw: string): boolean {
  const { decimals } = assetInfo(net, asset);
  if (decimals <= 2 || !/^\d+$/.test(raw)) return false;
  return /[1-9]/.test(raw.padStart(decimals, "0").slice(-(decimals - 2)));
}

/** HBAR first, then the rest in a fixed order, so columns of figures line up between rows. */
export function sortAssets(assets: Iterable<string>): string[] {
  return [...new Set(assets)].sort((a, b) => (a === HBAR ? -1 : b === HBAR ? 1 : a.localeCompare(b)));
}

// --- time ---------------------------------------------------------------------------------

const TS = /^(\d{1,12})\.(\d{9})$/;
const SEVEN_DAYS = 7n * 24n * 3600n;

/** Seven days before a consensus timestamp, as a consensus timestamp. Null when malformed. */
export function sevenDaysBefore(ts: string): string | null {
  const m = TS.exec(ts);
  if (!m) return null;
  const seconds = BigInt(m[1]!);
  return `${seconds > SEVEN_DAYS ? seconds - SEVEN_DAYS : 0n}.${seconds > SEVEN_DAYS ? m[2] : "000000000"}`;
}

/** The very start of the ledger. A window that starts here covers everything before its end. */
export const BEGINNING = "0.000000000";

/** True for a window start at or before the ledger's first second. */
export function isBeginning(ts: string | null): boolean {
  return ts !== null && /^0+(\.0+)?$/.test(ts);
}

/** "14:32", "0:07". Never negative. */
export function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// --- links --------------------------------------------------------------------------------

const HASHSCAN = "https://hashscan.io";

/**
 * A link the agent sent, kept only when it points at HashScan. Anything else the agent
 * returns is shown as text and never becomes a link target.
 */
export function hashscanUrl(value: unknown): string | null {
  return typeof value === "string" && value.startsWith(`${HASHSCAN}/`) ? value : null;
}

export function hashscanTopic(net: Network, topic: string): string | null {
  return /^\d+\.\d+\.\d+$/.test(topic) ? `${HASHSCAN}/${net}/topic/${topic}` : null;
}

/** The page of a report. The secret, when there is one, rides in the fragment only. */
export function reportHref(reportId: string, secret?: string | null): string {
  return secret ? `/r/${reportId}#secret=${secret}` : `/r/${reportId}`;
}

export function orderHref(subject?: string | null, net?: Network | null, window?: WindowKey | null): string {
  const params = new URLSearchParams();
  if (subject) params.set("subject", subject);
  if (net) params.set("network", net);
  if (window && window !== "hackathon") params.set("window", window);
  const query = params.toString();
  return query ? `/order?${query}` : "/order";
}

/** "ord_7a6b79…9a76": enough to recognise an id in a narrow column. */
export function shortId(id: string): string {
  return id.length > 18 ? `${id.slice(0, 10)}…${id.slice(-4)}` : id;
}

// --- the order secret ---------------------------------------------------------------------
// It lives in two places only: this tab's sessionStorage and the part of the address after
// the "#", which a browser never sends to a server. It leaves the browser in one way: as the
// `x-order-secret` header of a request to this site.

const KEY = "f402.secret.";

export function secretFromHash(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, "")).get("secret");
  return value && ORDER_SECRET.test(value) ? value : null;
}

export function rememberSecret(id: string, secret: string): void {
  try {
    window.sessionStorage.setItem(KEY + id, secret);
  } catch {
    // Private browsing may refuse storage; the fragment still carries the secret.
  }
}

export function recallSecret(id: string): string | null {
  try {
    const value = window.sessionStorage.getItem(KEY + id);
    return value && ORDER_SECRET.test(value) ? value : null;
  } catch {
    return null;
  }
}

// --- order states (docs/ARCHITECTURE.md section 7) ----------------------------------------

export interface StateInfo {
  /** Short label for the status line. */
  label: string;
  /** One plain sentence about what is happening and what, if anything, to do. */
  detail: string;
  /** True when nothing further will happen to the order. */
  final: boolean;
}

const STATES: Record<string, StateInfo> = {
  QUOTED: {
    label: "Quoted, waiting for payment",
    detail: "The price is fixed until the quote expires. Nothing is charged until the payment below is made.",
    final: false,
  },
  PAYING: {
    label: "Payment received, settling",
    detail: "A signed transfer arrived and is being settled on Hedera. This takes a few seconds.",
    final: false,
  },
  PAID: {
    label: "Paid, queued",
    detail: "The payment is confirmed on the ledger. The report is waiting for a free worker.",
    final: false,
  },
  BUILDING: {
    label: "Building the report",
    detail: "The agent is reading the account's transfers and applying the rules.",
    final: false,
  },
  PUBLISHING: {
    label: "Publishing",
    detail: "The report is stored. A public report's hash is being written to HCS.",
    final: false,
  },
  DELIVERED: { label: "Delivered", detail: "The report is ready.", final: true },
  REFUND_DUE: {
    label: "Refund due",
    detail: "The report could not be built in time. The payment will be sent back to the account that paid.",
    final: false,
  },
  REFUNDING: {
    label: "Refunding",
    detail: "The refund has been sent and is waiting to be confirmed on the ledger.",
    final: false,
  },
  REFUNDED: {
    label: "Refunded",
    detail: "The report could not be built and the payment was sent back in full.",
    final: true,
  },
  EXPIRED: {
    label: "Expired",
    detail: "The quote ran out before it was paid. Nothing was charged. Ask for a new quote to order again.",
    final: true,
  },
};

export function stateInfo(state: string): StateInfo {
  return STATES[state] ?? { label: state, detail: "The agent reported a state this page does not know.", final: false };
}

/** The steps of an order that goes well, and of one that ends in a refund. */
export const HAPPY_PATH = ["QUOTED", "PAYING", "PAID", "BUILDING", "PUBLISHING", "DELIVERED"] as const;
export const REFUND_PATH = ["QUOTED", "PAYING", "PAID", "REFUND_DUE", "REFUNDING", "REFUNDED"] as const;

export const STEP_LABEL: Record<string, string> = {
  QUOTED: "Quoted",
  PAYING: "Settling payment",
  PAID: "Paid",
  BUILDING: "Building",
  PUBLISHING: "Publishing",
  DELIVERED: "Delivered",
  REFUND_DUE: "Refund due",
  REFUNDING: "Refunding",
  REFUNDED: "Refunded",
  EXPIRED: "Expired",
};

// --- errors from POST /orders -------------------------------------------------------------

/** What to tell a person when the agent refuses a quote. `code` and `error` are the agent's. */
export function orderError(status: number, body: Json | null): string {
  const code = str(body?.code);
  switch (code) {
    case "too_many_quotes":
      return "Too many quotes were asked for from your address: the limit is 5 in 10 minutes. Pay one of them, or wait a few minutes and ask again.";
    case "too_many_unpaid_orders":
      return "The agent has too many unpaid orders open right now. Nothing was ordered. Try again in a few minutes.";
    case "queue_full":
      return "The report queue is full. Nothing was ordered or charged. Try again in a few minutes.";
    case "agent_unavailable":
      return "The report service is not reachable right now. Nothing was ordered. Try again in a minute.";
    case "not_indexed":
      return "Nothing is indexed on that network yet, so there is nothing to review.";
    case "window_past_watermark":
      return "That window ends after the last data the agent has read. Reload this page to pick up the current watermark and ask again.";
    case "bad_window":
      return "That window is not valid: it must start before it ends.";
    case "bad_subject":
      return "The subject must be a Hedera account id such as 0.0.1234.";
    case "bad_network":
      return "The agent does not serve that network.";
    case "bad_visibility":
      return "Visibility must be public or private.";
    default:
      if (status === 429) return "Too many requests. Wait a few minutes and ask again.";
      if (status === 503 || status === 502 || status === 504) {
        return "The report service is not reachable right now. Nothing was ordered. Try again in a minute.";
      }
      return `The agent refused the order (${status})${str(body?.error) ? `: ${str(body?.error)}` : "."}`;
  }
}

// --- how to pay ---------------------------------------------------------------------------

export interface BuyArgs {
  subject: string;
  network: Network;
  visibility: string;
  /** Set when the window does not start where the script's default does. */
  windowStart?: string | null;
  windowEnd?: string | null;
}

/** The buyer script's command line. The key comes from the environment and is never typed here. */
export function buyCommand(a: BuyArgs): string {
  const lines = [
    "BUYER_ACCOUNT_ID=0.0.YOUR_ACCOUNT BUYER_PRIVATE_KEY=... \\",
    "  pnpm --filter @fortune402/agent buy -- \\",
    `  --agent ${PUBLIC_SITE} \\`,
    `  --subject ${a.subject} --network ${a.network} --visibility ${a.visibility}`,
  ];
  if (a.windowStart) lines[lines.length - 1] += ` \\\n  --window-start ${a.windowStart}`;
  if (a.windowEnd) lines[lines.length - 1] += ` \\\n  --window-end ${a.windowEnd}`;
  return lines.join("\n");
}

/** The buyer script's command line for paying one existing order. The key and the order secret come from the environment. */
export function payOrderCommand(orderId: string, secret: string | null): string {
  return [
    `ORDER_SECRET=${secret ?? "YOUR_ORDER_SECRET"} \\`,
    "BUYER_ACCOUNT_ID=0.0.YOUR_ACCOUNT BUYER_PRIVATE_KEY=... \\",
    "  pnpm --filter @fortune402/agent buy -- \\",
    `  --agent ${PUBLIC_SITE} --order ${orderId}`,
  ].join("\n");
}

export function payUrl(orderId: string): string {
  return `${PUBLIC_SITE}/orders/${orderId}/pay`;
}

// --- the agent's own books (docs/ARCHITECTURE.md section 10) ------------------------------

export type LedgerGroup = "revenue" | "costs" | "capital" | "not_revenue" | "off_ledger" | "other";

export interface KindInfo {
  label: string;
  group: LedgerGroup;
  /** How the entry moved the account's balance: +1 in, -1 out, 0 when it never touched it. */
  sign: 1 | -1 | 0;
  detail: string;
}

const KINDS: Record<string, KindInfo> = {
  receipt: { label: "receipt", group: "revenue", sign: 1, detail: "A fee a buyer paid for a report or a lookup." },
  refund: { label: "refund", group: "revenue", sign: -1, detail: "A fee sent back in full because the report could not be built." },
  input: { label: "input", group: "costs", sign: -1, detail: "Something the agent bought to do its work, paid from the account." },
  fees: { label: "fees", group: "costs", sign: -1, detail: "Hedera network fees the account paid, one entry per hour." },
  capital: { label: "capital", group: "capital", sign: 1, detail: "Money the operators put in to start the account. Never revenue." },
  draw: { label: "draw", group: "capital", sign: -1, detail: "Money the owner took out of the account. Not a cost." },
  unsolicited: {
    label: "unsolicited",
    group: "not_revenue",
    sign: 1,
    detail: "Money sent to the account that paid for no order. Not revenue.",
  },
  offledger_input: {
    label: "off-ledger input",
    group: "off_ledger",
    sign: 0,
    detail: "A cost billed elsewhere, such as inference. It never moved the account's balance.",
  },
  subsidy: {
    label: "subsidy",
    group: "off_ledger",
    sign: 0,
    detail: "A cost someone else carried, such as hosting. It never moved the account's balance.",
  },
};

export function kindInfo(kind: string): KindInfo {
  return (
    KINDS[kind] ?? {
      label: kind,
      group: "other",
      sign: 0,
      detail: "A kind of entry this page does not know. It is listed as it came and added to no total.",
    }
  );
}

export const GROUP_LABEL: Record<LedgerGroup, string> = {
  revenue: "Revenue",
  costs: "Costs paid on the ledger",
  capital: "Capital",
  not_revenue: "Not revenue",
  off_ledger: "Costs off the ledger",
  other: "Other",
};

export const GROUP_ORDER: readonly LedgerGroup[] = ["revenue", "costs", "capital", "not_revenue", "off_ledger", "other"];

export interface LedgerEntryView {
  n: number | null;
  kind: string;
  asset: string | null;
  amountRaw: string | null;
  ts: string | null;
  counterparty: string | null;
  order: string | null;
  hcs: { topic: string | null; sequence: string | null; consensusTs: string | null } | null;
  /** True when the counterparty is one of the operators' own accounts. Null when the agent does not say. */
  relatedParty: boolean | null;
  /** For an entry that covers a period, such as an hour of fees: where the period starts. */
  since: string | null;
  transactionId: string | null;
  /** The agent's own link to the transaction, kept only when it points at HashScan. */
  hashscan: string | null;
}

export function ledgerEntry(value: unknown): LedgerEntryView | null {
  const e = obj(value);
  if (!e) return null;
  const hcs = obj(e.hcs);
  const amount = str(e.amount_raw);
  return {
    n: int(e.n),
    kind: str(e.kind) ?? "unknown",
    asset: str(e.asset),
    amountRaw: amount && /^\d+$/.test(amount) ? amount : null,
    ts: str(e.ts) ?? str(e.event_ts),
    counterparty: str(e.counterparty),
    order: str(e.order),
    relatedParty: typeof e.related_party === "boolean" ? e.related_party : null,
    since: str(e.since),
    transactionId: str(e.transaction_id),
    hashscan: hashscanUrl(e.hashscan),
    hcs: hcs
      ? {
          topic: str(hcs.topic_id),
          sequence: str(hcs.sequence_number) ?? (int(hcs.sequence_number)?.toString() ?? null),
          consensusTs: str(hcs.consensus_ts),
        }
      : null,
  };
}

export interface KindTotal {
  kind: string;
  info: KindInfo;
  count: number;
  /** Sum per asset, always positive; the kind gives the direction. */
  raw: Record<string, string>;
}

/** Entries summed per kind and asset, in the order the groups are shown. */
export function totalsByKind(entries: readonly LedgerEntryView[]): KindTotal[] {
  const byKind = new Map<string, { count: number; sums: Map<string, bigint> }>();
  for (const e of entries) {
    const slot = byKind.get(e.kind) ?? { count: 0, sums: new Map<string, bigint>() };
    slot.count += 1;
    if (e.asset && e.amountRaw) slot.sums.set(e.asset, (slot.sums.get(e.asset) ?? 0n) + BigInt(e.amountRaw));
    byKind.set(e.kind, slot);
  }
  const known = Object.keys(KINDS);
  const rank = (kind: string) => (known.includes(kind) ? known.indexOf(kind) : known.length);
  return [...byKind.entries()]
    .map(([kind, slot]) => ({
      kind,
      info: kindInfo(kind),
      count: slot.count,
      raw: Object.fromEntries([...slot.sums.entries()].map(([asset, v]) => [asset, v.toString()])),
    }))
    .sort((a, b) => {
      const g = GROUP_ORDER.indexOf(a.info.group) - GROUP_ORDER.indexOf(b.info.group);
      return g !== 0 ? g : rank(a.kind) - rank(b.kind) || a.kind.localeCompare(b.kind);
    });
}

/** Money in less money out for one group and asset, as a signed integer string. */
export function groupNet(totals: readonly KindTotal[], group: LedgerGroup, asset: string): string {
  let sum = 0n;
  for (const t of totals) {
    if (t.info.group !== group) continue;
    const v = BigInt(t.raw[asset] ?? "0");
    sum += t.info.sign < 0 ? -v : v;
  }
  return sum.toString();
}

// --- profit and loss, as the agent sums it (`summary` of GET /ledger) -----------------------

/** A whole amount that may be negative, as an integer string. Null for anything else. */
export function signedRaw(value: unknown): string | null {
  return typeof value === "string" && /^-?\d+$/.test(value) ? value : null;
}

export const isNegative = (raw: string | null): boolean => raw !== null && /^-0*[1-9]/.test(raw);
export const isZeroRaw = (raw: string | null): boolean => raw !== null && !/[1-9]/.test(raw);

/** "400000000" to "-400000000": money out, signed for display. Zero stays zero. */
export function negated(raw: string): string {
  if (isZeroRaw(raw)) return "0";
  return raw.startsWith("-") ? raw.slice(1) : `-${raw}`;
}

/** One asset's profit and loss. A figure the agent did not send is null and is not shown. */
export interface SummaryView {
  asset: string;
  externalRevenue: string | null;
  relatedRevenue: string | null;
  refunds: string | null;
  fees: string | null;
  inputs: string | null;
  costs: string | null;
  offledgerCosts: string | null;
  capital: string | null;
  unsolicited: string | null;
  draws: string | null;
  externalNet: string | null;
  pendingFees: string | null;
}

export function ledgerSummary(value: unknown): SummaryView | null {
  const s = obj(value);
  const asset = str(s?.asset);
  if (!s || !asset) return null;
  const f = (key: string) => signedRaw(s[key]);
  return {
    asset,
    externalRevenue: f("external_revenue_raw"),
    relatedRevenue: f("related_revenue_raw"),
    refunds: f("refunds_raw"),
    fees: f("fees_raw"),
    inputs: f("inputs_raw"),
    costs: f("costs_raw"),
    offledgerCosts: f("offledger_costs_raw"),
    capital: f("capital_raw"),
    unsolicited: f("unsolicited_raw"),
    draws: f("draws_raw"),
    externalNet: f("external_net_raw"),
    pendingFees: f("pending_fees_raw"),
  };
}

/** "booked_raw" to "booked raw": a field name we have no wording for, made readable. */
export function plainKey(key: string): string {
  return key.replace(/_/g, " ");
}
