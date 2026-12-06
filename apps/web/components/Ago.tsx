"use client";

import { useEffect, useState } from "react";
import type { ConsensusTs } from "@fortune402/shared";
import { agoText, formatShortTs } from "@/lib/format";

/**
 * A ledger time as "3 min ago" when it is within a day, else "Dec 3 17:42 UTC". The server
 * renders the absolute time; the browser switches to the relative one and keeps it current
 * every 30 seconds.
 */
export function Ago({ ts, prefix = "" }: { ts: ConsensusTs; prefix?: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const text = now === null ? `${formatShortTs(ts)} UTC` : agoText(ts, now);
  return (
    <>
      {prefix}
      <time dateTime={new Date(Number.parseInt(ts, 10) * 1000).toISOString()} suppressHydrationWarning>
        {text}
      </time>
    </>
  );
}
