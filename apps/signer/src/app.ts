// HTTP surface of the signer. Only the agent talks to it, over a private connection, with
// a bearer token. The three operations (publish, refund, payInput) arrive in A9; until
// then they answer 501 so the agent can be wired against the final routes.
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type { SignerConfig } from "./config";
import { describe } from "./config";

function tokenMatches(header: string | undefined, token: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function createApp(config: SignerConfig) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true, ...describe(config) }));

  app.use("/ops/*", async (c, next) => {
    if (!tokenMatches(c.req.header("authorization"), config.token)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    if (config.disabled) return c.json({ error: "signing is switched off" }, 503);
    await next();
  });

  for (const op of ["publish", "refund", "pay-input"]) {
    app.post(`/ops/${op}`, (c) => c.json({ error: `${op} is not built yet (A9)` }, 501));
  }

  return app;
}
