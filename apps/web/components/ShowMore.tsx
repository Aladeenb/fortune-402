"use client";

import { useState, type ReactNode } from "react";

/**
 * A long table, folded: rows with the class "more" stay hidden until the button is pressed.
 * Every row is rendered on the server; the button only shows or hides the rest.
 */
export function ShowMore({ total, limit, noun, children }: { total: number; limit: number; noun: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (total <= limit) return <>{children}</>;
  return (
    <div className="show-more" data-open={open}>
      {children}
      <div className="show-more-bar">
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? `Show the first ${limit}` : `Show all ${total} ${noun}`}
        </button>
      </div>
    </div>
  );
}
