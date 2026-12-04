// The CPA agent: orders, x402 payment, verification, reports, ledger.
// It holds no keys. Anything that needs a signature goes to apps/signer.
// Endpoints arrive with A3 to A8 (docs/ARCHITECTURE.md section 7); this is the skeleton.
import { serve } from "@hono/node-server";
import { Hono } from "hono";

const port = Number(process.env.AGENT_PORT ?? 8787);
const signerUrl = process.env.SIGNER_URL ?? "http://127.0.0.1:8788";

const app = new Hono();

app.get("/health", async (c) => {
  let signer: "ok" | "unreachable" = "unreachable";
  try {
    const res = await fetch(`${signerUrl}/health`, { signal: AbortSignal.timeout(2000) });
    if (res.ok) signer = "ok";
  } catch {
    // reported below
  }
  return c.json({ ok: true, signer });
});

serve({ fetch: app.fetch, port }, () => {
  console.log(`agent: listening on :${port}; signer at ${signerUrl}`);
});
