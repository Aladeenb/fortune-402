import { forward, isOrderId, notFound } from "@/lib/agent-front";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Order status. Needs the order secret in a header.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return isOrderId(id) ? forward(request, `/orders/${id}`) : notFound();
}
