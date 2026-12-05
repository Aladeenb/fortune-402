import { forward, isAccount, notFound } from "@/lib/agent-front";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Paid lookup of one account, over x402.
export async function GET(request: Request, { params }: { params: Promise<{ account: string }> }) {
  const { account } = await params;
  return isAccount(account) ? forward(request, `/lookup/${account}`) : notFound();
}
