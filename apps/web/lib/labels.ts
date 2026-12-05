// Neutral wording for rules. Source of meaning: docs/ARCHITECTURE.md section 6.
// A chip is one to three words (brand kit v1); its full sentence is in the tooltip.

import { INDICATOR_THRESHOLDS } from "@fortune402/books";
import type { SingleSellerPayers, TwoWayFlow, TwoWayPayer } from "@fortune402/books";
import type { AssetId, HardRule, Indicator, IndicatorRule, Link, Network } from "@fortune402/shared";
import type { BoardRow } from "./data";
import { assetSymbol, formatCount, moneyText, percentText, plural } from "./format";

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
  R0: "Payer made seller",
  R1a: "Seller made payer",
  R1b: "Shared creator",
  R1c: "Seller funded payer",
  R1d: "Seller's chain",
  R1e: "Payer's chain",
  R1f: "Shared ancestor",
};

const INDICATOR_LABEL: Record<IndicatorRule, string> = {
  R2: "Captive payers",
  R3: "Timer-like",
  R4: "2-way flow",
  R5: "One main payer",
  R6: "Payer cluster",
};

/** "A was created by B, and B by C": the creation steps behind a chain link. */
function pathText(link: Link): string {
  return (link.path ?? []).map((s) => `${s.account} was created by ${s.creator}`).join("; ");
}

export function linkLabel(link: Link): string {
  if (link.kind === "inconclusive") return "Unclear link";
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

/** The short line beside a link's chip on the account page; the full sentence is its tooltip. */
export function linkShort(link: Link): string {
  if (link.kind === "inconclusive") return `Same creator as ${link.payer}`;
  switch (link.rule) {
    case "R0":
      return `${link.payer} created this account`;
    case "R1a":
      return `This account created ${link.payer}`;
    case "R1b":
      return `Same creator as ${link.payer}`;
    case "R1c":
      return `This account funded ${link.payer}`;
    case "R1d":
      return `${link.payer} traces back to this account`;
    case "R1e":
      return `This account traces back to ${link.payer}`;
    case "R1f":
      return `Both trace back to ${link.sharedAncestor ?? "one account"}`;
  }
}

/** Chip text for an indicator rule. */
export function indicatorLabel(rule: IndicatorRule): string {
  return INDICATOR_LABEL[rule];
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
      label: INDICATOR_LABEL.R6,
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

const MIN_EACH_WAY = INDICATOR_THRESHOLDS.twoWay.minPaymentsEachWay;
const MIN_SINGLE = INDICATOR_THRESHOLDS.singleSeller.minPayments;

/** One plain sentence per indicator, for wherever a page explains its method. */
export const INDICATOR_DEFINITIONS: readonly string[] = [
  `Two-way flow (R4): the account also paid one of its payers in the same window, directly or through one other account, with at least ${MIN_EACH_WAY} payments each way or at least half of the amount coming back.`,
  `Single-seller payer (R2): a payer that made ${MIN_SINGLE} or more indexed payments in the window, every one of them to this account.`,
  "Payer cluster (R6): two or more payers created by one account, counted as one independent payer.",
];

/** What an indicator is and is not. Shown with every one of them. */
export const INDICATOR_NOTE =
  "Indicators describe what was observed, and honest trade shows them too: two services that buy from each other, or a first customer. They never move revenue between buckets and never change the ranking.";

/** "48% of external revenue", or one share per asset when the account earned in more than one. */
export function shareText(network: Network, shareBps: Record<AssetId, number>): string {
  const entries = Object.entries(shareBps);
  if (entries.length <= 1) return `${percentText(entries[0]?.[1] ?? 0)} of external revenue`;
  return `${entries.map(([asset, bps]) => `${percentText(bps)} of ${assetSymbol(network, asset)}`).join(" and ")} external revenue`;
}

const largestShare = (shareBps: Record<AssetId, number>): number => Math.max(0, ...Object.values(shareBps));

const payersText = (count: number): string => plural(count, "of its payers", "of its payers");

/** What R4 found for an account, as one or two sentences. */
export function twoWaySentence(network: Network, flow: TwoWayFlow): string {
  const observed = flow.observedPayerCount;
  const below = flow.payers.length - observed;
  if (observed === 0) {
    return `Money went both ways between this account and ${payersText(below)} in this window, but with fewer than ${MIN_EACH_WAY} payments each way and less than half coming back. Not enough history to say more.`;
  }
  const through = observed - flow.directPayerCount;
  const how =
    through === 0
      ? ""
      : through === observed
        ? ", through one other account"
        : ` (${formatCount(through)} of them through one other account)`;
  const rest =
    below > 0 ? ` ${plural(below, "more payer has", "more payers have")} money going both ways but not enough history.` : "";
  return `Two-way flow observed: this account also paid ${payersText(observed)} in this window${how}. ${observed === 1 ? "That payer" : "Those payers"} supplied ${moneyText(network, { raw: flow.observedRaw, usd: null })}, ${shareText(network, flow.shareBps)}.${rest}`;
}

/** What R2 found for an account, as one or two sentences. */
export function singleSellerSentence(network: Network, single: SingleSellerPayers): string {
  const listed = single.payers.length;
  const few = single.notEnoughHistoryCount;
  const fewText = (more: boolean): string =>
    `${plural(few, more ? "more payer" : "payer", more ? "more payers" : "payers")} paid only this account but fewer than ${MIN_SINGLE} times: not enough history.`;
  if (listed === 0) return fewText(false);
  return `${formatCount(listed)} of this account's ${plural(single.externalPayerCount, "outside payer account", "outside payer accounts")} made every one of their indexed payments in this window to this account, ${MIN_SINGLE} or more each. ${listed === 1 ? "It" : "They"} supplied ${moneyText(network, { raw: single.raw, usd: null })}, ${shareText(network, single.shareBps)}.${few > 0 ? ` ${fewText(true)}` : ""}`;
}

/** The chip beside one payer in a two-way list. */
export function twoWayPayerLabel(payer: TwoWayPayer): { tone: Tone; label: string } {
  if (payer.observed === "direct") return { tone: "amber", label: "2-way flow" };
  if (payer.observed === "circular") return { tone: "amber", label: "Comes back" };
  return { tone: "plain", label: "Too new" };
}

/** The general "not enough history" finding, in words. The board and the account page share it. */
export const HISTORY_DETAIL =
  "Fewer than three independent payers or five payments in this window. A cluster of payers created by one account counts as one.";

/**
 * True when R4 already says "not enough history" for the account. The general note is then
 * folded into it, so a row and the account page say it once.
 */
export function twoWaySaysNotEnough(twoWay: TwoWayFlow | null | undefined): boolean {
  return !!twoWay && twoWay.observedPayerCount === 0;
}

/** Chips for indicators R4 and R2 on one board row. */
function flowChips(row: BoardRow): ChipSpec[] {
  const { network } = row.books;
  const chips: ChipSpec[] = [];
  const twoWay = row.flow?.twoWay;
  if (twoWay) {
    const observed = twoWay.observedPayerCount > 0;
    // The general chip is dropped when this one already reads "not enough history"; its
    // explanation moves here.
    const folded = !observed && row.books.notEnoughHistory ? ` Also: ${HISTORY_DETAIL.charAt(0).toLowerCase()}${HISTORY_DETAIL.slice(1)}` : "";
    chips.push({
      key: "ind-R4",
      tone: observed ? "amber" : "plain",
      label: observed ? INDICATOR_LABEL.R4 : "Too new",
      rule: "R4",
      detail: observed
        ? `${percentText(largestShare(twoWay.shareBps))} of revenue came back. ${twoWaySentence(network, twoWay)}`
        : `Not enough history to judge a two-way flow. ${twoWaySentence(network, twoWay)}${folded}`,
      sample: observed
        ? `Sample: ${plural(twoWay.observedPaymentCount, "payment", "payments")} from ${plural(twoWay.observedPayerCount, "payer", "payers")}. ${INDICATOR_NOTE}`
        : INDICATOR_NOTE,
    });
  }
  const single = row.flow?.singleSeller;
  if (single && single.payers.length > 0) {
    chips.push({
      key: "ind-R2",
      tone: "amber",
      label: INDICATOR_LABEL.R2,
      rule: "R2",
      detail: `${formatCount(single.payers.length)} of ${formatCount(single.externalPayerCount)} payers pay only this seller. ${singleSellerSentence(network, single)}`,
      sample: `Sample: ${plural(single.paymentCount, "payment", "payments")}. ${INDICATOR_NOTE}`,
    });
  }
  return chips;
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
  chips.push(...flowChips(row));
  if (row.books.notEnoughHistory && !twoWaySaysNotEnough(row.flow?.twoWay)) {
    chips.push({
      key: "history",
      tone: "plain",
      label: "Too new",
      rule: null,
      detail: HISTORY_DETAIL,
      sample: `Sample: ${plural(row.books.payerCount, "independent payer", "independent payers")}, ${plural(row.books.paymentCount, "payment", "payments")}.`,
    });
  }
  if (chips.length === 0) {
    chips.push({
      key: "none",
      tone: "green",
      label: "Clean",
      rule: null,
      detail: "No account-creation link between this seller and its payers. This is not proof that the payers are independent.",
      sample: null,
    });
  }
  return chips;
}
