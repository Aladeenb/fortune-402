import { NextResponse } from "next/server";
import { agentGet } from "@/lib/agent-call";
import { hashscanTx } from "@/lib/format";
import { arr, exactAmount, ledgerEntry } from "@/lib/paid";
import type { LatestEvent } from "@/components/Latest";

// The strip under the navbar. Today its only source is the agent's own books on Hedera
// testnet: each receipt is a review sold. New agents and rank changes need history the
// board does not keep yet, so they are not reported rather than guessed.
export const revalidate = 60;

const DAY_S = 86_400;

function ago(ts: string, now: number): string {
  const s = Math.max(0, now - Number(ts));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  return `${Math.round(s / 3600)} h`;
}

export async function GET() {
  const ledger = await agentGet("/ledger", "?network=testnet");
  const book = ledger.status === 200 ? ledger.body : null;
  const now = Date.now() / 1000;
  const events: LatestEvent[] = arr(book?.entries)
    .flatMap((e) => ledgerEntry(e) ?? [])
    .filter((e) => e.kind === "receipt" && e.ts && e.counterparty && now - Number(e.ts) < DAY_S)
    .sort((a, b) => Number(b.ts) - Number(a.ts))
    .slice(0, 10)
    .map((e) => ({
      kind: "sold" as const,
      text: "Review sold",
      account: e.counterparty!,
      detail: e.amountRaw && e.asset ? exactAmount("testnet", e.asset, e.amountRaw) : null,
      ago: ago(e.ts!, now),
      href: hashscanTx("testnet", e.ts!) ?? "https://hashscan.io/testnet",
      external: true,
    }));
  return NextResponse.json({ events });
}
