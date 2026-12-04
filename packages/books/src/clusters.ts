import type { AccountId, AccountProvenance, ConsensusTs, CreationStep, Network } from "@fortune402/shared";
import { ancestryOf, isNonLinking, linkingAncestors } from "./ancestry";
import { compareTs } from "./ids";
import { INTERMEDIARIES } from "./intermediaries";
import type { Intermediary } from "./intermediaries";

/**
 * Rule R6: payers of one seller that trace back to one creating account.
 *
 * A cluster says how many separate parties the payers can be shown to be. It is counted
 * as one independent payer. It does not move revenue: a seller cannot refuse a payment,
 * and someone else may have created those accounts.
 */
export interface PayerCluster {
  /**
   * The account the members trace back to: the nearest one that covers the most members.
   * It can be a member itself, when a payer created other payers.
   */
  creator: AccountId;
  /** Member payers, by account id. */
  payers: AccountId[];
  /**
   * Per member, the creation steps from that payer up to `creator` (empty for `creator`
   * itself), each with its creation timestamp. For a member joined through another shared
   * account, the steps up to that account.
   */
  paths: Record<AccountId, CreationStep[]>;
  /** One creation transaction behind the cluster, for a link; null when no step exists. */
  evidenceTs: ConsensusTs | null;
  /** Earliest and latest creation time among the members whose creation record is known. */
  firstCreatedTs: ConsensusTs | null;
  lastCreatedTs: ConsensusTs | null;
}

/**
 * Group payers by shared creation ancestry, up to three steps back, never through an
 * intermediary or a system account. A payer also stands for itself, so a payer and the
 * accounts it created fall into one group. Groups of two or more are returned, largest
 * first; a payer whose ancestry is unknown shares nothing and stays on its own.
 *
 * Pass only the payers that are still external for the seller: related-party payers are
 * already set aside by the hard links.
 */
export function payerClusters(
  payers: Iterable<AccountId>,
  index: ReadonlyMap<AccountId, AccountProvenance>,
  network: Network,
  intermediaries: ReadonlyArray<Intermediary> = INTERMEDIARIES,
): PayerCluster[] {
  const ids = [...new Set(payers)].sort();
  // payer -> every account it can be grouped under, with the steps that lead there
  const nodes = new Map<AccountId, Map<AccountId, CreationStep[]>>();
  for (const payer of ids) {
    const own = new Map<AccountId, CreationStep[]>();
    if (!isNonLinking(network, payer, intermediaries)) own.set(payer, []);
    for (const a of linkingAncestors(ancestryOf(payer, index, network, intermediaries))) {
      if (!own.has(a.account)) own.set(a.account, a.path);
    }
    nodes.set(payer, own);
  }

  const parent = new Map<AccountId, AccountId>(ids.map((id) => [id, id]));
  const find = (x: AccountId): AccountId => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(x, root);
    return root;
  };
  const firstHolder = new Map<AccountId, AccountId>();
  for (const payer of ids) {
    for (const node of nodes.get(payer)!.keys()) {
      const holder = firstHolder.get(node);
      if (holder === undefined) firstHolder.set(node, payer);
      else parent.set(find(payer), find(holder));
    }
  }

  const groups = new Map<AccountId, AccountId[]>();
  for (const payer of ids) {
    const root = find(payer);
    const g = groups.get(root);
    if (g) g.push(payer);
    else groups.set(root, [payer]);
  }

  const clusters: PayerCluster[] = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    // The shared account that covers the most members; then the nearest; then by id.
    const cover = new Map<AccountId, { count: number; steps: number }>();
    for (const m of members) {
      for (const [node, path] of nodes.get(m)!) {
        const c = cover.get(node) ?? { count: 0, steps: 0 };
        c.count += 1;
        c.steps += path.length;
        cover.set(node, c);
      }
    }
    const [creator] = [...cover.entries()]
      .filter(([, c]) => c.count >= 2)
      .sort(([a, x], [b, y]) => y.count - x.count || x.steps - y.steps || (a < b ? -1 : a > b ? 1 : 0))[0]!;

    const paths: Record<AccountId, CreationStep[]> = {};
    for (const m of members) {
      const own = nodes.get(m)!;
      let path = own.get(creator);
      if (!path) {
        // Joined through another account: the nearest one it shares with another member.
        for (const [node, steps] of own) {
          if ((cover.get(node)?.count ?? 0) >= 2 && (!path || steps.length < path.length)) path = steps;
        }
      }
      paths[m] = path ?? [];
    }

    const direct = members
      .map((m) => paths[m]!.at(-1))
      .filter((s): s is CreationStep => s !== undefined && s.creator === creator);
    const created = members
      .map((m) => index.get(m)?.createdTs)
      .filter((ts): ts is ConsensusTs => typeof ts === "string")
      .sort(compareTs);
    clusters.push({
      creator,
      payers: members,
      paths,
      evidenceTs: direct[0]?.createdTs ?? members.map((m) => paths[m]!.at(-1)?.createdTs).find((ts) => ts) ?? null,
      firstCreatedTs: created[0] ?? null,
      lastCreatedTs: created.at(-1) ?? null,
    });
  }
  return clusters.sort((a, b) => b.payers.length - a.payers.length || (a.creator < b.creator ? -1 : 1));
}

/** Neutral wording for a cluster: what was observed, nothing about intent. */
export function clusterText(cluster: PayerCluster): string {
  const n = cluster.payers.length;
  if (cluster.payers.includes(cluster.creator)) {
    return n === 2 ? "2 payers: one created the other" : `${n} payers: one account and accounts it created`;
  }
  return `${n} payers created by one account`;
}
