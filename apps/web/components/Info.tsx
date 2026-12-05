"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";
import { useQuest } from "./Tips";

interface Props {
  /** What the bubble is about, for screen readers when the trigger is the "i" alone. */
  label: string;
  /** The bubble's content. It wraps at 300 px. */
  content: ReactNode;
  /** Text before the "i"; the two form one trigger ("Set aside ⓘ"). */
  children?: ReactNode;
  small?: boolean;
}

/** A small circled "i" that opens a black bubble on hover and on focus. */
export function Info({ label, content, children, small }: Props) {
  const quest = useQuest();
  return (
    <Tooltip.Root onOpenChange={(open) => open && quest?.complete("label")}>
      <Tooltip.Trigger className="info" aria-label={children ? undefined : label}>
        {children}
        <span className={small ? "ico sm" : "ico"} aria-hidden="true">
          i
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" align="start" sideOffset={8} collisionPadding={10}>
          <Tooltip.Popup className="tip">{content}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Many "i"s on one page share one provider: once one is open, a neighbour opens at once. */
export function InfoGroup({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delay={150} closeDelay={0} timeout={400}>
      {children}
    </Tooltip.Provider>
  );
}
