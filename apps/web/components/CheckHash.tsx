"use client";

import { useState } from "react";
import { verifyReport } from "@fortune402/books";
import type { Report } from "@fortune402/shared";
import type { Json } from "@/lib/paid";
import { CopyButton } from "./CopyButton";
import { useQuest } from "./Tips";

/**
 * Check the hash: this browser hashes the report it shows (canonical JSON, SHA-256) and
 * compares the result with the hash the report carries, the same hash that went to HCS.
 */
export function HashActions({ report, sha256, id, isPublic }: { report: Json; sha256: string | null; id: string; isPublic: boolean }) {
  const [result, setResult] = useState<boolean | null>(null);
  const quest = useQuest();

  function check() {
    try {
      setResult(verifyReport(report as unknown as Report));
      quest?.complete("hash");
    } catch {
      setResult(false);
    }
  }

  function download() {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${id || "report"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <div className="actions">
        <button type="button" className="btn primary" onClick={check} disabled={!sha256}>
          Check the hash
        </button>
        {isPublic ? (
          <a className="btn" href={`/reports/${id}`} download={`${id}.json`}>
            Download
          </a>
        ) : (
          <button type="button" className="btn" onClick={download}>
            Download
          </button>
        )}
        {sha256 && (
          <CopyButton value={sha256} done="Hash copied">
            Copy hash
          </CopyButton>
        )}
      </div>
      {result !== null && (
        <p className={result ? "hash-result ok arrive" : "hash-result bad arrive"} role="status">
          {result
            ? "Hashed in this browser: it matches the SHA-256 above."
            : "Hashed in this browser: it does not match. Do not rely on this copy."}
        </p>
      )}
    </>
  );
}
