import { forward } from "@/lib/agent-front";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Ask for a quote. Forwarded to the agent; see lib/agent-front.ts.
export const POST = (request: Request) => forward(request, "/orders");
