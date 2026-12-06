// Server pages read the agent through the same forwarder the public endpoints use, so a
// page and `curl` always see the same answer. Read-only: GET, no headers, no secrets.

import { cache } from "react";
import { forward } from "./agent-front";
import { obj, type Json } from "./paid";

export interface AgentAnswer {
  /** HTTP status from the agent; 503 when it could not be reached at all. */
  status: number;
  /** The JSON object it returned, or null when the body was not a JSON object. */
  body: Json | null;
}

/**
 * Answers kept for a short while, per path and query. Order and Books open with the agent's health,
 * and Books with its ledger; each read crosses the agent's tunnel. Only a good answer is kept, so
 * an agent that comes back shows at once. The ledger changes only when the agent is paid or refunds.
 */
const TTL_MS: Record<string, number> = { "/health": 30_000, "/ledger": 15_000 };
const kept = new Map<string, { at: number; answer: AgentAnswer }>();

/** GET one fixed agent path. Never throws. Repeated calls in one request are made once. */
export const agentGet = cache(async (path: string, search = ""): Promise<AgentAnswer> => {
  const ttl = TTL_MS[path];
  const key = `${path}${search}`;
  const hit = ttl ? kept.get(key) : undefined;
  if (ttl && hit && Date.now() - hit.at < ttl) return hit.answer;
  const answer = await read(path, search);
  if (ttl && answer.status === 200 && answer.body !== null) kept.set(key, { at: Date.now(), answer });
  return answer;
});

async function read(path: string, search: string): Promise<AgentAnswer> {
  try {
    const res = await forward(new Request(`http://agent.internal${path}${search}`), path);
    let body: Json | null = null;
    try {
      body = obj(await res.json());
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } catch (err) {
    console.error(`agent could not be read: ${err instanceof Error ? err.message : String(err)}`);
    return { status: 503, body: null };
  }
}
