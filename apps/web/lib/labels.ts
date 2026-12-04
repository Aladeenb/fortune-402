// Neutral wording for rules. Source of meaning: docs/ARCHITECTURE.md section 6.
// A hard link reads "related-party or self-test"; no link reads "no link found".

import type { HardRule, Indicator, IndicatorRule, Link } from "@fortune402/shared";
import type { BoardRow } from "./data";
import { plural } from "./format";

export type Tone = "red" | "amber" | "green" | "plain";

export interface ChipSpec {
  key: string;
  tone: Tone;
  label: string;
  /** Rule code shown in the tooltip, when a rule produced the chip. */
  rule: string | null;
  detail: string;
  sample: string | null;
}

const HARD_LABEL: Record<HardRule, string> = {
  R0: "payer created the seller",
  R1a: "payer created by seller",
  R1b: "shared creator",
  R1c: "payer funded by seller",
};

const INDICATOR_LABEL: Record<IndicatorRule, string> = {
  R2: "single-seller payer",
  R3: "timer-like",
  R4: "two-way flow",
  R5: "one main payer",
};

export function linkLabel(link: Link): string {
  if (link.kind === "inconclusive") return "inconclusive link";
  return HARD_LABEL[link.rule];
}

export function linkSentence(link: Link): string {
  if (link.kind === "inconclusive") {
    return `The paying account ${link.payer} and this account were created by the same intermediary. That is inconclusive and moves no revenue.`;
  }
  switch (link.rule) {
    case "R0":
      return `The paying account ${link.payer} created this account.`;
    case "R1a":
      return `The paying account ${link.payer} was created by this account.`;
    case "R1b":
      return `The paying account ${link.payer} and this account have the same creator, and that creator is not an intermediary.`;
    case "R1c":
      return `This account supplied the initial balance of ${link.payer} in its creation transaction.`;
  }
}

function indicatorChip(ind: Indicator, i: number): ChipSpec {
  return {
    key: `ind-${ind.rule}-${i}`,
    tone: "amber",
    label: INDICATOR_LABEL[ind.rule],
    rule: ind.rule,
    detail: ind.text,
    sample: `Sample: ${plural(ind.sampleSize, "payment", "payments")}. Descriptive only; it moves no revenue.`,
  };
}

/** Chips for one board row, most consequential first. */
export function rowChips(row: BoardRow): ChipSpec[] {
  const chips: ChipSpec[] = [];
  const seen = new Set<string>();
  for (const link of row.links) {
    const key = `${link.kind}-${link.rule}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chips.push(
      link.kind === "related"
        ? {
            key,
            tone: "red",
            label: linkLabel(link),
            rule: link.rule,
            detail: `Related-party or self-test. ${linkSentence(link)} Revenue from that payer is set aside.`,
            sample: null,
          }
        : { key, tone: "plain", label: linkLabel(link), rule: link.rule, detail: linkSentence(link), sample: null },
    );
  }
  row.books.indicators.forEach((ind, i) => chips.push(indicatorChip(ind, i)));
  if (row.books.notEnoughHistory) {
    chips.push({
      key: "history",
      tone: "plain",
      label: "not enough history",
      rule: null,
      detail: "Fewer than three payers or five payments in this window.",
      sample: `Sample: ${plural(row.books.payerCount, "payer", "payers")}, ${plural(row.books.paymentCount, "payment", "payments")}.`,
    });
  }
  if (chips.length === 0) {
    chips.push({
      key: "none",
      tone: "green",
      label: "no link found",
      rule: null,
      detail: "No account-creation link between this seller and its payers. This is not proof that the payers are independent.",
      sample: null,
    });
  }
  return chips;
}
