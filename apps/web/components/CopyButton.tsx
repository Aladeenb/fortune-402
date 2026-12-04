"use client";

import { toast } from "sonner";

interface Props {
  value: string;
  /** Toast text on success, for example "Snippet copied". */
  done: string;
  className?: string;
  children: string;
}

export function CopyButton({ value, done, className, children }: Props) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(done);
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  }

  return (
    <button type="button" className={className ?? "btn"} onClick={copy}>
      {children}
    </button>
  );
}
