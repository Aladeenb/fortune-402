import { forward, isReportId, notFound } from "@/lib/agent-front";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// A stored report as JSON. A private one needs the order secret in a header.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return isReportId(id) ? forward(request, `/reports/${id}`) : notFound();
}
