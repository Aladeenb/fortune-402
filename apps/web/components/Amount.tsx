"use client";

import NumberFlow, { type Format } from "@number-flow/react";
import type { AmountPart } from "@/lib/format";

// Figures roll when the same account's number changes (a new time window, later a live
// update). 250 ms keeps the roll inside the 300 ms budget in docs/DESIGN.md; NumberFlow's own
// default is 900 ms. A row that is new on the page mounts with its number already in place.
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const MOVE: EffectTiming = { duration: 250, easing: EASE_OUT };
const FADE: EffectTiming = { duration: 150, easing: EASE_OUT };

const USD: Format = { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 };
const PLAIN: Record<number, Format> = {
  0: { maximumFractionDigits: 0 },
  2: { minimumFractionDigits: 2, maximumFractionDigits: 2 },
};

function Flow({ value, format, suffix }: { value: number; format: Format; suffix?: string }) {
  return (
    <NumberFlow
      value={value}
      locales="en-US"
      format={format}
      suffix={suffix}
      transformTiming={MOVE}
      spinTiming={MOVE}
      opacityTiming={FADE}
      willChange={false}
    />
  );
}

function Exact({ part }: { part: AmountPart }) {
  return (
    <>
      {part.unit ? part.text.slice(0, part.text.length - part.unit.length - 1) : part.text}
      {part.unit && <span className="unit"> {part.unit}</span>}
    </>
  );
}

/** Amount lines as plain text, for long tables where nothing needs to roll. */
export function AmountText({ parts }: { parts: AmountPart[] }) {
  return (
    <>
      {parts.map((part) => (
        <span className="line" key={part.key}>
          <Exact part={part} />
        </span>
      ))}
    </>
  );
}

/** Amount lines from moneyParts(). The exact text is used whenever a number cannot hold it. */
export function Amount({ parts, stable }: { parts: AmountPart[]; stable?: boolean }) {
  return (
    <>
      {parts.map((part, i) => (
        // Keyed by asset, a figure only rolls into another figure of the same asset. `stable`
        // keys by position instead, for a total that stays the same total across networks.
        <span className="line" key={stable ? i : part.key} title={part.value === null ? part.text : undefined}>
          {part.value === null ? (
            <Exact part={part} />
          ) : (
            <Flow
              value={part.value}
              format={part.kind === "usd" ? USD : (PLAIN[part.places] ?? PLAIN[2]!)}
              suffix={part.unit ? ` ${part.unit}` : undefined}
            />
          )}
        </span>
      ))}
    </>
  );
}

/** A whole-number count (payers, payments) that rolls the same way. */
export function Count({ value }: { value: number }) {
  return <Flow value={Number.isFinite(value) ? value : 0} format={PLAIN[0]!} />;
}
