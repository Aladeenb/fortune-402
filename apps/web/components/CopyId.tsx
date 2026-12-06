"use client";

import { useState } from "react";
import { toast } from "sonner";

/** A round icon button that copies an account id. It sits beside the id, never inside a link. */
async function copyId(id: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(id);
    toast.success(`${id} copied`);
    return true;
  } catch {
    toast.error("Could not copy. Select the id and copy it by hand.");
    return false;
  }
}

/** The id itself, as text that copies on click: the account page's headline. */
export function CopyText({ id }: { id: string }) {
  return (
    <button type="button" className="copy-text" onClick={() => void copyId(id)} title="Copy the id">
      {id}
    </button>
  );
}

export function CopyId({ id, className }: { id: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!(await copyId(id))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <button
      type="button"
      className={className ? `copy-id ${className}` : "copy-id"}
      onClick={copy}
      aria-label={`Copy ${id}`}
      title="Copy the id"
    >
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
        {copied ? (
          <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <>
            <rect x="5.5" y="5.5" width="8" height="8" rx="2" />
            <path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" />
          </>
        )}
      </svg>
    </button>
  );
}
