// Adapters for the evidence graph: from what the account page holds and from a stored report
// to the neutral shape the layout takes. They copy what the rules already found (links with
// their creation steps, clusters, indicators) and work nothing out for themselves.

import { clusterText, isIntermediary } from "@fortune402/books";
import type { PayerCluster } from "@fortune402/books";
import type { HardRule, Link, Network } from "@fortune402/shared";
import type { AccountView } from "./data";
import type { GraphCluster, GraphInput, GraphPayer, GraphStep } from "./graph-layout";
import { linkLabel } from "./labels";
import { arr, int, network as readNetwork, obj, objs, rawTotals, str, strs, type Json } from "./paid";

/** A hard link as the graph labels it. Created and funded in one transaction reads as one thing. */
function hardLabel(links: readonly Link[]): GraphPayer["link"] {
  const related = links.filter((l) => l.kind === "related");
  if (related.length === 0) return null;
  const rules = [...new Set(related.map((l) => l.rule as string))].sort();
  const label = rules.includes("R1a") && rules.includes("R1c") ? "Created and funded by seller" : linkLabel(related[0]!);
  return { rules, label };
}

/**
 * The creation steps a link rests on. A chain rule carries them; a one-step rule names its
 * two accounts, and for a shared creator (R1b) the creator is the payer's own.
 */
function linkSteps(center: string, link: Link, payerCreator: string | null): GraphStep[] {
  const tone = link.kind === "related" ? "hard" : "muted";
  if (link.path && link.path.length > 0) {
    return link.path.map((s) => ({ account: s.account, creator: s.creator, tone, how: "created" as const }));
  }
  switch (link.rule) {
    case "R0":
      return [{ account: center, creator: link.payer, tone, how: "created" }];
    case "R1a":
      return [{ account: link.payer, creator: center, tone, how: "created" }];
    case "R1b":
      return payerCreator
        ? [
            { account: link.payer, creator: payerCreator, tone, how: "created" },
            { account: center, creator: payerCreator, tone, how: "created" },
          ]
        : [];
    case "R1c":
      return [{ account: link.payer, creator: center, tone, how: "funded" }];
    default:
      return [];
  }
}

function intermediariesIn(network: Network, steps: readonly GraphStep[]): string[] {
  const ids = new Set<string>();
  for (const s of steps) for (const id of [s.creator, s.account]) if (isIntermediary(network, id)) ids.add(id);
  return [...ids].sort();
}

/** From the account page's view. */
export function graphFromAccount(view: AccountView): GraphInput {
  const center = view.books.accountId;
  const { network } = view.books;
  const linksOf = new Map<string, Link[]>();
  for (const l of view.links) {
    const list = linksOf.get(l.payer);
    if (list) list.push(l);
    else linksOf.set(l.payer, [l]);
  }
  const twoWay = new Map((view.flow?.twoWay?.payers ?? []).map((p) => [p.payer, p]));
  const single = new Set((view.flow?.singleSeller?.payers ?? []).map((p) => p.payer));
  const clusterOf = new Map<string, string>();
  for (const c of view.clusters) for (const id of c.payers) if (!clusterOf.has(id)) clusterOf.set(id, c.creator);

  const steps: GraphStep[] = [];
  const payers: GraphPayer[] = view.counterparties.map((c) => {
    const links = linksOf.get(c.payer) ?? (c.link ? [c.link] : []);
    for (const l of links) steps.push(...linkSteps(center, l, c.creator));
    const flow = twoWay.get(c.payer);
    const link = hardLabel(links);
    return {
      id: c.payer,
      amountRaw: c.amount.raw,
      paymentCount: c.paymentCount,
      link,
      inconclusive: !link && links.some((l) => l.kind === "inconclusive"),
      cluster: clusterOf.get(c.payer) ?? c.cluster?.creator ?? null,
      flow: flow
        ? {
            observed: flow.observed,
            returned: flow.returned !== null,
            via: flow.paths.map((p) => ({ account: p.via, enough: p.enough })),
          }
        : null,
      single: single.has(c.payer),
      creator: c.creator,
    };
  });

  const clusters: GraphCluster[] = view.clusters.map((c) => {
    const own: GraphStep[] = [];
    for (const member of c.payers) {
      const path = c.paths?.[member] ?? [];
      for (const s of path) own.push({ account: s.account, creator: s.creator, tone: "cluster", how: "created" });
      if (path.length === 0 && member !== c.creator) {
        own.push({ account: member, creator: c.creator, tone: "cluster", how: "traces back" });
      }
    }
    return { creator: c.creator, payers: [...c.payers], steps: own, label: clusterText(c) };
  });

  return {
    center,
    payers,
    steps,
    clusters,
    intermediaries: intermediariesIn(network, [...steps, ...clusters.flatMap((c) => c.steps)]),
  };
}

const HARD_RULES: readonly string[] = ["R0", "R1a", "R1b", "R1c", "R1d", "R1e", "R1f"];

function reportLink(net: Network, subject: string, value: unknown): Link | null {
  const l = obj(value);
  const payer = str(l?.payer);
  const rule = str(l?.rule);
  if (!l || !payer || !rule || !HARD_RULES.includes(rule)) return null;
  const path = arr(l.path).flatMap((step) => {
    const s = obj(step);
    const account = str(s?.account);
    const creator = str(s?.creator);
    return account && creator ? [{ account, creator, createdTs: str(s?.createdTs) ?? "" }] : [];
  });
  const shared = str(l.shared_ancestor);
  return {
    network: net,
    seller: subject,
    payer,
    rule: rule as HardRule,
    kind: l.kind === "related" ? "related" : "inconclusive",
    evidenceTs: str(l.evidence_ts) ?? "",
    ruleVersion: "",
    ...(path.length > 0 ? { path } : {}),
    ...(shared ? { sharedAncestor: shared } : {}),
  };
}

/**
 * From a stored report (schema 1), read as tolerantly as the report page reads it. A report
 * holds no two-way flow and, for a cluster, only its members: a member is tied straight to
 * the account the cluster traces back to. Null when the report names no subject.
 */
export function graphFromReport(report: Json): GraphInput | null {
  const center = str(report.subject);
  if (!center) return null;
  const net = readNetwork(report.network) ?? "testnet";
  const links = arr(report.links).flatMap((l) => reportLink(net, center, l) ?? []);
  const rows = objs(report.counterparties).flatMap((c) => {
    const id = str(c.account);
    return id ? [{ id, c }] : [];
  });
  const creatorOf = new Map(rows.map(({ id, c }) => [id, str(c.creator)]));
  const indicators = objs(report.indicators);
  const has = (rule: string, payer: string): boolean =>
    indicators.some((i) => str(i.rule) === rule && str(i.payer) === payer);

  // Clusters as listed; a payer that names a cluster the list does not hold still joins it.
  const members = new Map<string, Set<string>>();
  for (const c of objs(report.clusters)) {
    const creator = str(c.creator);
    if (creator) members.set(creator, new Set(strs(c.payers)));
  }
  for (const { id, c } of rows) {
    const creator = str(c.cluster);
    if (!creator) continue;
    const set = members.get(creator);
    if (set) set.add(id);
    else members.set(creator, new Set([id]));
  }
  const clusterOf = new Map<string, string>();
  const clusters: GraphCluster[] = [...members.entries()]
    .map(([creator, set]) => ({ creator, payers: [...set].filter((id) => creatorOf.has(id)).sort() }))
    .filter((c) => c.payers.length >= 2)
    .map((c) => {
      for (const id of c.payers) if (!clusterOf.has(id)) clusterOf.set(id, c.creator);
      return {
        ...c,
        label: clusterText({ creator: c.creator, payers: c.payers } as PayerCluster),
        steps: c.payers
          .filter((id) => id !== c.creator)
          .map((id) => ({
            account: id,
            creator: c.creator,
            tone: "cluster" as const,
            how: creatorOf.get(id) === c.creator ? ("created" as const) : ("traces back" as const),
          })),
      };
    });

  const steps: GraphStep[] = [];
  const payers: GraphPayer[] = rows.map(({ id, c }) => {
    const own = links.filter((l) => l.payer === id);
    for (const l of own) steps.push(...linkSteps(center, l, creatorOf.get(id) ?? null));
    const link = hardLabel(own) ?? (c.related === true ? { rules: [], label: "Related party or self-test" } : null);
    return {
      id,
      amountRaw: rawTotals(c.amount_raw),
      paymentCount: int(c.payment_count) ?? 0,
      link,
      inconclusive: !link && own.some((l) => l.kind === "inconclusive"),
      cluster: clusterOf.get(id) ?? null,
      flow: has("R4", id) ? { observed: "direct", returned: true, via: [] } : null,
      single: has("R2", id),
      creator: creatorOf.get(id) ?? null,
    };
  });

  return {
    center,
    payers,
    steps,
    clusters,
    intermediaries: intermediariesIn(net, [...steps, ...clusters.flatMap((c) => c.steps)]),
  };
}
