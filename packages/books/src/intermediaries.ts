import type { AccountId, Network } from "@fortune402/shared";

/**
 * Accounts that create or fund accounts for many unrelated people. Sharing one of
 * these as a creator says nothing about two accounts, so rule R1b records
 * "inconclusive" instead of a link. Every entry carries its evidence.
 *
 * How many accounts a creator has made never puts it on this list; otherwise a
 * seller could create six accounts to switch R1b off. Entries are added by hand.
 */
export interface Intermediary {
  network: Network;
  accountId: AccountId;
  kind: "portal" | "facilitator" | "relay" | "exchange";
  label: string;
  evidence: string;
}

/** Bump on every change to the list. Reports name the version they used. */
export const INTERMEDIARY_LIST_VERSION = "2";

export const INTERMEDIARIES: ReadonlyArray<Intermediary> = [
  {
    network: "testnet",
    accountId: "0.0.2",
    kind: "portal",
    label: "Hedera testnet portal / treasury",
    evidence:
      "An account made through portal.hedera.com on testnet has creator 0.0.2 (docs/ARCHITECTURE.md section 3).",
  },
  {
    network: "testnet",
    accountId: "0.0.7162784",
    kind: "facilitator",
    label: "Blocky402 fee payer",
    evidence: "Listed as fee payer by the Blocky402 testnet /supported endpoint.",
  },
  {
    network: "mainnet",
    accountId: "0.0.10571514",
    kind: "facilitator",
    label: "Blocky402 fee payer",
    evidence: "Listed as fee payer by the Blocky402 mainnet /supported endpoint.",
  },
  {
    network: "testnet",
    accountId: "0.0.9185802",
    kind: "facilitator",
    label: "x402.org fee payer",
    evidence: "Listed as fee payer by the x402.org testnet /supported endpoint.",
  },
  {
    network: "testnet",
    accountId: "0.0.9839454",
    kind: "facilitator",
    label: "Launa fee payer",
    evidence: "Listed as fee payer by the Launa testnet /supported endpoint.",
  },
  {
    network: "testnet",
    accountId: "0.0.7314364",
    kind: "relay",
    label: "JSON-RPC relay operator",
    evidence:
      "Live probe, Dec 4: the account in the transaction id of ETHEREUMTRANSACTION records that auto-created five unrelated accounts and three contracts, each paid for by a different sender.",
  },
];

export function isIntermediary(
  network: Network,
  accountId: AccountId,
  list: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): boolean {
  return list.some((i) => i.network === network && i.accountId === accountId);
}
