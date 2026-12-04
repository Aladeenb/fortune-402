import { RULE_VERSION } from "@fortune402/shared";
import type { AccountId, AccountProvenance, CreationStep, HardRule, Link, Network } from "@fortune402/shared";
import { ancestryOf, linkingAncestors } from "./ancestry";
import type { Ancestor } from "./ancestry";
import { compareTs } from "./ids";
import { INTERMEDIARIES, isIntermediary } from "./intermediaries";
import type { Intermediary } from "./intermediaries";

export type ProvenanceInput =
  | ReadonlyMap<AccountId, AccountProvenance>
  | Iterable<AccountProvenance>;

/** Index provenance rows for one network by account id. Rows marked "unknown" are dropped. */
export function provenanceIndex(
  provenance: ProvenanceInput,
  network: Network,
): Map<AccountId, AccountProvenance> {
  const rows = provenance instanceof Map ? provenance.values() : (provenance as Iterable<AccountProvenance>);
  const out = new Map<AccountId, AccountProvenance>();
  for (const p of rows) {
    if (p.network !== network || p.confidence === "unknown" || !p.createdTs) continue;
    out.set(p.accountId, p);
  }
  return out;
}

function latestTs(steps: readonly CreationStep[]): string {
  let best = steps[0]!.createdTs;
  for (const s of steps) if (compareTs(s.createdTs, best) > 0) best = s.createdTs;
  return best;
}

/**
 * Hard links between a seller and one of its payers, version 2.
 *
 * The only input is account-creation evidence. Payments are not an argument, so a
 * transfer sent after creation cannot produce a link: that is deliberate, otherwise
 * anyone could send dust to a competitor and its customers to make them look related.
 *
 * One creation step back (unchanged from version 1):
 * R0  the payer is the seller's creator
 * R1a the seller created the payer
 * R1b both have the same creator; "inconclusive" when that creator is an intermediary
 * R1c the seller supplied the payer's initial balance in its creation transaction
 *
 * Up to three creation steps back (`ancestryOf`), never through an intermediary or a
 * system account, and never past a creation record that could not be read:
 * R1d the seller is an ancestor of the payer, two or three steps back
 * R1e the payer is an ancestor of the seller, two or three steps back
 * R1f both descend from one account that is not an intermediary (the nearest such
 *     account; the case where it is the direct creator of both is R1b)
 *
 * A chain link carries its `path`: every creation step it rests on, with timestamps.
 *
 * Someone who creates accounts that then pay a seller is in those payers' ancestry, not
 * in the seller's, so no rule here fires: an outsider cannot move a seller's revenue to
 * "related". Those payers are grouped by `payerClusters` instead.
 */
export function hardLinks(
  seller: AccountId,
  payer: AccountId,
  provenance: ProvenanceInput,
  network: Network,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): Link[] {
  return hardLinksIndexed(seller, payer, provenanceIndex(provenance, network), network, intermediaries);
}

/** Same as `hardLinks`, for callers that already hold a `provenanceIndex` result. */
export function hardLinksIndexed(
  seller: AccountId,
  payer: AccountId,
  index: ReadonlyMap<AccountId, AccountProvenance>,
  network: Network,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): Link[] {
  if (seller === payer) return [];
  const s = index.get(seller);
  const p = index.get(payer);
  const links: Link[] = [];
  const push = (rule: HardRule, kind: Link["kind"], evidenceTs: string, extra: Partial<Link> = {}) =>
    links.push({ network, seller, payer, rule, kind, evidenceTs, ruleVersion: RULE_VERSION, ...extra });

  if (s?.createdTs && s.creator === payer) push("R0", "related", s.createdTs);
  if (p?.createdTs && p.creator === seller) push("R1a", "related", p.createdTs);
  if (s?.createdTs && p?.createdTs && s.creator && s.creator === p.creator) {
    const later = compareTs(s.createdTs, p.createdTs) >= 0 ? s.createdTs : p.createdTs;
    push("R1b", isIntermediary(network, s.creator, intermediaries) ? "inconclusive" : "related", later);
  }
  if (p?.createdTs && p.initialFunder === seller) push("R1c", "related", p.createdTs);

  const payerSide = linkingAncestors(ancestryOf(payer, index, network, intermediaries));
  const sellerSide = linkingAncestors(ancestryOf(seller, index, network, intermediaries));
  const chain = (rule: HardRule, path: CreationStep[], sharedAncestor?: AccountId) =>
    push(rule, "related", latestTs(path), sharedAncestor ? { path, sharedAncestor } : { path });

  const down = payerSide.find((a) => a.account === seller);
  if (down && down.step >= 2) chain("R1d", down.path);
  const up = sellerSide.find((a) => a.account === payer);
  if (up && up.step >= 2) chain("R1e", up.path);

  // The nearest account both descend from. When one of the two is the other's ancestor,
  // the rules above already say so and a shared ancestor further back adds nothing.
  if (!down && !up) {
    let best: { a: Ancestor; b: Ancestor } | null = null;
    for (const a of payerSide) {
      const b = sellerSide.find((x) => x.account === a.account);
      if (!b) continue;
      if (!best || a.step + b.step < best.a.step + best.b.step) best = { a, b };
    }
    if (best && !(best.a.step === 1 && best.b.step === 1)) {
      chain("R1f", [...best.a.path, ...best.b.path], best.a.account);
    }
  }
  return links;
}

/** True when at least one link moves the payer's payments to "related-party". */
export function isRelated(links: readonly Link[]): boolean {
  return links.some((l) => l.kind === "related");
}
