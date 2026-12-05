import { forward } from "@/lib/agent-front";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The agent's own ledger as JSON.
export const GET = (request: Request) => forward(request, "/ledger");
