import { RULE_VERSION } from "@fortune402/shared";
import type { AccountId, AccountProvenance, HardRule, Link, Network } from "@fortune402/shared";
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

/**
 * Hard links between a seller and one of its payers, version 1.
 *
 * The only input is account-creation evidence. Payments are not an argument, so a
 * transfer sent after creation cannot produce a link: that is deliberate, otherwise
 * anyone could send dust to a competitor and its customers to make them look related.
 *
 * R0  the payer is the seller's creator
 * R1a the seller created the payer
 * R1b both have the same creator; "inconclusive" when that creator is an intermediary
 * R1c the seller supplied the payer's initial balance in its creation transaction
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
  const push = (rule: HardRule, kind: Link["kind"], evidenceTs: string) =>
    links.push({ network, seller, payer, rule, kind, evidenceTs, ruleVersion: RULE_VERSION });

  if (s?.createdTs && s.creator === payer) push("R0", "related", s.createdTs);
  if (p?.createdTs && p.creator === seller) push("R1a", "related", p.createdTs);
  if (s?.createdTs && p?.createdTs && s.creator && s.creator === p.creator) {
    const later = compareTs(s.createdTs, p.createdTs) >= 0 ? s.createdTs : p.createdTs;
    push("R1b", isIntermediary(network, s.creator, intermediaries) ? "inconclusive" : "related", later);
  }
  if (p?.createdTs && p.initialFunder === seller) push("R1c", "related", p.createdTs);
  return links;
}

/** True when at least one link moves the payer's payments to "related-party". */
export function isRelated(links: readonly Link[]): boolean {
  return links.some((l) => l.kind === "related");
}
