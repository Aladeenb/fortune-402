// Display helpers. Amounts stay integer strings or exact decimal strings; no floats.

import { HBAR, USDC, type AssetId, type ConsensusTs, type Network } from "@fortune402/shared";
import type { Money, WindowKey } from "./data";

function assetInfo(network: Network, asset: AssetId): { symbol: string; decimals: number } {
  if (asset === HBAR) return { symbol: "HBAR", decimals: 8 };
  if (asset === USDC[network]) return { symbol: "USDC", decimals: 6 };
  return { symbol: asset, decimals: 0 };
}

function group(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Integer string in the smallest unit to a decimal string, cut (not rounded) to `places`. */
export function formatUnits(raw: string, decimals: number, places = 2): string {
  if (!/^\d+$/.test(raw)) return raw;
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(padded.length - decimals).padEnd(places, "0").slice(0, places);
  return places > 0 ? `${group(whole)}.${frac}` : group(whole);
}

export function formatUsd(usd: string): string {
  const [whole = "0", frac = ""] = usd.split(".");
  return `$${group(whole)}.${frac.padEnd(2, "0").slice(0, 2)}`;
}

/** One line per asset. Mainnet is one USD line; testnet is in HBAR and token units. */
export function moneyLines(network: Network, money: Money): string[] {
  if (money.usd !== null) return [formatUsd(money.usd)];
  const entries = Object.entries(money.raw).filter(([, raw]) => /[1-9]/.test(raw));
  if (entries.length === 0) return ["0.00 HBAR"];
  entries.sort(([a], [b]) => (a === HBAR ? -1 : b === HBAR ? 1 : a.localeCompare(b)));
  return entries.map(([asset, raw]) => {
    const { symbol, decimals } = assetInfo(network, asset);
    return `${formatUnits(raw, decimals, decimals === 0 ? 0 : 2)} ${symbol}`;
  });
}

export function isZero(money: Money): boolean {
  if (money.usd !== null) return !/[1-9]/.test(money.usd);
  return !Object.values(money.raw).some((raw) => /[1-9]/.test(raw));
}

function date(ts: ConsensusTs): Date {
  return new Date(Number.parseInt(ts.split(".")[0] ?? "0", 10) * 1000);
}

/** "2026-12-05 04:12 UTC" */
export function formatTs(ts: ConsensusTs): string {
  const iso = date(ts).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 3 17:42" (UTC) */
export function formatShortTs(ts: ConsensusTs): string {
  const d = date(ts);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${d.toISOString().slice(11, 16)}`;
}

export const WINDOW_LABEL: Record<WindowKey, string> = {
  hackathon: "Since hacking began",
  "7d": "7 days",
  all: "All",
};

export function boardHref(network: Network, window: WindowKey): string {
  const params = new URLSearchParams();
  if (network !== "mainnet") params.set("network", network);
  if (window !== "hackathon") params.set("window", window);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

export function accountHref(network: Network, accountId: string, window: WindowKey): string {
  const base = `/a/${network}/${encodeURIComponent(accountId)}`;
  return window === "hackathon" ? base : `${base}?window=${window}`;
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
