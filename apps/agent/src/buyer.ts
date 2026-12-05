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

export const ORDER_ID = /^ord_[0-9a-f]{32}$/;

/** An order as the buyer script works with it: what `POST /orders` answers with, plus its state. */
export interface QuotedOrder {
  order_id: string;
  order_secret: string;
  network: "testnet" | "mainnet";
  subject: string;
  visibility_requested: "public" | "private";
  asset: string;
  price_raw: string;
  pay_to: string;
  expires_at: string;
  pay_url: string;
  status_url: string;
  state: string;
}

/**
 * Turn the answer of `GET /orders/{id}` into the order the script pays, for an order that
 * was created somewhere else (the website's order page). Throws when the answer is not
 * that order: nothing is paid on a guess.
 */
export function orderFromStatus(agentUrl: string, id: string, secret: string, status: unknown): QuotedOrder {
  const s = (status && typeof status === "object" ? status : {}) as Record<string, unknown>;
  const text = (key: string, pattern: RegExp): string => {
    const v = s[key];
    if (typeof v !== "string" || !pattern.test(v)) throw new Error(`the agent's answer for order ${id} has no usable ${key}`);
    return v;
  };
  if (!ORDER_ID.test(id)) throw new Error("the order id must be ord_ followed by 32 hex characters");
  if (s.order_id !== id) throw new Error(`the agent answered for a different order than ${id}`);
  const base = agentUrl.replace(/\/+$/, "");
  return {
    order_id: id,
    order_secret: secret,
    network: text("network", /^(testnet|mainnet)$/) as "testnet" | "mainnet",
    subject: text("subject", /^\d+\.\d+\.\d+$/),
    visibility_requested: text("visibility_requested", /^(public|private)$/) as "public" | "private",
    asset: text("asset", /^\d+\.\d+\.\d+$/),
    price_raw: text("price_raw", /^\d+$/),
    pay_to: text("pay_to", /^\d+\.\d+\.\d+$/),
    expires_at: text("expires_at", /^\d{4}-\d{2}-\d{2}T/),
    pay_url: `${base}/orders/${id}/pay`,
    status_url: `${base}/orders/${id}`,
    state: text("state", /^[A-Z_]+$/),
  };
}

/**
 * What to do with an order that already exists: pay it, wait for it (it is paid or being
 * paid: paying again would be refused, and is never charged twice), or stop.
 */
export function existingOrderStep(state: string): "pay" | "wait" | "expired" {
  if (state === "QUOTED") return "pay";
  if (state === "EXPIRED") return "expired";
  return "wait";
}
