"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * "Live": the board reads the ledger again every `seconds`. The ring fills from empty to full
 * once per interval, so it shows how long until the next read.
 */
export function Live({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return (
    <span className="live">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7" fill="none" stroke="var(--rule)" strokeWidth="2.5" />
        <circle className="live-ring" cx="9" cy="9" r="7" fill="none" stroke="var(--clean)" strokeWidth="2.5" style={{ animationDuration: `${seconds}s` }} />
      </svg>
      Live
    </span>
  );
}
