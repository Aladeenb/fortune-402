// The website is the agent's public address. The agent itself runs behind an address that
// can change (a tunnel), so every paid endpoint is forwarded from here and the links we
// publish, including the ones written to HCS, never change.
//
// The target comes only from our own settings (the `settings` table, or AGENT_URL), never
// from a request. Paths are fixed by the route files and ids are checked before forwarding.

import { Pool } from "pg";

const TTL_MS = 20_000;
const TIMEOUT_MS = 55_000;

/** Request headers the agent needs. Everything else stays here. */
const REQUEST_HEADERS = ["content-type", "payment-signature", "x-payment", "x-order-secret", "authorization"];
/** Response headers the caller needs back. */
const RESPONSE_HEADERS = [
  "content-type",
  "payment-required",
  "payment-response",
  "cache-control",
  "referrer-policy",
  "access-control-expose-headers",
  "retry-after",
];

interface State {
  pool: Pool | null;
  url: string | null;
  at: number;
}
const store = globalThis as unknown as { __f402agent?: State };
const state = (): State => (store.__f402agent ??= { pool: null, url: null, at: 0 });

function validTarget(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value.trim());
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Where the agent is right now. Read from the database so a new address needs no deploy. */
async function agentUrl(): Promise<string | null> {
  const s = state();
  if (s.url && Date.now() - s.at < TTL_MS) return s.url;
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    try {
      if (!s.pool) {
        s.pool = new Pool({ connectionString: dbUrl, max: 1, connectionTimeoutMillis: 4_000, statement_timeout: 5_000 });
        // An idle client that loses its connection must not crash the server.
        s.pool.on("error", () => undefined);
      }
      const res = await s.pool.query<{ value: string }>("SELECT value FROM settings WHERE key = 'agent_url'");
      const found = validTarget(res.rows[0]?.value);
      if (found) {
        s.url = found;
        s.at = Date.now();
        return found;
      }
    } catch (err) {
      console.error(`agent address could not be read: ${err instanceof Error ? err.message : String(err)}`);
      // Fall through to the last known address or the environment.
    }
  }
  return s.url ?? validTarget(process.env.AGENT_URL);
}

function callerAddress(request: Request): string {
  // The host's proxy appends the caller's address; the last entry is the one it saw.
  return request.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ?? "";
}

const unavailable = () =>
  Response.json(
    { error: "the report service is not reachable right now", code: "agent_unavailable" },
    { status: 503, headers: { "cache-control": "no-store", "retry-after": "30" } },
  );

/** Forward one request to a fixed agent path and hand the answer back unchanged. */
export async function forward(request: Request, path: string): Promise<Response> {
  const base = await agentUrl();
  if (!base) return unavailable();

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // The agent limits quotes per caller. It believes this header only with the shared secret.
  const proxySecret = process.env.AGENT_PROXY_SECRET;
  const caller = callerAddress(request);
  if (proxySecret && caller) {
    headers.set("x-f402-proxy-secret", proxySecret);
    headers.set("x-f402-client", caller);
  }

  const search = new URL(request.url).search;
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  try {
    const res = await fetch(`${base}${path}${search}`, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const out = new Headers();
    for (const name of RESPONSE_HEADERS) {
      const value = res.headers.get(name);
      if (value) out.set(name, value);
    }
    if (!out.has("cache-control")) out.set("cache-control", "no-store");
    return new Response(res.body, { status: res.status, headers: out });
  } catch (err) {
    console.error(`agent did not answer: ${err instanceof Error ? err.message : String(err)}`);
    // The address may have changed; ask the database again on the next request.
    state().at = 0;
    return unavailable();
  }
}

const notFound = () => Response.json({ error: "not found", code: "not_found" }, { status: 404 });

export const isOrderId = (id: string) => /^ord_[0-9a-f]{32}$/.test(id);
export const isReportId = (id: string) => /^rpt_[0-9a-f]{32}$/.test(id);
export const isAccount = (id: string) => /^\d{1,5}\.\d{1,10}\.\d{1,12}$/.test(id);
export { notFound };
