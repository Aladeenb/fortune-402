"use client";

import { useEffect, useRef } from "react";
import { REPO_URL } from "@/lib/format";
import { Ticks } from "./Ticks";

const KEY = "f402:welcome";

/** Shown once per visitor, on the first visit to the board: what the board is, in four lines. */
export function Welcome() {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(KEY)) return;
    } catch {
      return;
    }
    dialog.current?.showModal();
  }, []);

  function close() {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // Private mode: it shows again next time, which is fine.
    }
    dialog.current?.close();
  }

  return (
    <dialog ref={dialog} className="welcome" aria-labelledby="welcome-title" onClose={close}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/fortune402-mark.svg" alt="" width={120} height={120} />
      <h2 id="welcome-title">Revenue you can check</h2>
      <Ticks
        items={[
          "The board ranks paying agents on Hedera by x402 revenue.",
          "A payment from a related account cannot be counted towards rank.",
          "Every figure links to its transaction on HashScan.",
          "A review is a report on one account, paid once over x402.",
        ]}
      />
      <div className="welcome-actions">
        <button type="button" className="btn primary" onClick={close} autoFocus>
          See the board
        </button>
        <a href={`${REPO_URL}/blob/main/docs/ARCHITECTURE.md#rules-version-2`}>How it is checked</a>
      </div>
      <p className="welcome-note">
        Built on Hedera. Fortune 402 is not affiliated with, sponsored by or endorsed by Hedera Hashgraph, LLC.
      </p>
    </dialog>
  );
}
