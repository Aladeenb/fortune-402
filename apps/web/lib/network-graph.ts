// The network graph: every account paid or paying over x402 in one window, and who paid whom.
// Pure and deterministic, like the evidence graph (graph-layout.ts): no clock, no random
// numbers, no I/O, every list sorted by a stable key, so the same window always draws the
// same picture.
//
// It copies what the snapshot already holds (counterparties, their hard links, their
// creators) and works out only the shape: which accounts both buy and sell, which payments
// go both ways, and where each account sits on the page.
//
// Sizes come from payment counts, not amounts: HBAR and USDC have different units, and a
// count needs no exchange rate.

import type { SnapshotWindow } from "@fortune402/books";
import type { AccountId } from "@fortune402/shared";

export type EdgeKind = "payment" | "related" | "two-way";

export interface NetNode {
  id: AccountId;
  /** Payments this account received in the window. */
  received: number;
  /** Payments this account made in the window. */
  made: number;
  sells: boolean;
  buys: boolean;
  /** The account that runs the board. */
  operator: boolean;
  /** The agent whose page this graph is on. */
  center?: boolean;
}

export interface NetEdge {
  payer: AccountId;
  payee: AccountId;
  payments: number;
  /**
   * "related": the rules found a hard link between the two, so the payee's revenue from
   * this payer is set aside. "two-way": money also went from the payee to the payer.
   * A related edge is "related" even when money also went back.
   */
  kind: EdgeKind;
}

/** `creator` created `account`, and both are in the graph. */
export interface NetCreation {
  creator: AccountId;
  account: AccountId;
}

export interface NetStats {
  accounts: number;
  sellers: number;
  buyers: number;
  /** Accounts that both received and made payments. */
  both: number;
  links: number;
  payments: number;
  /** Payment links whose payer also sells: one agent paying another. */
  agentToAgent: number;
  /** Pairs of accounts with money going both ways. */
  twoWayPairs: number;
  /** Payment links the rules set aside as related-party. */
  related: number;
  /** Creation steps where both accounts are in the graph. */
  creations: number;
}

export interface NetModel {
  nodes: NetNode[];
  edges: NetEdge[];
  creations: NetCreation[];
  stats: NetStats;
}

export function compareIds(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

const pairKey = (payer: string, payee: string): string => `${payer}>${payee}`;

/** The model for one window. `operator` is the board's own account, or null. */
export function networkModel(win: Pick<SnapshotWindow, "accounts">, operator: AccountId | null): NetModel {
  const raw = new Map<string, { payer: string; payee: string; payments: number; related: boolean }>();
  const creatorOf = new Map<AccountId, AccountId>();
  for (const [payee, account] of Object.entries(win.accounts)) {
    for (const c of account.counterparties) {
      if (c.paymentCount <= 0 || c.payer === payee) continue;
      raw.set(pairKey(c.payer, payee), {
        payer: c.payer,
        payee,
        payments: c.paymentCount,
        related: c.links.some((l) => l.kind === "related"),
      });
      if (c.creator) creatorOf.set(c.payer, c.creator);
    }
  }

  const nodes = new Map<AccountId, NetNode>();
  const node = (id: AccountId): NetNode => {
    let n = nodes.get(id);
    if (!n) nodes.set(id, (n = { id, received: 0, made: 0, sells: false, buys: false, operator: id === operator }));
    return n;
  };
  const edges: NetEdge[] = [];
  for (const e of raw.values()) {
    const payer = node(e.payer);
    const payee = node(e.payee);
    payer.buys = true;
    payer.made += e.payments;
    payee.sells = true;
    payee.received += e.payments;
    const back = raw.has(pairKey(e.payee, e.payer));
    edges.push({ payer: e.payer, payee: e.payee, payments: e.payments, kind: e.related ? "related" : back ? "two-way" : "payment" });
  }
  edges.sort((a, b) => compareIds(a.payer, b.payer) || compareIds(a.payee, b.payee));

  const creations: NetCreation[] = [];
  for (const [account, creator] of creatorOf) {
    if (creator !== account && nodes.has(creator)) creations.push({ creator, account });
  }
  creations.sort((a, b) => compareIds(a.creator, b.creator) || compareIds(a.account, b.account));

  const list = [...nodes.values()].sort((a, b) => compareIds(a.id, b.id));
  const twoWay = edges.filter((e) => raw.has(pairKey(e.payee, e.payer))).length / 2;
  return {
    nodes: list,
    edges,
    creations,
    stats: {
      accounts: list.length,
      sellers: list.filter((n) => n.sells).length,
      buyers: list.filter((n) => n.buys).length,
      both: list.filter((n) => n.sells && n.buys).length,
      links: edges.length,
      payments: edges.reduce((s, e) => s + e.payments, 0),
      agentToAgent: edges.filter((e) => nodes.get(e.payer)!.sells).length,
      twoWayPairs: twoWay,
      related: edges.filter((e) => e.kind === "related").length,
      creations: creations.length,
    },
  };
}

function statsOf(nodes: readonly NetNode[], edges: readonly NetEdge[], creations: readonly NetCreation[]): NetStats {
  const keys = new Set(edges.map((e) => pairKey(e.payer, e.payee)));
  const sells = new Set(edges.map((e) => e.payee));
  return {
    accounts: nodes.length,
    sellers: nodes.filter((n) => n.sells).length,
    buyers: nodes.filter((n) => n.buys).length,
    both: nodes.filter((n) => n.sells && n.buys).length,
    links: edges.length,
    payments: edges.reduce((s, e) => s + e.payments, 0),
    agentToAgent: edges.filter((e) => sells.has(e.payer)).length,
    twoWayPairs: edges.filter((e) => keys.has(pairKey(e.payee, e.payer))).length / 2,
    related: edges.filter((e) => e.kind === "related").length,
    creations: creations.length,
  };
}

/**
 * One agent's corner of the economy: the agent, every account it paid or was paid by, and
 * (up to `hops` steps out) who those accounts trade with. Past the first step, the busiest
 * links come first and at most `cap` accounts are kept in all. Null when the agent has no
 * payment in the window.
 */
export function egoModel(model: NetModel, center: AccountId, hops = 2, cap = 60): NetModel | null {
  if (!model.nodes.some((n) => n.id === center)) return null;
  const nbrs = new Map<AccountId, { id: AccountId; payments: number }[]>();
  const add = (a: AccountId, b: AccountId, payments: number) => {
    (nbrs.get(a) ?? nbrs.set(a, []).get(a)!).push({ id: b, payments });
  };
  for (const e of model.edges) {
    add(e.payer, e.payee, e.payments);
    add(e.payee, e.payer, e.payments);
  }
  const keep = new Set<AccountId>([center]);
  let ring: AccountId[] = [center];
  for (let hop = 1; hop <= hops && ring.length > 0; hop += 1) {
    const next = new Map<AccountId, number>();
    for (const id of ring) {
      for (const n of nbrs.get(id) ?? []) {
        if (!keep.has(n.id)) next.set(n.id, (next.get(n.id) ?? 0) + n.payments);
      }
    }
    const ordered = [...next.entries()].sort((a, b) => b[1] - a[1] || compareIds(a[0], b[0])).map(([id]) => id);
    // The first step is the agent's own trading partners: all of them stay.
    const room = hop === 1 ? ordered.length : Math.max(0, cap - keep.size);
    ring = ordered.slice(0, room);
    for (const id of ring) keep.add(id);
  }
  const edges = model.edges.filter((e) => keep.has(e.payer) && keep.has(e.payee));
  const creations = model.creations.filter((c) => keep.has(c.creator) && keep.has(c.account));
  const nodes = model.nodes.filter((n) => keep.has(n.id)).map((n) => ({ ...n, center: n.id === center }));
  return { nodes, edges, creations, stats: statsOf(nodes, edges, creations) };
}

// ---------------------------------------------------------------------------------------
// Layout

export interface LayoutOptions {
  /** Width of the drawing in px. */
  width: number;
  /** Groups smaller than this are left out of the drawing (and counted). */
  minGroup?: number;
  /** At most this many groups are drawn, largest first. The operator's group is always drawn. */
  maxGroups?: number;
  /** How many of the busiest sellers get a printed label. */
  labels?: number;
}

export interface PlacedNode extends NetNode {
  x: number;
  y: number;
  r: number;
  label: boolean;
}

export interface PlacedEdge extends NetEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
}

export interface PlacedCreation extends NetCreation {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PlacedGroup {
  x: number;
  y: number;
  size: number;
  accounts: number;
}

export interface NetLayout {
  width: number;
  height: number;
  groups: PlacedGroup[];
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  creations: PlacedCreation[];
  /** Groups and accounts that were too small or too many to draw. */
  hidden: { groups: number; accounts: number };
}

const GAP = 16;
const ITERATIONS = 220;

/** Connected groups over payments and creation steps, largest first, ties by smallest id. */
export function groupsOf(model: NetModel): AccountId[][] {
  const adj = new Map<AccountId, AccountId[]>();
  const link = (a: AccountId, b: AccountId) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (const n of model.nodes) adj.set(n.id, adj.get(n.id) ?? []);
  for (const e of model.edges) link(e.payer, e.payee);
  for (const c of model.creations) link(c.creator, c.account);
  const seen = new Set<AccountId>();
  const groups: AccountId[][] = [];
  for (const n of model.nodes) {
    if (seen.has(n.id)) continue;
    const group: AccountId[] = [];
    const stack = [n.id];
    seen.add(n.id);
    while (stack.length > 0) {
      const id = stack.pop()!;
      group.push(id);
      for (const next of adj.get(id) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    groups.push(group.sort(compareIds));
  }
  return groups.sort((a, b) => b.length - a.length || compareIds(a[0]!, b[0]!));
}

/**
 * Force-directed placement of one group (Fruchterman and Reingold), in a unit square.
 * Starts from a sunflower spiral in id order and runs a fixed number of steps with a fixed
 * cooling schedule, so it never depends on chance.
 */
function placeGroup(
  ids: readonly AccountId[],
  pairs: ReadonlyArray<[number, number]>,
  pinned = -1,
): { x: number; y: number }[] {
  const n = ids.length;
  if (n === 1) return [{ x: 0.5, y: 0.5 }];
  if (n === 2) return [{ x: 0.15, y: 0.5 }, { x: 0.85, y: 0.5 }];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const rad = Math.sqrt((i + 0.5) / n) * 0.5;
    px[i] = 0.5 + rad * Math.cos(i * golden);
    py[i] = 0.5 + rad * Math.sin(i * golden);
  }
  const k = Math.sqrt(1 / n);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let step = 0; step < ITERATIONS; step += 1) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let ddx = px[i]! - px[j]!;
        let ddy = py[i]! - py[j]!;
        let d2 = ddx * ddx + ddy * ddy;
        if (d2 < 1e-9) {
          // Two nodes on one spot: push them apart along a direction fixed by their order.
          ddx = 1e-3 * (1 + (i % 3));
          ddy = 1e-3 * (1 + (j % 3));
          d2 = ddx * ddx + ddy * ddy;
        }
        const f = (k * k) / d2;
        dx[i]! += ddx * f;
        dy[i]! += ddy * f;
        dx[j]! -= ddx * f;
        dy[j]! -= ddy * f;
      }
    }
    for (const [a, b] of pairs) {
      const ddx = px[a]! - px[b]!;
      const ddy = py[a]! - py[b]!;
      const d = Math.sqrt(ddx * ddx + ddy * ddy) || 1e-6;
      const f = d / k;
      dx[a]! -= ddx * f;
      dy[a]! -= ddy * f;
      dx[b]! += ddx * f;
      dy[b]! += ddy * f;
    }
    const t = 0.1 * (1 - step / ITERATIONS) + 0.002;
    for (let i = 0; i < n; i += 1) {
      const d = Math.sqrt(dx[i]! * dx[i]! + dy[i]! * dy[i]!) || 1;
      const move = Math.min(d, t);
      px[i]! += (dx[i]! / d) * move;
      py[i]! += (dy[i]! / d) * move;
    }
    if (pinned >= 0) {
      px[pinned] = 0.5;
      py[pinned] = 0.5;
    }
  }
  // Fit into the unit square, keeping the aspect.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i += 1) {
    minX = Math.min(minX, px[i]!);
    maxX = Math.max(maxX, px[i]!);
    minY = Math.min(minY, py[i]!);
    maxY = Math.max(maxY, py[i]!);
  }
  if (pinned >= 0) {
    // Keep the pinned account in the middle: scale by the furthest reach from it.
    let reach = 0;
    for (let i = 0; i < n; i += 1) reach = Math.max(reach, Math.abs(px[i]! - 0.5), Math.abs(py[i]! - 0.5));
    const scale = reach > 0 ? 0.5 / reach : 1;
    return ids.map((_, i) => ({ x: 0.5 + (px[i]! - 0.5) * scale, y: 0.5 + (py[i]! - 0.5) * scale }));
  }
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  const offX = (1 - (maxX - minX) / span) / 2;
  const offY = (1 - (maxY - minY) / span) / 2;
  return ids.map((_, i) => ({ x: offX + (px[i]! - minX) / span, y: offY + (py[i]! - minY) / span }));
}

/** Side of a group's square in px. */
function groupSide(accounts: number, width: number): number {
  return Math.min(width, Math.round(110 + 58 * Math.sqrt(accounts)));
}

export function layoutNetwork(model: NetModel, options: LayoutOptions): NetLayout {
  const { width } = options;
  const minGroup = options.minGroup ?? 3;
  const maxGroups = options.maxGroups ?? 40;
  const all = groupsOf(model);
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const opGroup = all.findIndex((g) => g.some((id) => byId.get(id)!.operator));
  const shown = all.filter((g, i) => i === opGroup || (g.length >= minGroup && i < maxGroups));
  const hiddenGroups = all.filter((g) => !shown.includes(g));

  const maxReceived = Math.max(1, ...model.nodes.map((n) => n.received));
  const radius = (n: NetNode): number =>
    n.center ? 13 : n.operator ? 11 : n.sells ? 4.5 + 13 * Math.sqrt(n.received / maxReceived) : 3;
  const labelled = new Set(
    [...model.nodes]
      .filter((n) => n.sells)
      .sort((a, b) => b.received - a.received || compareIds(a.id, b.id))
      .slice(0, options.labels ?? 10)
      .map((n) => n.id),
  );

  const groups: PlacedGroup[] = [];
  const pos = new Map<AccountId, { x: number; y: number; r: number }>();
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const ids of shown) {
    const side = groupSide(ids.length, width);
    if (x > 0 && x + side > width) {
      x = 0;
      y += shelf + GAP;
      shelf = 0;
    }
    const index = new Map(ids.map((id, i) => [id, i]));
    const pairs: [number, number][] = [];
    for (const e of model.edges) {
      const a = index.get(e.payer);
      const b = index.get(e.payee);
      if (a !== undefined && b !== undefined) pairs.push([a, b]);
    }
    for (const c of model.creations) {
      const a = index.get(c.creator);
      const b = index.get(c.account);
      if (a !== undefined && b !== undefined) pairs.push([a, b]);
    }
    const unit = placeGroup(ids, pairs, ids.findIndex((id) => byId.get(id)!.center));
    const pad = 24;
    ids.forEach((id, i) => {
      const n = byId.get(id)!;
      pos.set(id, { x: x + pad + unit[i]!.x * (side - 2 * pad), y: y + pad + unit[i]!.y * (side - 2 * pad), r: radius(n) });
    });
    groups.push({ x, y, size: side, accounts: ids.length });
    x += side + GAP;
    shelf = Math.max(shelf, side);
  }
  const height = Math.ceil(y + shelf);

  const nodes: PlacedNode[] = model.nodes.flatMap((n) => {
    const p = pos.get(n.id);
    return p ? [{ ...n, x: round(p.x), y: round(p.y), r: round(p.r), label: Boolean(n.center) || n.operator || labelled.has(n.id) }] : [];
  });
  const maxPayments = Math.max(1, ...model.edges.map((e) => e.payments));
  const edges: PlacedEdge[] = model.edges.flatMap((e) => {
    const a = pos.get(e.payer);
    const b = pos.get(e.payee);
    if (!a || !b) return [];
    const seg = trim(a, b, e.kind === "two-way" ? 2.5 : 0);
    return [{ ...e, ...seg, width: round(0.8 + 2.4 * Math.sqrt(e.payments / maxPayments)) }];
  });
  const creations: PlacedCreation[] = model.creations.flatMap((c) => {
    const a = pos.get(c.creator);
    const b = pos.get(c.account);
    return a && b ? [{ ...c, ...trim(a, b, 0) }] : [];
  });
  return {
    width,
    height,
    groups,
    nodes,
    edges,
    creations,
    hidden: { groups: hiddenGroups.length, accounts: hiddenGroups.reduce((s, g) => s + g.length, 0) },
  };
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * The line from `a` to `b`, starting at `a`'s edge and stopping short of `b`'s so an arrow
 * head shows. `offset` moves it sideways, so the two lines of a two-way pair sit apart.
 */
function trim(
  a: { x: number; y: number; r: number },
  b: { x: number; y: number; r: number },
  offset: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const ox = -uy * offset;
  const oy = ux * offset;
  return {
    x1: round(a.x + ux * a.r + ox),
    y1: round(a.y + uy * a.r + oy),
    x2: round(b.x - ux * (b.r + 3) + ox),
    y2: round(b.y - uy * (b.r + 3) + oy),
  };
}
