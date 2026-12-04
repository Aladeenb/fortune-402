import type { AccountId, AccountProvenance, CreationStep, Network } from "@fortune402/shared";
import { isNetworkAccount } from "./ids";
import { INTERMEDIARIES, isIntermediary } from "./intermediaries";
import type { Intermediary } from "./intermediaries";

/** How many creation steps back the rules look: creator, its creator, and one more. */
export const MAX_ANCESTRY_STEPS = 3;

/**
 * Why a creation chain ends where it does.
 * - "limit": three steps were read.
 * - "intermediary": the last creator is on the intermediary list. The chain never goes through it.
 * - "system": the last creator is a network account (below 0.0.1000).
 * - "unknown": the next creation record is missing or could not be read. Never guessed.
 * - "cycle": the last creator is already in the chain.
 */
export type AncestryEnd = "limit" | "intermediary" | "system" | "unknown" | "cycle";

export interface Ancestry {
  account: AccountId;
  /** `steps[0]` is the account's own creation; `steps[i].creator` is the ancestor i + 1 steps back. */
  steps: CreationStep[];
  end: AncestryEnd;
}

/** An ancestor that may join two accounts, with the creation steps that lead to it. */
export interface Ancestor {
  account: AccountId;
  /** 1 for the creator, 2 for the creator's creator, 3 for the one before. */
  step: number;
  path: CreationStep[];
}

/** True for an account whose descendants say nothing about each other. */
export function isNonLinking(
  network: Network,
  accountId: AccountId,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): boolean {
  return isIntermediary(network, accountId, intermediaries) || isNetworkAccount(accountId);
}

/**
 * The creation chain of an account, up to three steps, from an index made by
 * `provenanceIndex` (rows marked "unknown" are not in it). Confirmed and inferred rows are
 * both used, as in the one-step rules. Only creation records are read: a transfer made
 * after creation is not an input.
 */
export function ancestryOf(
  account: AccountId,
  index: ReadonlyMap<AccountId, AccountProvenance>,
  network: Network,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): Ancestry {
  const steps: CreationStep[] = [];
  const seen = new Set<AccountId>([account]);
  let current = account;
  while (steps.length < MAX_ANCESTRY_STEPS) {
    const p = index.get(current);
    if (!p || !p.creator || !p.createdTs) return { account, steps, end: "unknown" };
    steps.push({ account: current, creator: p.creator, createdTs: p.createdTs });
    if (isIntermediary(network, p.creator, intermediaries)) return { account, steps, end: "intermediary" };
    if (isNetworkAccount(p.creator)) return { account, steps, end: "system" };
    if (seen.has(p.creator)) return { account, steps, end: "cycle" };
    seen.add(p.creator);
    current = p.creator;
  }
  return { account, steps, end: "limit" };
}

/** The ancestors in a chain that can join two accounts: not an intermediary, not a system account. */
export function linkingAncestors(ancestry: Ancestry): Ancestor[] {
  const last = ancestry.steps.length - 1;
  const out: Ancestor[] = [];
  ancestry.steps.forEach((s, i) => {
    const terminal =
      i === last && (ancestry.end === "intermediary" || ancestry.end === "system" || ancestry.end === "cycle");
    if (!terminal) out.push({ account: s.creator, step: i + 1, path: ancestry.steps.slice(0, i + 1) });
  });
  return out;
}

/**
 * Ancestors whose own creation record is needed to finish the chains of `roots` and has
 * no row in `provenance` yet. The indexer resolves these and asks again until the list is
 * empty. An intermediary or a system account is never returned: a chain stops there.
 */
export function ancestorsToResolve(
  roots: Iterable<AccountId>,
  provenance: Iterable<AccountProvenance>,
  network: Network,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): AccountId[] {
  const rows = new Map<AccountId, AccountProvenance>();
  for (const p of provenance) if (p.network === network) rows.set(p.accountId, p);
  const missing = new Set<AccountId>();
  for (const root of roots) {
    const seen = new Set<AccountId>([root]);
    let current = root;
    // The row of the ancestor at step 3 is not needed: its id is in the row at step 2.
    for (let step = 0; step < MAX_ANCESTRY_STEPS; step += 1) {
      const p = rows.get(current);
      if (!p) {
        if (step > 0) missing.add(current);
        break;
      }
      if (p.confidence === "unknown" || !p.creator || !p.createdTs) break;
      if (isNonLinking(network, p.creator, intermediaries) || seen.has(p.creator)) break;
      seen.add(p.creator);
      current = p.creator;
    }
  }
  return [...missing].sort();
}
