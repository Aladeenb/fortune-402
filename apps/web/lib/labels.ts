// Neutral wording for rules. Source of meaning: docs/ARCHITECTURE.md section 6.
// A hard link reads "related-party or self-test"; no link reads "no link found".

import type { HardRule, Indicator, IndicatorRule, Link } from "@fortune402/shared";
import type { BoardRow } from "./data";
import { formatCount, plural } from "./format";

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
  R1d: "payer created through seller",
  R1e: "seller created through payer",
  R1f: "shared ancestor",
};

const INDICATOR_LABEL: Record<IndicatorRule, string> = {
  R2: "single-seller payer",
  R3: "timer-like",
  R4: "two-way flow",
  R5: "one main payer",
  R6: "payers created by one account",
};

/** "A was created by B, and B by C": the creation steps behind a chain link. */
function pathText(link: Link): string {
  return (link.path ?? []).map((s) => `${s.account} was created by ${s.creator}`).join("; ");
}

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
    case "R1d":
      return `The paying account ${link.payer} traces back to this account in ${plural(link.path?.length ?? 0, "creation step", "creation steps")}: ${pathText(link)}.`;
    case "R1e":
      return `This account traces back to the paying account ${link.payer} in ${plural(link.path?.length ?? 0, "creation step", "creation steps")}: ${pathText(link)}.`;
    case "R1f":
      return `The paying account ${link.payer} and this account both trace back to ${link.sharedAncestor ?? "one account"}, which is not an intermediary: ${pathText(link)}.`;
  }
}

/** What an R6 cluster means for the figures, in one place so the board and the account page agree. */
export const CLUSTER_NOTE =
  "They are counted as one independent payer. Their payments stay in external revenue: a seller cannot refuse a payment, and someone else may have created those accounts.";

export function clusterSentence(ind: Indicator): string {
  const n = formatCount(ind.payerCount ?? 0);
  return `${n} of this account's payers trace back to one account${ind.creator ? `, ${ind.creator}` : ""}, which created them directly or through accounts it created.`;
}

function indicatorChip(ind: Indicator, i: number): ChipSpec {
  if (ind.rule === "R6") {
    return {
      key: `ind-${ind.rule}-${i}`,
      tone: "amber",
      label: ind.text,
      rule: ind.rule,
      detail: `${clusterSentence(ind)} ${CLUSTER_NOTE}`,
      sample: `Sample: ${plural(ind.sampleSize, "payment", "payments")}. Descriptive only; it moves no revenue between buckets.`,
    };
  }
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
      detail: "Fewer than three independent payers or five payments in this window. A cluster of payers created by one account counts as one.",
      sample: `Sample: ${plural(row.books.payerCount, "independent payer", "independent payers")}, ${plural(row.books.paymentCount, "payment", "payments")}.`,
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
