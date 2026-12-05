"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";
import { useQuest } from "./Tips";
import type { ChipSpec } from "@/lib/labels";

/**
 * One provider around a group of chips. The first tooltip waits 400 ms; after that a
 * neighbour opens at once, and Base UI marks it data-instant so the CSS skips the animation.
 */
export function ChipTipGroup({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delay={400} closeDelay={0} timeout={400}>
      {children}
    </Tooltip.Provider>
  );
}

export function ChipTip({ chip }: { chip: ChipSpec }) {
  const quest = useQuest();
  return (
    <Tooltip.Root onOpenChange={(open) => open && quest?.complete("label")}>
      <Tooltip.Trigger className={`chip ${chip.tone}${chip.label.length > 20 ? " long" : ""}`}>{chip.label}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" align="start" sideOffset={7} collisionPadding={10}>
          <Tooltip.Popup className="tip">
            {chip.rule && <b>{chip.rule}</b>}
            {chip.detail}
            {chip.sample && <small>{chip.sample}</small>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
