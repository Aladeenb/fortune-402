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

/** GET one fixed agent path. Never throws. Repeated calls in one request are made once. */
export const agentGet = cache(async (path: string, search = ""): Promise<AgentAnswer> => {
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
});
