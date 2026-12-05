import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import type { PaymentRequired, SettleResponse } from "@x402/core/types";
import { canonicalJson } from "@fortune402/books";
import { Crash, HttpError } from "./cpa";
import type { Cpa } from "./cpa";
import type { Requirements } from "./payment";

// HTTP surface of the agent (docs/ARCHITECTURE.md section 7). Everything it returns is
// JSON; nothing here renders user or model text as markup.

/**
 * The order secret travels in a header only: `x-order-secret` or `Authorization: Bearer`.
 * Never in the query string, where it would end up in logs, history and referrers.
 */
function secretOf(c: Context): string | undefined {
  const header = c.req.header("x-order-secret");
  if (header) return header;
  const auth = c.req.header("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice("Bearer ".length);
  return undefined;
}

/** For anything that is the purchaser's alone: never stored by a cache, never sent on as a referrer. */
function privateResponse(c: Context): void {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
}

function paymentHeader(c: Context): string | undefined {
  return c.req.header("payment-signature") ?? c.req.header("x-payment") ?? undefined;
}

/** The x402 v2 answer to a request that still has to be paid: status 402, the quote in a header and in the body. */
function paymentRequired(
  c: Context,
  r: { requirements: Requirements; resource: string; error?: string },
  description: string,
) {
  const body: PaymentRequired = {
    x402Version: 2,
    ...(r.error ? { error: r.error } : {}),
    resource: { url: r.resource, description, mimeType: "application/json" },
    accepts: [r.requirements],
  };
  c.header("PAYMENT-REQUIRED", encodePaymentRequiredHeader(body));
  c.header("Cache-Control", "no-store");
  return c.json(body, 402);
}

function settledHeader(c: Context, settled: { transaction: string; network: string } | null): void {
  if (!settled) return;
  // `payer` is left out on purpose: the purchaser is read from the mirror node, never from a header.
  const res = { success: true, transaction: settled.transaction, network: settled.network } as SettleResponse;
  c.header("PAYMENT-RESPONSE", encodePaymentResponseHeader(res));
  c.header("Access-Control-Expose-Headers", "PAYMENT-RESPONSE");
}

/** How many quotes one client may ask for in a window, so one caller cannot fill the global unpaid-order cap. */
export interface QuoteLimit {
  max: number;
  windowMs: number;
  /** True when a proxy we run sits in front and appends the caller's address to `x-forwarded-for`. */
  trustProxy: boolean;
  /**
   * Shared with our own website, which forwards requests to the agent. A request carrying
   * it in `x-f402-proxy-secret` may name the real caller in `x-f402-client`.
   */
  proxySecret?: string;
  now?: () => number;
}

const DEFAULT_QUOTE_LIMIT: QuoteLimit = {
  max: 5,
  windowMs: 10 * 60_000,
  trustProxy: process.env.TRUST_PROXY === "1",
  proxySecret: (process.env.AGENT_PROXY_SECRET ?? "").length >= 32 ? process.env.AGENT_PROXY_SECRET : undefined,
};

function sameSecret(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * One key per caller. An IPv4-mapped address is read as IPv4, and an IPv6 address is cut to
 * its /64, because one caller usually holds a whole /64 and could otherwise rotate through it.
 */
export function clientKey(address: string): string {
  let a = address.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (a.startsWith("::ffff:") && a.includes(".")) a = a.slice("::ffff:".length);
  if (!a.includes(":")) return a;
  const [head = "", tail = ""] = a.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = a.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return full.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

function clientOf(c: Context, trustProxy: boolean, proxySecret?: string): string {
  if (proxySecret && sameSecret(c.req.header("x-f402-proxy-secret"), proxySecret)) {
    const named = c.req.header("x-f402-client")?.trim();
    if (named) return clientKey(named);
  }
  if (trustProxy) {
    // The last entry is the one our own proxy added; earlier ones are whatever the caller sent.
    const last = c.req.header("x-forwarded-for")?.split(",").pop()?.trim();
    if (last) return clientKey(last);
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return clientKey(incoming?.socket?.remoteAddress ?? "unknown");
}

/** Hard cap on callers tracked at once. Past it, a caller we are not already tracking is refused. */
const MAX_TRACKED_CLIENTS = 10_000;
const SWEEP_EVERY_MS = 60_000;

export function createApp(cpa: Cpa, quoteLimit: QuoteLimit = DEFAULT_QUOTE_LIMIT) {
  const app = new Hono();
  const quotes = new Map<string, number[]>();
  const now = quoteLimit.now ?? Date.now;

  let lastSweep = now();

  function takeQuoteSlot(client: string): boolean {
    const since = now() - quoteLimit.windowMs;
    // Swept at most once a minute, so a flood of new callers cannot make every request walk the map.
    if (now() - lastSweep >= SWEEP_EVERY_MS) {
      lastSweep = now();
      for (const [key, times] of quotes) if (times.every((t) => t <= since)) quotes.delete(key);
    }
    const known = quotes.get(client);
    if (!known && quotes.size >= MAX_TRACKED_CLIENTS) return false;
    const recent = (known ?? []).filter((t) => t > since);
    if (recent.length >= quoteLimit.max) {
      quotes.set(client, recent);
      return false;
    }
    recent.push(now());
    quotes.set(client, recent);
    return true;
  }

  app.onError((err, c) => {
    if (/^\/(orders|reports)(\/|$)/.test(c.req.path)) privateResponse(c);
    if (err instanceof HttpError) {
      return c.json({ error: err.message, code: err.code, ...err.extra }, err.status as 400);
    }
    if (!(err instanceof Crash)) console.error("agent: request failed:", err);
    return c.json({ error: "internal error", code: "internal" }, 500);
  });

  app.get("/health", async (c) => c.json(await cpa.health()));

  app.post("/orders", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new HttpError(400, "bad_json", "the body must be JSON");
    }
    if (!takeQuoteSlot(clientOf(c, quoteLimit.trustProxy, quoteLimit.proxySecret))) {
      throw new HttpError(429, "too_many_quotes", "too many quotes from this address; pay or wait for one to expire");
    }
    const res = await cpa.createOrder(body);
    privateResponse(c);
    return c.json(res.body, res.status as 200);
  });

  app.post("/orders/:id/pay", async (c) => {
    const res = await cpa.pay(c.req.param("id"), paymentHeader(c));
    if (res.kind === "payment_required") return paymentRequired(c, res, "Fortune 402 limited-scope review report");
    settledHeader(c, res.settled);
    privateResponse(c);
    return c.json(res.body, 202);
  });

  app.get("/orders/:id", async (c) => {
    privateResponse(c);
    return c.json(await cpa.getOrder(c.req.param("id"), secretOf(c)));
  });

  app.get("/reports/:id", async (c) => {
    const { row, report } = await cpa.getReport(c.req.param("id"), secretOf(c));
    if (row.visibility !== "public") privateResponse(c);
    if (c.req.query("envelope") !== undefined) {
      return c.json({ report, visibility: row.visibility, hcs: cpa.hcsOf(row) });
    }
    // The stored canonical form, byte for byte: hash everything but `sha256` to check it.
    return c.body(canonicalJson(report), 200, { "content-type": "application/json; charset=utf-8" });
  });

  app.get("/lookup/:account", async (c) => {
    const res = await cpa.lookup(c.req.query("network") ?? "testnet", c.req.param("account"), paymentHeader(c));
    if (res.kind === "payment_required") return paymentRequired(c, res, "Fortune 402 account lookup");
    settledHeader(c, res.settled);
    return c.json(res.body);
  });

  app.get("/ledger", async (c) => {
    const network = c.req.query("network") ?? "testnet";
    cpa.networkConfig(network);
    return c.json(await cpa.ledger(network as "testnet" | "mainnet"));
  });

  return app;
}
