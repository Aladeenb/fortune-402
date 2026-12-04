"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ChipSpec } from "@/lib/labels";

// Tooltip rule from docs/DESIGN.md: the first tooltip waits before opening and fades in from
// its chip. Moving to a neighbouring chip opens that one at once, with no animation.
// The "warm" state is shared by every chip on the page.
const WAIT_MS = 400;
const WARM_MS = 300;
let openCount = 0;
let lastClosedAt = Number.NEGATIVE_INFINITY;

type Phase = "closed" | "animated" | "instant";

export function ChipTip({ chip }: { chip: ChipSpec }) {
  const id = useId();
  const [phase, setPhase] = useState<Phase>("closed");
  const isOpen = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function open(next: Phase) {
    if (isOpen.current) return;
    isOpen.current = true;
    openCount += 1;
    setPhase(next);
  }

  function show() {
    if (isOpen.current || timer.current) return;
    const warm = openCount > 0 || performance.now() - lastClosedAt < WARM_MS;
    if (warm) {
      open("instant");
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      open("animated");
    }, WAIT_MS);
  }

  function hide() {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!isOpen.current) return;
    isOpen.current = false;
    openCount -= 1;
    lastClosedAt = performance.now();
    setPhase("closed");
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (isOpen.current) {
        isOpen.current = false;
        openCount -= 1;
      }
    },
    [],
  );

  return (
    <span className="tip-anchor" onPointerEnter={show} onPointerLeave={hide}>
      <button
        type="button"
        className={`chip ${chip.tone}`}
        aria-describedby={phase === "closed" ? undefined : id}
        aria-expanded={phase !== "closed"}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(e) => {
          if (e.key === "Escape") hide();
        }}
      >
        {chip.label}
      </button>
      {phase !== "closed" && (
        <span role="tooltip" id={id} className={phase === "animated" ? "tip anim" : "tip"}>
          {chip.rule && <b>{chip.rule}</b>}
          {chip.detail}
          {chip.sample && <small>{chip.sample}</small>}
        </span>
      )}
    </span>
  );
}
