// HTTP surface of the signer. Only the agent talks to it, over a private connection, with
// a bearer token. It offers three operations and nothing else: publish a topic message,
// refund a payment (prepare, then submit), pay an allowlisted provider.
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import type { SignerConfig } from "./config";
import { describe } from "./config";
import type { Ledger, Mirror } from "./hedera";
import { createOps, OpError } from "./ops";
import type { StateStore } from "./store";

export interface AppDeps {
  store: StateStore;
  ledger: Ledger;
  mirror: Mirror;
  now?: () => number;
}

function tokenMatches(header: string | undefined, token: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new OpError(400, "bad_json", "request body must be JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new OpError(400, "bad_json", "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

export function createApp(config: SignerConfig, deps: AppDeps) {
  const app = new Hono();
  const ops = createOps({ config, ...deps });

  app.get("/health", (c) => c.json({ ok: true, ...describe(config) }));

  app.use("/ops/*", async (c, next) => {
    if (!tokenMatches(c.req.header("authorization"), config.token)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    if (config.disabled) return c.json({ error: "signing is switched off" }, 503);
    await next();
  });

  app.post("/ops/publish", async (c) => {
    const b = await jsonBody(c);
    return c.json(await ops.publish({ network: b.network, topic: b.topic, message: b.message, idempotencyKey: b.idempotencyKey }));
  });

  app.post("/ops/refund", async (c) => {
    const b = await jsonBody(c);
    return c.json(await ops.prepareRefund({ network: b.network, paymentConsensusTs: b.paymentConsensusTs }));
  });

  app.post("/ops/refund/submit", async (c) => {
    const b = await jsonBody(c);
    return c.json(await ops.submitRefund({ network: b.network, paymentConsensusTs: b.paymentConsensusTs }));
  });

  app.post("/ops/pay-input", async (c) => {
    const b = await jsonBody(c);
    return c.json(
      await ops.payInput({
        network: b.network,
        providerId: b.providerId,
        amountRaw: b.amountRaw,
        asset: b.asset,
        memo: b.memo,
        idempotencyKey: b.idempotencyKey,
      }),
    );
  });

  app.onError((err, c) => {
    if (err instanceof OpError) return c.json({ error: err.message, code: err.code }, err.status);
    // Unknown errors are logged by class name only, so nothing sensitive can reach a log.
    console.error(`signer: unexpected ${err instanceof Error ? err.name : "error"} on ${c.req.path}`);
    return c.json({ error: "internal error", code: "internal" }, 500);
  });

  return app;
}
