// Checks and messages for the buyer script (scripts/buy.ts). No key is read here.

export const BUYER_MIRROR_URLS: Record<"testnet" | "mainnet", string> = {
  testnet: "https://testnet.mirrornode.hedera.com",
  mainnet: "https://mainnet.mirrornode.hedera.com",
};

/**
 * - ok: the account has a key on the ledger and can sign a payment.
 * - hollow: the account exists and has no key yet.
 * - missing: the mirror node does not know the account on this network.
 * - unchecked: the mirror node could not be asked; the payment is tried anyway.
 */
export type BuyerKeyStatus = "ok" | "hollow" | "missing" | "unchecked";

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/**
 * Ask the mirror node whether the paying account has a key.
 *
 * An account created by a transfer to an alias, which is how a faucet creates one, is
 * "hollow": it holds a balance and has no key until it signs one transaction of its own.
 * The facilitator checks a payment's signature against the account's key on the ledger,
 * so it rejects a hollow account's payment with
 * `invalid_exact_hedera_payload_signature_invalid`, however correct the key is.
 */
export async function buyerKeyStatus(fetchFn: FetchLike, mirrorUrl: string, account: string): Promise<BuyerKeyStatus> {
  let res: Response;
  try {
    res = await fetchFn(`${mirrorUrl.replace(/\/+$/, "")}/api/v1/accounts/${account}?transactions=false`, {
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return "unchecked";
  }
  if (res.status === 404) return "missing";
  if (!res.ok) return "unchecked";
  try {
    const body = (await res.json()) as { key?: { key?: unknown } | null };
    if (body.key === null) return "hollow";
    return typeof body.key?.key === "string" && body.key.key.length > 0 ? "ok" : "unchecked";
  } catch {
    return "unchecked";
  }
}

export function hollowAccountMessage(account: string): string {
  return [
    `account ${account} has no key on the ledger yet, so its payment would be rejected.`,
    "It was created by a transfer (a faucet does this) and is a \"hollow\" account until it signs one transaction of its own.",
    "The facilitator checks the payment's signature against the key on the ledger and answers",
    "invalid_exact_hedera_payload_signature_invalid while there is none.",
    `Fix: send any one transaction from ${account} signed with its key, for example a transfer of 1 tinybar to another account`,
    "from a wallet or the Hedera portal. Then run this again. Nothing was ordered and nothing was paid.",
  ].join("\n     ");
}

/**
 * A plain sentence for an answer that only means "not now". Null for every other status:
 * the caller prints what the agent said.
 */
export function busyMessage(status: number, step: "order" | "pay", code?: unknown): string | null {
  if (status !== 429 && status !== 503) return null;
  const charged =
    step === "order"
      ? "Nothing was ordered and nothing was paid."
      : "No report was started. Nothing is owed unless a transfer shows on HashScan; the order status tells.";
  if (status === 429) {
    const why =
      code === "too_many_quotes"
        ? "this address has asked for too many quotes in the last ten minutes"
        : code === "too_many_unpaid_orders"
          ? "too many unpaid orders are open at the agent right now"
          : "the agent is receiving too many requests right now";
    return `the agent is busy: ${why}. ${charged} Wait a few minutes and run this again.`;
  }
  const why =
    code === "queue_full"
      ? "its report queue is full"
      : code === "not_indexed"
        ? "it has not indexed this network yet"
        : "it is not available right now";
  return `the agent cannot take this at the moment: ${why}. ${charged} Try again in a few minutes.`;
}
