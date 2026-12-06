// Display helpers. Amounts stay integer strings or exact decimal strings; no arithmetic on floats.

import { HBAR, USDC, type AssetId, type ConsensusTs, type Network } from "@fortune402/shared";
import type { Money, WindowKey } from "./data";

function assetInfo(network: Network, asset: AssetId): { symbol: string; decimals: number } {
  if (asset === HBAR) return { symbol: "HBAR", decimals: 8 };
  if (asset === USDC[network]) return { symbol: "USDC", decimals: 6 };
  return { symbol: asset, decimals: 0 };
}

/** "HBAR", "USDC", or the token id for anything else. */
export function assetSymbol(network: Network, asset: AssetId): string {
  return assetInfo(network, asset).symbol;
}

/**
 * Basis points as a percentage, cut (not rounded): "48%" for 4850, "2.3%" for 230, "<0.1%"
 * for a share too small for one decimal. Integer arithmetic only.
 */
export function percentText(bps: number): string {
  if (!Number.isInteger(bps) || bps <= 0) return "0%";
  if (bps < 10) return "<0.1%";
  if (bps < 1000) return `${Math.floor(bps / 100)}.${Math.floor(bps / 10) % 10}%`;
  return `${Math.floor(bps / 100)}%`;
}

function group(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Integer string in the smallest unit to a plain decimal string, cut (not rounded) to `places`. */
function cutUnits(raw: string, decimals: number, places: number): string | null {
  if (!/^\d+$/.test(raw)) return null;
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(padded.length - decimals).padEnd(places, "0").slice(0, places);
  return places > 0 ? `${whole}.${frac}` : whole;
}

function grouped(decimal: string): string {
  const [whole = "0", frac] = decimal.split(".");
  return frac === undefined ? group(whole) : `${group(whole)}.${frac}`;
}

/** One displayed amount. `text` is exact and always right. */
export interface AmountPart {
  key: string;
  text: string;
  /**
   * The same figure as a number, for the digit animation only. Null when a double cannot
   * hold it exactly at two decimals; the exact text is shown instead.
   */
  value: number | null;
  kind: "usd" | "units";
  /** Decimal places shown. */
  places: number;
  /** "HBAR", "USDC" or a token id. Null for USD. */
  unit: string | null;
}

/** A plain decimal string is safe to show through a number when it has at most 15 digits. */
function displayNumber(decimal: string): number | null {
  return decimal.replace(".", "").replace(/^0+/, "").length <= 15 ? Number(decimal) : null;
}

/** One part per asset. Mainnet is one USD part; testnet is in HBAR and token units. */
export function moneyParts(network: Network, money: Money): AmountPart[] {
  if (money.usd !== null && /^\d+(\.\d+)?$/.test(money.usd)) {
    const [whole = "0", frac = ""] = money.usd.split(".");
    const decimal = `${whole}.${frac.padEnd(2, "0").slice(0, 2)}`;
    // An amount too small for two decimals is shown as such, never as zero.
    if (!/[1-9]/.test(decimal) && /[1-9]/.test(money.usd)) {
      return [{ key: "usd", text: "<$0.01", value: null, kind: "usd", places: 2, unit: null }];
    }
    return [{ key: "usd", text: `$${grouped(decimal)}`, value: displayNumber(decimal), kind: "usd", places: 2, unit: null }];
  }
  const entries = Object.entries(money.raw).filter(([, raw]) => /[1-9]/.test(raw));
  if (entries.length === 0) {
    return [{ key: HBAR, text: "0.00 HBAR", value: 0, kind: "units", places: 2, unit: "HBAR" }];
  }
  entries.sort(([a], [b]) => (a === HBAR ? -1 : b === HBAR ? 1 : a.localeCompare(b)));
  return entries.map(([asset, raw]) => {
    const { symbol, decimals } = assetInfo(network, asset);
    const places = decimals === 0 ? 0 : 2;
    const decimal = cutUnits(raw, decimals, places);
    const dust = decimal !== null && !/[1-9]/.test(decimal);
    return {
      key: asset,
      text: `${decimal === null ? raw : dust ? "<0.01" : grouped(decimal)} ${symbol}`,
      value: decimal === null || dust ? null : displayNumber(decimal),
      kind: "units",
      places,
      unit: symbol,
    };
  });
}

export function moneyText(network: Network, money: Money): string {
  return moneyParts(network, money)
    .map((p) => p.text)
    .join(" + ");
}

export function isZero(money: Money): boolean {
  if (money.usd !== null) return !/[1-9]/.test(money.usd);
  return !Object.values(money.raw).some((raw) => /[1-9]/.test(raw));
}

const counts = new Intl.NumberFormat("en-US");
const plurals = new Intl.PluralRules("en-US");

/** "1,284" */
export function formatCount(n: number): string {
  return Number.isFinite(n) ? counts.format(n) : "0";
}

/** "1 payment", "1,284 payments", "0 payments" */
export function plural(n: number, one: string, other: string): string {
  return `${formatCount(n)} ${plurals.select(n) === "one" ? one : other}`;
}

/** A claimed name, trimmed. Null when there is none worth showing. */
export function cleanName(name: string | null): string | null {
  const trimmed = name?.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed : null;
}

function date(ts: ConsensusTs): Date | null {
  const seconds = Number.parseInt(ts.split(".")[0] ?? "", 10);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null;
}

/** "2026-12-05 04:12 UTC". Absolute on purpose: a ledger time is something people compare. */
export function formatTs(ts: ConsensusTs): string {
  const iso = date(ts)?.toISOString();
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "unknown";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * How long ago a ledger time was, for times within a day: "just now", "4 min ago",
 * "2 h 5 min ago", "7 h ago". Older times, and times in the future, read as
 * "Dec 3 17:42 UTC".
 */
export function agoText(ts: ConsensusTs, nowMs: number): string {
  const d = date(ts);
  if (!d) return "unknown";
  const s = Math.floor((nowMs - d.getTime()) / 1000);
  if (s < -60 || s >= 24 * 3600) return `${formatShortTs(ts)} UTC`;
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return h < 3 && rest > 0 ? `${h} h ${rest} min ago` : `${h} h ago`;
}

/** "Dec 3 17:42" (UTC) */
export function formatShortTs(ts: ConsensusTs): string {
  const d = date(ts);
  return d ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${d.toISOString().slice(11, 16)}` : "unknown";
}

export const WINDOW_LABEL: Record<WindowKey, string> = {
  hackathon: "Since hacking began",
  "7d": "7 days",
  all: "All",
};

export function boardHref(network: Network, window: WindowKey): string {
  const params = new URLSearchParams();
  // "testnet" is the default network (lib/data.ts); the other is spelled out.
  if (network !== "testnet") params.set("network", network);
  // "7d" is the default window (lib/data.ts); any other is spelled out.
  if (window !== "7d") params.set("window", window);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

export function accountHref(network: Network, accountId: string, window: WindowKey): string {
  const params = new URLSearchParams();
  if (window !== "7d") params.set("window", window);
  const query = params.toString();
  const base = `/a/${network}/${encodeURIComponent(accountId)}`;
  return query ? `${base}?${query}` : base;
}

const HASHSCAN = "https://hashscan.io";

/** The account on HashScan. Null when the id is not a plain Hedera entity id. */
export function hashscanAccount(network: Network, accountId: string): string | null {
  return /^\d+\.\d+\.\d+$/.test(accountId) ? `${HASHSCAN}/${network}/account/${accountId}` : null;
}

/** The transaction at a consensus timestamp on HashScan. Null when the timestamp is malformed. */
export function hashscanTx(network: Network, ts: ConsensusTs): string | null {
  return /^\d+\.\d{9}$/.test(ts) ? `${HASHSCAN}/${network}/transaction/${ts}` : null;
}

export const REPO_URL = "https://github.com/Aladeenb/fortune-402";

export function disputeHref(network: Network, accountId: string, window: WindowKey): string {
  const params = new URLSearchParams({
    title: `Dispute: ${network} ${accountId}`,
    body: [
      `Account: ${accountId}`,
      `Network: Hedera ${network}`,
      `Window: ${window}`,
      "",
      "What looks wrong (a figure, a link, an indicator):",
      "",
      "Evidence (HashScan links):",
      "",
    ].join("\n"),
  });
  return `${REPO_URL}/issues/new?${params.toString()}`;
}

/** Exact size of an amount for comparing two amounts of the same kind. Null when they cannot be compared. */
function magnitude(money: Money): { unit: string; value: bigint } | null {
  if (money.usd !== null && /^\d+(\.\d+)?$/.test(money.usd)) {
    const [whole = "0", frac = ""] = money.usd.split(".");
    return { unit: "usd", value: BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0").slice(0, 6)) };
  }
  const entries = Object.entries(money.raw).filter(([, raw]) => /^\d+$/.test(raw) && /[1-9]/.test(raw));
  if (entries.length === 0) return { unit: "", value: 0n };
  const [only] = entries;
  return entries.length === 1 && only ? { unit: only[0], value: BigInt(only[1]) } : null;
}

export function sameMoney(a: Money, b: Money): boolean {
  const key = (m: Money) =>
    JSON.stringify([m.usd === null ? null : magnitude(m)?.value.toString(), Object.entries(m.raw).filter(([, v]) => /[1-9]/.test(v)).sort()]);
  return key(a) === key(b);
}
