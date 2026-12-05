import { forward, isOrderId, notFound } from "@/lib/agent-front";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Pay for an order over x402. The payment headers pass through untouched.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return isOrderId(id) ? forward(request, `/orders/${id}/pay`) : notFound();
}
