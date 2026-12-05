// Layout for the evidence graph: one account, its payers, and the account-creation evidence
// the rules already found. Pure and deterministic: no clock, no random numbers, no I/O, and
// every list is sorted by a stable key before it is used, so the same data always draws the
// same picture.
//
// Money stays in integer strings and is compared as BigInt. A float appears only where a
// pixel size is worked out.
//
// The picture is built in rows. The account under review sits in the middle; every payer has
// a row on an arc to its right (and, when there are many, a second arc to its left), so every
// label is horizontal and has a row to itself. Account-creation evidence is drawn outside the
// arc as a tree: the creating account sits further out and a bracket runs to each account it
// created. Evidence that reaches the account under review itself runs back to the middle.

export type StepTone = "hard" | "cluster" | "muted";
export type StepHow = "created" | "funded" | "created and funded" | "traces back";

/** One payer of the account under review, in one window. */
export interface GraphPayer {
  id: string;
  /** Integer strings per asset, in the asset's smallest unit. */
  amountRaw: Record<string, string>;
  paymentCount: number;
  /** A hard link (rules R0, R1a to R1f): the rule codes and the short label. Null when none. */
  link: { rules: string[]; label: string } | null;
  /** True when the only link is an inconclusive one (shared intermediary). It moves nothing. */
  inconclusive: boolean;
  /** Rule R6: the account this payer's cluster traces back to. Null when it is in none. */
  cluster: string | null;
  /** Rule R4: money also went from the account under review to this payer. */
  flow: {
    observed: "direct" | "circular" | null;
    /** The account under review paid this payer directly. */
    returned: boolean;
    /** Circular form: the account under review paid `account`, and `account` paid this payer. */
    via: { account: string; enough: boolean }[];
  } | null;
  /** Rule R2: every indexed payment of this payer went to the account under review. */
  single: boolean;
  /** The payer's creator, for its accessible name only. It draws nothing by itself. */
  creator: string | null;
}

/** `creator` created (or funded) `account`. The evidence a link or a cluster rests on. */
export interface GraphStep {
  account: string;
  creator: string;
  tone: StepTone;
  how: StepHow;
}

export interface GraphCluster {
  /** The account the members trace back to. It may be a member itself. */
  creator: string;
  payers: string[];
  /** Creation steps from the members up to `creator`. */
  steps: GraphStep[];
  /** "5 payers created by one account" */
  label: string;
}

export interface GraphInput {
  center: string;
  payers: GraphPayer[];
  /** Creation steps behind hard links and inconclusive links. */
  steps: GraphStep[];
  clusters: GraphCluster[];
  /** Accounts on the intermediary list that appear in `steps`. They never create a link. */
  intermediaries: string[];
}

export interface LayoutOptions {
  variant: "wide" | "narrow";
  /** Payer nodes drawn before the rest are folded into one. Default 24. */
  maxPayers?: number;
  /** How an amount reads in a label. The default joins the raw integers. */
  amountText?: (raw: Record<string, string>) => string;
}

export type NodeKind = "center" | "payer" | "group" | "more" | "ancestor" | "step" | "via";
export type NodeTone = "ink" | "hard" | "cluster" | "muted" | "flow";
export type LineRole = "id" | "amount" | "hard" | "cluster" | "muted" | "note";

export interface LabelLine {
  text: string;
  role: LineRole;
}

export interface NodeLabel {
  lines: LabelLine[];
  x: number;
  /** Baseline of the first line. */
  y: number;
  anchor: "start" | "end" | "middle";
  /** False when there is no room: the label is then shown on hover and focus only. */
  shown: boolean;
}

export interface LayoutNode {
  /** The account id, or "group:<creator>" for a collapsed cluster, or "more". */
  id: string;
  kind: NodeKind;
  /** The account this node stands for. Null for a collapsed cluster and for "more". */
  account: string | null;
  x: number;
  y: number;
  r: number;
  tone: NodeTone;
  intermediary: boolean;
  /** Rule R2 marker. */
  single: boolean;
  /** Payers this node stands for: 1 for a payer, more for a group. Null for other kinds. */
  count: number | null;
  amountRaw: Record<string, string> | null;
  paymentCount: number | null;
  /** The payer behind a payer node. */
  payer: GraphPayer | null;
  /** Member ids of a collapsed cluster. */
  members: string[];
  /** The account that created this one, where the evidence drawn says so. */
  createdBy: string | null;
  label: NodeLabel | null;
}

export type EdgeKind = "payment" | "creation" | "link" | "return" | "via";

export interface Arrow {
  x: number;
  y: number;
  /** Degrees, 0 pointing right, clockwise on screen. */
  angle: number;
  /** 1 is full size; smaller where arrowheads sit close together. */
  size: number;
}

export interface LayoutEdge {
  id: string;
  kind: EdgeKind;
  tone: NodeTone;
  /** Money or creation runs from `from` to `to`. */
  from: string;
  to: string;
  /** An SVG path. A payment is a closed wedge to fill; everything else is a line to stroke. */
  d: string;
  /** Payment only: width at the payer's end, in pixels. */
  width: number | null;
  /** Payment only: the payer's amount against the largest one drawn, in basis points. */
  shareBps: number | null;
  how: StepHow | null;
  arrow: Arrow | null;
  label: { text: string; x: number; y: number } | null;
  /** Accounts passed on the way that have no node of their own position (drawn as dots). */
  through: string[];
}

export interface LayoutHull {
  id: string;
  creator: string;
  d: string;
  count: number;
}

export interface GraphSummary {
  /** Payers in the data. */
  payers: number;
  /** Payers with a node of their own. */
  drawn: number;
  hardLinked: number;
  inconclusive: number;
  clusters: number;
  clustered: number;
  twoWay: number;
  single: number;
  /** Payers folded into the "+ N more payers" node. */
  more: number;
  /** Clusters drawn as one node. */
  collapsed: { creator: string; size: number }[];
  maxPayers: number;
  /** The asset whose amounts set the line widths. */
  scaleAsset: string | null;
  /** Every asset any payer paid in, HBAR first. */
  assets: string[];
  /** Payers that paid nothing in `scaleAsset`: drawn with the thinnest line. */
  offScale: number;
}

export interface GraphLayout {
  empty: boolean;
  variant: "wide" | "narrow";
  viewBox: { x: number; y: number; width: number; height: number };
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  hulls: LayoutHull[];
  summary: GraphSummary;
}

export const DEFAULT_MAX_PAYERS = 24;
export const HBAR_ASSET = "0.0.0";

interface Variant {
  width: number;
  rxFan: number;
  rxBoth: number;
  ryMinFan: number;
  ryMinBoth: number;
  ryMax: number;
  fanMax: number;
  pitchMax: number;
  pitchMin: number;
  pitchFloor: number;
  level: number;
  nodeR: number;
  centerR: number;
  bigR: number;
  font: number;
  line: number;
  wMax: number;
  wMin: number;
  bow: number;
  pad: number;
  wrap: number;
  /** The furthest a row may sit from the middle, as a share of the arc's half height. */
  sinFan: number;
  sinBoth: number;
  /** Rows run down from the account under review instead of to both sides of it. */
  fromTop: boolean;
}

const VARIANTS: Record<"wide" | "narrow", Variant> = {
  wide: {
    width: 1000,
    rxFan: 380,
    rxBoth: 240,
    ryMinFan: 270,
    ryMinBoth: 235,
    ryMax: 290,
    fanMax: 7,
    pitchMax: 46,
    pitchMin: 30,
    pitchFloor: 12,
    level: 18,
    nodeR: 5,
    centerR: 22,
    bigR: 12,
    font: 11.5,
    line: 14,
    wMax: 9,
    wMin: 1.2,
    bow: 17,
    pad: 14,
    wrap: 36,
    sinFan: 0.86,
    // Rows on both sides stay nearer the horizontal, so the space under the middle is free
    // for the label of the account under review.
    sinBoth: 0.7,
    fromTop: false,
  },
  narrow: {
    width: 344,
    rxFan: 150,
    rxBoth: 150,
    ryMinFan: 230,
    ryMinBoth: 230,
    ryMax: 700,
    fanMax: Number.POSITIVE_INFINITY,
    pitchMax: 42,
    pitchMin: 28,
    pitchFloor: 12,
    level: 9,
    nodeR: 4.5,
    centerR: 13,
    bigR: 11,
    font: 10.5,
    line: 13,
    wMax: 6,
    wMin: 1,
    bow: 12,
    pad: 8,
    wrap: 21,
    sinFan: 0.86,
    sinBoth: 0.86,
    // On a phone the account sits at the top left and its payers run down the page, so the
    // space above it is free for its label and the rows read from the top.
    fromTop: true,
  },
};

/** Distance between the lines of a label, for whoever draws them. */
export const LINE_HEIGHT: Record<"wide" | "narrow", number> = { wide: VARIANTS.wide.line, narrow: VARIANTS.narrow.line };

const MONO = 0.602;
const SANS = 0.5;

// --- small pure helpers ----------------------------------------------------------------------

/** Hedera ids in numeric order ("0.0.9" before "0.0.10"); anything else as plain strings. */
export function compareIds(a: string, b: string): number {
  const pa = /^\d+(\.\d+)*$/.test(a) ? a.split(".") : null;
  const pb = /^\d+(\.\d+)*$/.test(b) ? b.split(".") : null;
  if (pa && pb) {
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      const x = BigInt(pa[i] ?? "0");
      const y = BigInt(pb[i] ?? "0");
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function big(raw: string | undefined): bigint {
  return raw !== undefined && /^\d+$/.test(raw) ? BigInt(raw) : 0n;
}

/** HBAR first, then the other assets by id. */
function compareAssets(a: string, b: string): number {
  if (a === b) return 0;
  if (a === HBAR_ASSET) return -1;
  if (b === HBAR_ASSET) return 1;
  return compareIds(a, b);
}

function addRaw(into: Map<string, bigint>, raw: Record<string, string>): void {
  for (const [asset, value] of Object.entries(raw)) {
    const v = big(value);
    if (v > 0n) into.set(asset, (into.get(asset) ?? 0n) + v);
  }
}

function toRaw(map: Map<string, bigint>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const asset of [...map.keys()].sort(compareAssets)) out[asset] = map.get(asset)!.toString();
  return out;
}

/**
 * The asset whose amounts set the line widths: the one most payers paid in; HBAR, then the
 * lower id, on a tie. Amounts in two assets cannot be added or compared without a price, so
 * one is chosen and the caption says which.
 */
export function scaleAsset(payers: readonly GraphPayer[]): string | null {
  const counts = new Map<string, number>();
  for (const p of payers) {
    for (const [asset, value] of Object.entries(p.amountRaw)) {
      if (big(value) > 0n) counts.set(asset, (counts.get(asset) ?? 0) + 1);
    }
  }
  const ranked = [...counts.entries()].sort(([a, x], [b, y]) => y - x || compareAssets(a, b));
  return ranked[0]?.[0] ?? null;
}

const f = (n: number): number => Math.round(n * 100) / 100;
const pt = (x: number, y: number): string => `${f(x)} ${f(y)}`;

function wrapText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ")) {
    if (current && current.length + 1 + word.length > max) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

const defaultAmountText = (raw: Record<string, string>): string =>
  Object.keys(raw)
    .sort(compareAssets)
    .map((asset) => `${raw[asset]} ${asset}`)
    .join(" + ");

// --- the layout ------------------------------------------------------------------------------

interface Unit {
  id: string;
  kind: "payer" | "group" | "more";
  payer: GraphPayer | null;
  members: GraphPayer[];
  amount: Map<string, bigint>;
  paymentCount: number;
  cluster: GraphCluster | null;
}

interface Row {
  side: 1 | -1;
  y: number;
  index: number;
}

function emptyLayout(variant: "wide" | "narrow", maxPayers: number): GraphLayout {
  return {
    empty: true,
    variant,
    viewBox: { x: 0, y: 0, width: 0, height: 0 },
    nodes: [],
    edges: [],
    hulls: [],
    summary: {
      payers: 0,
      drawn: 0,
      hardLinked: 0,
      inconclusive: 0,
      clusters: 0,
      clustered: 0,
      twoWay: 0,
      single: 0,
      more: 0,
      collapsed: [],
      maxPayers,
      scaleAsset: null,
      assets: [],
      offScale: 0,
    },
  };
}

export function layoutGraph(input: GraphInput, options: LayoutOptions): GraphLayout {
  const V = VARIANTS[options.variant];
  const maxPayers = Math.max(1, options.maxPayers ?? DEFAULT_MAX_PAYERS);
  const amountText = options.amountText ?? defaultAmountText;
  const center = input.center;

  // Payers, once each, in id order. A payer can never be the account under review.
  const seenPayers = new Set<string>();
  const payers = [...input.payers]
    .sort((a, b) => compareIds(a.id, b.id))
    .filter((p) => p.id !== center && !seenPayers.has(p.id) && (seenPayers.add(p.id), true));
  if (payers.length === 0) return emptyLayout(options.variant, maxPayers);
  const payerById = new Map(payers.map((p) => [p.id, p]));

  const scale = scaleAsset(payers);
  const assets = [...new Set(payers.flatMap((p) => Object.keys(p.amountRaw).filter((a) => big(p.amountRaw[a]) > 0n)))].sort(
    compareAssets,
  );
  const amountOrder = (a: Map<string, bigint>, b: Map<string, bigint>): number => {
    for (const asset of scale ? [scale, ...assets.filter((x) => x !== scale)] : assets) {
      const x = a.get(asset) ?? 0n;
      const y = b.get(asset) ?? 0n;
      if (x !== y) return x > y ? -1 : 1;
    }
    return 0;
  };
  const amountOf = (p: GraphPayer): Map<string, bigint> => {
    const m = new Map<string, bigint>();
    addRaw(m, p.amountRaw);
    return m;
  };

  // Clusters: members that are payers here, at least two of them; largest first.
  const clusters = input.clusters
    .map((c) => ({ ...c, payers: [...new Set(c.payers)].filter((id) => payerById.has(id)).sort(compareIds) }))
    .filter((c) => c.payers.length >= 2)
    .sort((a, b) => b.payers.length - a.payers.length || compareIds(a.creator, b.creator));
  const clusterOf = new Map<string, (typeof clusters)[number]>();
  for (const c of clusters) for (const id of c.payers) if (!clusterOf.has(id)) clusterOf.set(id, c);

  // --- the cap ---------------------------------------------------------------------------
  // Every payer with a hard link, a cluster or an indicator is drawn. When those alone are
  // more than the cap, clusters are folded into one node each, largest first, until they fit.
  // Plain payers fill what room is left, largest amounts first; the rest become one node.
  const flagged = payers.filter((p) => p.link || clusterOf.has(p.id) || p.flow || p.single);
  const plain = payers
    .filter((p) => !flagged.includes(p))
    .sort((a, b) => amountOrder(amountOf(a), amountOf(b)) || compareIds(a.id, b.id));
  const collapsed = new Set<(typeof clusters)[number]>();
  const flaggedUnits = (): number =>
    flagged.filter((p) => !collapsed.has(clusterOf.get(p.id)!)).length + collapsed.size;
  for (const c of clusters) {
    if (flaggedUnits() <= maxPayers) break;
    collapsed.add(c);
  }
  const room = Math.max(0, maxPayers - flaggedUnits());
  let shownPlain = plain.slice(0, room);
  let rest = plain.slice(room);
  if (rest.length === 1) {
    shownPlain = plain;
    rest = [];
  }

  const units = new Map<string, Unit>();
  const unitOfAccount = new Map<string, string>();
  const addUnit = (u: Unit): void => {
    units.set(u.id, u);
    if (u.kind !== "more") for (const m of u.members) unitOfAccount.set(m.id, u.id);
  };
  for (const p of [...flagged, ...shownPlain]) {
    const c = clusterOf.get(p.id);
    if (c && collapsed.has(c)) continue;
    addUnit({ id: p.id, kind: "payer", payer: p, members: [p], amount: amountOf(p), paymentCount: p.paymentCount, cluster: c ?? null });
  }
  for (const c of clusters) {
    if (!collapsed.has(c)) continue;
    const members = c.payers.map((id) => payerById.get(id)!);
    const amount = new Map<string, bigint>();
    for (const m of members) addRaw(amount, m.amountRaw);
    addUnit({
      id: `group:${c.creator}`,
      kind: "group",
      payer: null,
      members,
      amount,
      paymentCount: members.reduce((n, m) => n + m.paymentCount, 0),
      cluster: c,
    });
  }
  if (rest.length > 0) {
    const amount = new Map<string, bigint>();
    for (const m of rest) addRaw(amount, m.amountRaw);
    addUnit({ id: "more", kind: "more", payer: null, members: rest, amount, paymentCount: rest.reduce((n, m) => n + m.paymentCount, 0), cluster: null });
  }
  const hidden = new Set(rest.map((p) => p.id));
  const isUnit = (id: string): boolean => units.has(id);

  // --- creation steps to a forest ----------------------------------------------------------
  // A step that touches the account under review is a spoke to the middle; every other step
  // is an edge of the tree drawn outside the arc.
  const toneRank: Record<StepTone, number> = { hard: 0, cluster: 1, muted: 2 };
  const steps: GraphStep[] = [...input.steps];
  for (const c of clusters) {
    if (!collapsed.has(c)) steps.push(...c.steps);
    else if (!c.payers.includes(c.creator)) {
      steps.push({ account: `group:${c.creator}`, creator: c.creator, tone: "cluster", how: "traces back" });
    }
  }
  const node = (account: string): string | null => {
    if (hidden.has(account)) return null;
    const unit = unitOfAccount.get(account);
    if (unit !== undefined) return unit === account ? account : null; // a folded member has no node
    return account;
  };
  const ordered = steps
    .filter((s) => s.account !== s.creator)
    .sort(
      (a, b) =>
        toneRank[a.tone] - toneRank[b.tone] ||
        compareIds(a.account, b.account) ||
        compareIds(a.creator, b.creator) ||
        (a.how < b.how ? -1 : a.how > b.how ? 1 : 0),
    );

  interface Parent {
    creator: string;
    tone: StepTone;
    how: StepHow;
  }
  const parent = new Map<string, Parent>();
  /** Accounts the account under review created or funded. */
  const down = new Map<string, Parent>();
  /** The account under review's own creation chain, nearest first. */
  let centerParent: Parent | null = null;
  const mergeHow = (a: StepHow, b: StepHow): StepHow =>
    a === b ? a : (a === "funded" && b === "created") || (a === "created" && b === "funded") ? "created and funded" : a === "traces back" ? b : a;
  const wouldLoop = (account: string, creator: string): boolean => {
    let cur: string | undefined = creator;
    for (let i = 0; cur !== undefined && i < 64; i += 1) {
      if (cur === account) return true;
      cur = parent.get(cur)?.creator;
    }
    return false;
  };
  for (const s of ordered) {
    if (s.account === center) {
      if (!centerParent && s.how !== "funded") centerParent = { creator: s.creator, tone: s.tone, how: s.how };
      continue;
    }
    const account = s.account.startsWith("group:") ? s.account : node(s.account);
    if (account === null) continue;
    if (s.creator === center) {
      const had = down.get(account);
      down.set(account, had ? { creator: center, tone: had.tone, how: mergeHow(had.how, s.how) } : { creator: center, tone: s.tone, how: s.how });
      continue;
    }
    if (s.how === "funded") continue; // only the account under review is ever drawn as a funder
    const creator = node(s.creator);
    if (creator === null || creator === account) continue;
    if (parent.has(account) || wouldLoop(account, creator)) continue;
    parent.set(account, { creator, tone: s.tone, how: s.how });
  }

  const children = new Map<string, string[]>();
  const rebuildChildren = (): void => {
    children.clear();
    for (const [account, p] of parent) {
      const list = children.get(p.creator);
      if (list) list.push(account);
      else children.set(p.creator, [account]);
    }
  };
  // Drop accounts that lead to no drawn payer: a creator whose payers were all folded away.
  for (let changed = true; changed; ) {
    changed = false;
    rebuildChildren();
    for (const account of [...parent.keys()]) {
      if (!isUnit(account) && !children.has(account) && !down.has(account)) {
        parent.delete(account);
        changed = true;
      }
    }
  }
  rebuildChildren();
  const inForest = (id: string): boolean => parent.has(id) || children.has(id);

  // The account under review's own creation chain, up to the first account that has a place.
  const chain: string[] = [];
  let upAnchor: string | null = null;
  let upTone: StepTone = "hard";
  if (centerParent) {
    upTone = centerParent.tone;
    let cur: string | undefined = centerParent.creator;
    const seen = new Set<string>();
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      const id = node(cur);
      if (id !== null && (isUnit(id) || children.has(id))) {
        upAnchor = id;
        break;
      }
      chain.push(cur);
      cur = input.steps.find((s) => s.account === cur && s.how !== "funded")?.creator;
    }
    if (upAnchor === null) chain.length = 0;
  }
  // A down spoke to an account that ended up with no place is dropped too.
  for (const account of [...down.keys()]) {
    if (!isUnit(account) && !children.has(account)) down.delete(account);
  }

  // --- order ---------------------------------------------------------------------------
  const subtreeAmount = new Map<string, Map<string, bigint>>();
  const amountUnder = (id: string): Map<string, bigint> => {
    const known = subtreeAmount.get(id);
    if (known) return known;
    const sum = new Map<string, bigint>(units.get(id)?.amount ?? []);
    subtreeAmount.set(id, sum);
    for (const c of children.get(id) ?? []) for (const [a, v] of amountUnder(c)) sum.set(a, (sum.get(a) ?? 0n) + v);
    return sum;
  };
  const kids = (id: string): string[] =>
    [...(children.get(id) ?? [])].sort((a, b) => amountOrder(amountUnder(a), amountUnder(b)) || compareIds(a, b));
  const roots = [...new Set([...children.keys(), ...parent.keys()])].filter((id) => !parent.has(id)).sort(compareIds);
  const ownsRow = (id: string): boolean => isUnit(id) || !parent.has(id) || id === upAnchor || down.has(id);

  const sequence = (id: string): string[] => {
    const parts = kids(id).map(sequence);
    if (!ownsRow(id)) return parts.flat();
    if (parent.has(id)) return [id, ...parts.flat()];
    // A root sits between its branches, as near the middle as a branch boundary allows.
    const total = parts.reduce((n, p) => n + p.length, 0);
    let at = 0;
    let best = Number.POSITIVE_INFINITY;
    let run = 0;
    for (let k = 0; k <= parts.length; k += 1) {
      const off = Math.abs(run - total / 2);
      if (off < best) {
        best = off;
        at = k;
      }
      run += parts[k]?.length ?? 0;
    }
    return [...parts.slice(0, at).flat(), id, ...parts.slice(at).flat()];
  };

  const treeTone = (root: string): StepTone => {
    let best: StepTone = "muted";
    const walk = (id: string): void => {
      const candidates: (StepTone | undefined)[] = [parent.get(id)?.tone, down.get(id)?.tone, id === upAnchor ? upTone : undefined];
      if (units.get(id)?.payer?.link) candidates.push("hard");
      for (const t of candidates) if (t && toneRank[t] < toneRank[best]) best = t;
      for (const c of children.get(id) ?? []) walk(c);
    };
    walk(root);
    return best;
  };

  interface Block {
    rank: number;
    amount: Map<string, bigint>;
    key: string;
    rows: string[];
  }
  const blocks: Block[] = [];
  for (const root of roots) {
    blocks.push({ rank: toneRank[treeTone(root)], amount: amountUnder(root), key: root, rows: sequence(root) });
  }
  for (const u of [...units.values()].sort((a, b) => compareIds(a.id, b.id))) {
    if (inForest(u.id)) continue;
    const p = u.payer;
    const rank = u.kind === "more" ? 5 : u.kind === "group" ? 1 : p?.link ? 0 : p && clusterOf.has(p.id) ? 1 : p?.flow || p?.single ? 3 : 4;
    blocks.push({ rank, amount: u.amount, key: u.id, rows: [u.id] });
  }
  blocks.sort((a, b) => a.rank - b.rank || amountOrder(a.amount, b.amount) || compareIds(a.key, b.key));

  // An account that money passed through on its way back (rule R4, circular form) gets a row
  // beside the first payer it paid, unless it already has a place.
  const viaOwner = new Map<string, string>();
  for (const u of [...units.values()].sort((a, b) => compareIds(a.id, b.id))) {
    for (const m of u.members) {
      for (const v of m.flow?.via ?? []) {
        if (v.account === center || hidden.has(v.account)) continue;
        const placed = node(v.account);
        if (placed !== null && (isUnit(placed) || inForest(placed))) continue;
        if (!viaOwner.has(v.account)) viaOwner.set(v.account, u.id);
      }
    }
  }
  for (const [via, owner] of [...viaOwner.entries()].sort(([a], [b]) => compareIds(a, b))) {
    const block = blocks.find((b) => b.rows.includes(owner));
    if (block) block.rows.splice(block.rows.indexOf(owner) + 1, 0, via);
  }

  // --- sides and rows --------------------------------------------------------------------
  const all = blocks.flatMap((b) => b.rows);
  const total = all.length;
  let split = total;
  if (options.variant === "wide" && total > V.fanMax && blocks.length > 1) {
    let run = 0;
    let best = Number.POSITIVE_INFINITY;
    for (const b of blocks.slice(0, -1)) {
      run += b.rows.length;
      const off = Math.abs(run - total / 2);
      if (off <= best) {
        best = off;
        split = run;
      }
    }
  }
  const fan = split === total;
  const sideCounts = fan ? [total] : [split, total - split];
  const most = Math.max(...sideCounts);
  const rx = fan ? V.rxFan : V.rxBoth;
  const ryMin = fan ? V.ryMinFan : V.ryMinBoth;
  const ryMax = Math.max(V.ryMax, ryMin);
  const SIN_MAX = fan ? V.sinFan : V.sinBoth;
  let pitch = V.pitchMax;
  let ry = ryMin;
  if (most > 1) {
    const reach = (V.fromTop ? 1 : 2) * SIN_MAX;
    const need = (p: number): number => ((most - 1) * p) / reach;
    if (need(pitch) > ryMin) pitch = Math.max(V.pitchMin, (reach * ryMin) / (most - 1));
    if (need(pitch) > ryMax) pitch = Math.max(V.pitchFloor, (reach * ryMax) / (most - 1));
    ry = Math.max(ryMin, need(pitch));
  }
  const rows = new Map<string, Row>();
  all.forEach((id, i) => {
    if (V.fromTop) rows.set(id, { side: 1, y: i * pitch, index: i });
    else if (i < split) rows.set(id, { side: 1, y: (i - (sideCounts[0]! - 1) / 2) * pitch, index: i });
    else {
      const j = i - split;
      rows.set(id, { side: -1, y: ((sideCounts[1]! - 1) / 2 - j) * pitch, index: i });
    }
  });
  /** x of the arc at height y, on the right side. */
  const ringX = (y: number): number => rx * Math.sqrt(Math.max(0, 1 - (y / ry) * (y / ry)));

  // --- tree heights and positions --------------------------------------------------------
  const heightOf = new Map<string, number>();
  const height = (id: string): number => {
    const known = heightOf.get(id);
    if (known !== undefined) return known;
    const list = children.get(id) ?? [];
    const h = list.length === 0 ? 0 : 1 + Math.max(...list.map(height));
    heightOf.set(id, h);
    return h;
  };
  const rootOf = (id: string): string => {
    let cur = id;
    for (let i = 0; i < 64 && parent.has(cur); i += 1) cur = parent.get(cur)!.creator;
    return cur;
  };
  /** The rows a tree node spans: its own, or those of the payers under it. */
  const span = (id: string): Row[] => {
    const own = rows.get(id);
    const below = (children.get(id) ?? []).flatMap(span);
    return own ? [own, ...below] : below;
  };
  const rowOf = (id: string): Row => {
    const own = rows.get(id);
    if (own) return own;
    const below = span(id);
    const ys = below.map((r) => r.y);
    return { side: below[0]?.side ?? 1, y: (Math.min(...ys) + Math.max(...ys)) / 2, index: -1 };
  };

  const nodes = new Map<string, LayoutNode>();
  const put = (n: LayoutNode): LayoutNode => {
    nodes.set(n.id, n);
    return n;
  };
  const intermediaries = new Set(input.intermediaries);
  const blank = (id: string, kind: NodeKind, x: number, y: number, r: number, tone: NodeTone): LayoutNode => ({
    id,
    kind,
    account: kind === "group" || kind === "more" ? null : id,
    x,
    y,
    r,
    tone,
    intermediary: intermediaries.has(id),
    single: false,
    count: null,
    amountRaw: null,
    paymentCount: null,
    payer: null,
    members: [],
    createdBy: parent.get(id)?.creator ?? (down.has(id) ? center : null),
    label: null,
  });

  put({ ...blank(center, "center", 0, 0, V.centerR, "ink"), createdBy: centerParent && upAnchor ? centerParent.creator : null });

  for (const u of units.values()) {
    const row = rows.get(u.id)!;
    const p = u.payer;
    const n = blank(u.id, u.kind, row.side * ringX(row.y), row.y, u.kind === "payer" ? V.nodeR : V.bigR, p?.link ? "hard" : "ink");
    n.single = u.kind === "payer" ? !!p?.single : false;
    n.count = u.members.length;
    n.amountRaw = toRaw(u.amount);
    n.paymentCount = u.paymentCount;
    n.payer = p;
    n.members = u.kind === "payer" ? [] : u.members.map((m) => m.id);
    put(n);
  }
  const stepTone = (t: StepTone): NodeTone => (t === "hard" ? "hard" : t === "cluster" ? "cluster" : "muted");
  for (const id of [...new Set([...children.keys(), ...parent.keys()])].sort(compareIds)) {
    if (isUnit(id)) continue;
    const row = rowOf(id);
    const tones = [parent.get(id)?.tone, down.get(id)?.tone, id === upAnchor ? upTone : undefined, ...(children.get(id) ?? []).map((c) => parent.get(c)!.tone)];
    const best = tones.reduce<StepTone>((b, t) => (t && toneRank[t] < toneRank[b] ? t : b), "muted");
    const x = row.side * (ringX(row.y) + height(id) * V.level);
    put(blank(id, rows.has(id) ? "ancestor" : "step", x, row.y, rows.has(id) ? 4 : 2.6, intermediaries.has(id) ? "muted" : stepTone(best)));
  }
  for (const via of [...viaOwner.keys()].sort(compareIds)) {
    const row = rows.get(via);
    if (!row) continue;
    put(blank(via, "via", row.side * ringX(row.y) * 0.56, row.y * 0.56, 3.6, "flow"));
  }

  // --- edges ---------------------------------------------------------------------------
  const edges: LayoutEdge[] = [];
  const edge = (e: Partial<LayoutEdge> & Pick<LayoutEdge, "id" | "kind" | "tone" | "from" | "to" | "d">): LayoutEdge => {
    const full: LayoutEdge = { width: null, shareBps: null, how: null, arrow: null, label: null, through: [], ...e };
    edges.push(full);
    return full;
  };

  // Payments: a wedge from each payer to the middle, widest at the payer.
  const scaleOf = (u: Unit): bigint => (scale ? (u.amount.get(scale) ?? 0n) : 0n);
  let largest = 0n;
  for (const u of units.values()) if (scaleOf(u) > largest) largest = scaleOf(u);
  // Arrowheads meet round the middle: where rows are many they are drawn smaller.
  const tipR = V.centerR + 5;
  const angles = [...units.keys()].map((id) => Math.atan2(nodes.get(id)!.y, nodes.get(id)!.x)).sort((a, b) => a - b);
  let gap = Number.POSITIVE_INFINITY;
  angles.forEach((a, i) => {
    if (i > 0) gap = Math.min(gap, (a - angles[i - 1]!) * tipR);
  });
  if (angles.length > 2) gap = Math.min(gap, (angles[0]! + 2 * Math.PI - angles.at(-1)!) * tipR);
  const headSize = f(Math.max(0.5, Math.min(1, gap / 6.2)));
  for (const u of [...units.values()].sort((a, b) => rows.get(a.id)!.index - rows.get(b.id)!.index)) {
    const n = nodes.get(u.id)!;
    const bps = largest > 0n ? Number((scaleOf(u) * 10000n) / largest) : 0;
    const w = V.wMin + ((V.wMax - V.wMin) * bps) / 10000;
    const len = Math.hypot(n.x, n.y);
    const dx = -n.x / len;
    const dy = -n.y / len;
    const sx = n.x + dx * (n.r + 1.5);
    const sy = n.y + dy * (n.r + 1.5);
    const tip = tipR;
    const neck = tip + 5.5 * headSize;
    const ex = -dx * neck;
    const ey = -dy * neck;
    const nx = -dy;
    const ny = dx;
    const thin = Math.min(w, 1) / 2;
    const d = `M${pt(sx + (nx * w) / 2, sy + (ny * w) / 2)}L${pt(ex + nx * thin, ey + ny * thin)}L${pt(ex - nx * thin, ey - ny * thin)}L${pt(sx - (nx * w) / 2, sy - (ny * w) / 2)}Z`;
    edge({
      id: `pay:${u.id}`,
      kind: "payment",
      tone: "ink",
      from: u.id,
      to: center,
      d,
      width: f(w),
      shareBps: bps,
      arrow: { x: f(-dx * tip), y: f(-dy * tip), angle: f((Math.atan2(dy, dx) * 180) / Math.PI), size: headSize },
    });
  }

  /**
   * A curve between the middle and a node, bowed so it clears the payment wedge. It bows away
   * from the middle row, and less where another row sits on that side.
   */
  const bowed = (to: Sided, towardNode: boolean, dots: number): { d: string; arrow: Arrow; mid: { x: number; y: number }; at: { x: number; y: number }[] } => {
    const len = Math.hypot(to.x, to.y);
    const ux = to.x / len;
    const uy = to.y / len;
    const a = { x: ux * (V.centerR + 6), y: uy * (V.centerR + 6) };
    const b = { x: to.x - ux * (to.r + 4), y: to.y - uy * (to.r + 4) };
    const outward = to.y < -0.01 ? -1 : 1;
    const crowded = [...rows.values()].some((r) => r.side === to.side && (r.y - to.y) * outward > 0.01);
    const bow = outward * to.side * (crowded ? Math.max(6, Math.min(V.bow, pitch * 0.2)) : V.bow);
    const c = { x: (a.x + b.x) / 2 - uy * bow * 2, y: (a.y + b.y) / 2 + ux * bow * 2 };
    const q = (t: number): { x: number; y: number } => ({
      x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
      y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
    });
    const end = towardNode ? b : a;
    const from = towardNode ? a : b;
    const angle = (Math.atan2(end.y - c.y, end.x - c.x) * 180) / Math.PI;
    const at = Array.from({ length: dots }, (_, i) => q(towardNode ? (i + 1) / (dots + 1) : 1 - (i + 1) / (dots + 1)));
    return {
      d: `M${pt(from.x, from.y)}Q${pt(c.x, c.y)} ${pt(end.x, end.y)}`,
      arrow: { x: f(end.x), y: f(end.y), angle: f(angle), size: 1 },
      mid: q(0.5),
      at,
    };
  };
  const sideOf = (n: LayoutNode): 1 | -1 => (n.x < 0 ? -1 : 1);
  type Sided = LayoutNode & { side: 1 | -1 };
  const sided = (n: LayoutNode): Sided => ({ ...n, side: sideOf(n) });

  /** From a creating account outside the arc straight in along its row, then to the middle. */
  const elbow = (hub: LayoutNode, towardHub: boolean, dots: number): { d: string; arrow: Arrow; at: { x: number; y: number }[] } => {
    const side = sideOf(hub);
    const ring = { x: side * ringX(hub.y), y: hub.y };
    const len = Math.hypot(ring.x, ring.y);
    const ux = ring.x / len;
    const uy = ring.y / len;
    const inner = { x: ux * (V.centerR + 6), y: uy * (V.centerR + 6) };
    const outer = { x: hub.x - side * (hub.r + 3), y: hub.y };
    const at = Array.from({ length: dots }, (_, i) => {
      // The first dot is the one nearest the creating account.
      const t = 1 - (i + 1) / (dots + 1);
      return { x: inner.x + (ring.x - inner.x) * t, y: inner.y + (ring.y - inner.y) * t };
    });
    return towardHub
      ? { d: `M${pt(inner.x, inner.y)}L${pt(ring.x, ring.y)}L${pt(outer.x, outer.y)}`, arrow: { x: f(outer.x), y: f(outer.y), angle: side === 1 ? 0 : 180, size: 1 }, at }
      : {
          d: `M${pt(outer.x, outer.y)}L${pt(ring.x, ring.y)}L${pt(inner.x, inner.y)}`,
          arrow: { x: f(inner.x), y: f(inner.y), angle: f((Math.atan2(-uy, -ux) * 180) / Math.PI), size: 1 },
          at,
        };
  };

  const dot = (id: string, x: number, y: number, tone: NodeTone, createdBy: string | null): void => {
    if (nodes.has(id)) return;
    put({ ...blank(id, "step", f(x), f(y), 2.6, intermediaries.has(id) ? "muted" : tone), createdBy });
  };

  // The account under review's own creation, back to the first account with a place.
  const spokeOf = new Map<string, LayoutEdge>();
  if (upAnchor !== null) {
    const anchor = nodes.get(upAnchor)!;
    const tone = stepTone(upTone);
    const path = isUnit(upAnchor) ? bowed(sided(anchor), false, chain.length) : elbow(anchor, false, chain.length);
    // `chain` runs from the account under review outward; the dots run the other way.
    const outward = [...chain].reverse();
    outward.forEach((id, i) => dot(id, path.at[i]!.x, path.at[i]!.y, tone, outward[i - 1] ?? upAnchor));
    const e = edge({ id: `up:${upAnchor}`, kind: "creation", tone, from: upAnchor, to: center, d: path.d, how: "created", arrow: path.arrow, through: outward });
    if (isUnit(upAnchor)) spokeOf.set(upAnchor, e);
  }
  for (const [account, p] of [...down.entries()].sort(([a], [b]) => compareIds(a, b))) {
    const target = nodes.get(account);
    if (!target) continue;
    const path = isUnit(account) ? bowed(sided(target), true, 0) : elbow(target, true, 0);
    const e = edge({ id: `down:${account}`, kind: "creation", tone: stepTone(p.tone), from: center, to: account, d: path.d, how: p.how, arrow: path.arrow });
    if (isUnit(account)) spokeOf.set(account, e);
  }
  // A hard link with no creation step that could be drawn still shows as a line.
  for (const u of [...units.values()].sort((a, b) => compareIds(a.id, b.id))) {
    if (!u.payer?.link || spokeOf.has(u.id) || inForest(u.id)) continue;
    const path = bowed(sided(nodes.get(u.id)!), true, 0);
    spokeOf.set(u.id, edge({ id: `link:${u.id}`, kind: "link", tone: "hard", from: center, to: u.id, d: path.d }));
  }
  // One label per run of neighbouring payers that carry the same link.
  {
    const withSpoke = all.filter((id) => spokeOf.has(id) && units.get(id)?.payer?.link);
    let i = 0;
    while (i < withSpoke.length) {
      const first = withSpoke[i]!;
      const text = units.get(first)!.payer!.link!.label;
      let j = i;
      while (
        j + 1 < withSpoke.length &&
        units.get(withSpoke[j + 1]!)!.payer!.link!.label === text &&
        rows.get(withSpoke[j + 1]!)!.index === rows.get(withSpoke[j]!)!.index + 1 &&
        rows.get(withSpoke[j + 1]!)!.side === rows.get(first)!.side
      ) {
        j += 1;
      }
      const middle = withSpoke[i + Math.floor((j - i) / 2)]!;
      const target = sided(nodes.get(middle)!);
      // On the outer side of the curve, away from the neighbouring payment.
      const at = bowed(target, true, 0).mid;
      spokeOf.get(middle)!.label = { text, x: f(at.x), y: f(at.y + (target.y < -0.01 ? -6 : 14)) };
      i = j + 1;
    }
  }

  // The trees outside the arc: a bracket from each creating account to the accounts it created.
  for (const [account, p] of [...parent.entries()].sort(([a], [b]) => compareIds(a, b))) {
    const from = nodes.get(p.creator);
    const to = nodes.get(account);
    if (!from || !to) continue;
    const side = sideOf(to);
    const off = height(p.creator) * V.level;
    const join = { x: side * (ringX(from.y) + off), y: from.y };
    const turn = { x: side * (ringX(to.y) + off), y: to.y };
    const tip = { x: to.x + side * (to.r + 2.5), y: to.y };
    const stem = isUnit(p.creator) ? `M${pt(from.x + side * (from.r + 1.5), from.y)}L${pt(join.x, join.y)}` : `M${pt(join.x, join.y)}`;
    const sweep = (side === 1) === to.y > from.y ? 1 : 0;
    const arc = Math.abs(to.y - from.y) < 0.01 ? "" : `A${f(rx)} ${f(ry)} 0 0 ${sweep} ${pt(turn.x, turn.y)}`;
    const reach = Math.abs(turn.x - tip.x) < 0.5 ? "" : `L${pt(tip.x, tip.y)}`;
    edge({
      id: `tree:${account}`,
      kind: "creation",
      tone: stepTone(p.tone),
      from: p.creator,
      to: account,
      d: `${stem}${arc}${reach}`,
      how: p.how,
      // Only a hard link carries an arrowhead out here; an indicator stays quiet.
      arrow: reach && p.tone === "hard" && isUnit(account) ? { x: f(tip.x), y: f(tip.y), angle: side === 1 ? 180 : 0, size: 0.8 } : null,
    });
  }

  // Rule R4: money that went back. Direct, or through one other account.
  const viaSeen = new Set<string>();
  for (const u of [...units.values()].sort((a, b) => compareIds(a.id, b.id))) {
    const n = nodes.get(u.id)!;
    const flows = u.members.filter((m) => m.flow);
    if (flows.length === 0) continue;
    if (flows.some((m) => m.flow!.returned)) {
      const observed = flows.some((m) => m.flow!.returned && m.flow!.observed === "direct");
      const path = bowed(sided(n), true, 0);
      edge({ id: `back:${u.id}`, kind: "return", tone: observed ? "flow" : "muted", from: center, to: u.id, d: path.d, arrow: path.arrow });
    }
    for (const m of flows) {
      for (const v of [...m.flow!.via].sort((a, b) => compareIds(a.account, b.account))) {
        const via = nodes.get(v.account);
        if (!via || via.id === u.id) continue;
        const tone: NodeTone = v.enough ? "flow" : "muted";
        if (!viaSeen.has(v.account)) {
          viaSeen.add(v.account);
          if (via.kind === "via") {
            const len = Math.hypot(via.x, via.y);
            const a = { x: (via.x / len) * (V.centerR + 4), y: (via.y / len) * (V.centerR + 4) };
            const b = { x: via.x - (via.x / len) * (via.r + 3), y: via.y - (via.y / len) * (via.r + 3) };
            edge({
              id: `out:${v.account}`,
              kind: "via",
              tone,
              from: center,
              to: v.account,
              d: `M${pt(a.x, a.y)}L${pt(b.x, b.y)}`,
              arrow: { x: f(b.x), y: f(b.y), angle: f((Math.atan2(via.y, via.x) * 180) / Math.PI), size: 1 },
            });
          } else {
            const path = bowed(sided(via), true, 0);
            edge({ id: `out:${v.account}`, kind: "via", tone, from: center, to: v.account, d: path.d, arrow: path.arrow });
          }
        }
        const dx = n.x - via.x;
        const dy = n.y - via.y;
        const len = Math.hypot(dx, dy) || 1;
        const a = { x: via.x + (dx / len) * (via.r + 2.5), y: via.y + (dy / len) * (via.r + 2.5) };
        const b = { x: n.x - (dx / len) * (n.r + 4), y: n.y - (dy / len) * (n.r + 4) };
        // Pull the line toward the middle when both ends are on the arc, so it stays inside it.
        const pull = via.kind === "via" ? 1 : 0.62;
        const c = { x: ((a.x + b.x) / 2) * pull, y: ((a.y + b.y) / 2) * pull };
        edge({
          id: `in:${v.account}:${u.id}`,
          kind: "via",
          tone,
          from: v.account,
          to: u.id,
          d: `M${pt(a.x, a.y)}Q${pt(c.x, c.y)} ${pt(b.x, b.y)}`,
          arrow: { x: f(b.x), y: f(b.y), angle: f((Math.atan2(b.y - c.y, b.x - c.x) * 180) / Math.PI), size: 1 },
        });
      }
    }
  }

  // --- cluster hulls ---------------------------------------------------------------------
  const hulls: LayoutHull[] = [];
  for (const c of clusters) {
    const ids = collapsed.has(c) ? [`group:${c.creator}`] : c.payers.filter((id) => rows.has(id));
    const hub = nodes.get(c.creator);
    const members = ids.map((id) => rows.get(id)).filter((r): r is Row => r !== undefined);
    if (members.length === 0) continue;
    const side = members[0]!.side;
    const ys = members.filter((r) => r.side === side).map((r) => r.y);
    if (hub && rows.has(hub.id) && rows.get(hub.id)!.side === side) ys.push(hub.y);
    const padY = Math.min(pitch * 0.46, 15);
    const limit = ry * 0.985;
    const top = Math.max(-limit, Math.min(...ys) - padY);
    const bottom = Math.min(limit, Math.max(...ys) + padY);
    const deep = Math.max(1, ...ids.map((id) => height(rootOf(id))));
    const big = collapsed.has(c) ? V.bigR - V.nodeR : 0;
    const inner = -(V.nodeR + 6 + big);
    const outer = deep * V.level + 7 + (hub && !isUnit(hub.id) ? 3 : 0);
    const p = (y: number, off: number): string => pt(side * (ringX(y) + off), y);
    const down1 = side === 1 ? 1 : 0;
    hulls.push({
      id: `hull:${c.creator}`,
      creator: c.creator,
      count: c.payers.length,
      d: `M${p(top, inner)}L${p(top, outer)}A${f(rx)} ${f(ry)} 0 0 ${down1} ${p(bottom, outer)}L${p(bottom, inner)}A${f(rx)} ${f(ry)} 0 0 ${1 - down1} ${p(top, inner)}Z`,
    });
  }

  // --- labels ----------------------------------------------------------------------------
  const widthOf = (l: LabelLine): number => l.text.length * V.font * (l.role === "id" || l.role === "amount" ? MONO : SANS);
  const wrapped = (text: string, role: LineRole): LabelLine[] => wrapText(text, V.wrap).map((t) => ({ text: t, role }));
  /** The links that rest on a creating account: those of the payers under it, up to the next such account. */
  const linkLabelsUnder = (id: string): string[] => {
    const out = new Set<string>();
    const walk = (x: string): void => {
      const l = units.get(x)?.payer?.link;
      if (l) out.add(l.label);
      for (const c of children.get(x) ?? []) if (isUnit(c) || !rows.has(c)) walk(c);
    };
    walk(id);
    return [...out].sort();
  };
  const clusterAt = (id: string): (typeof clusters)[number] | undefined => clusters.find((c) => c.creator === id);

  interface Wanted {
    node: LayoutNode;
    priority: number;
    amount: Map<string, bigint>;
  }
  const wanted: Wanted[] = [];
  for (const id of all) {
    const n = nodes.get(id);
    const row = rows.get(id);
    if (!n || !row || n.kind === "via") continue;
    const u = units.get(id);
    const lines: LabelLine[] = [];
    let priority = 5;
    if (u) {
      if (u.kind === "payer") lines.push({ text: id, role: "id" });
      else if (u.kind === "group") lines.push({ text: `${u.members.length} payers`, role: "note" });
      else lines.push({ text: `+ ${u.members.length} more payers`, role: "note" });
      lines.push({ text: amountText(toRaw(u.amount)), role: "amount" });
      const own = clusterAt(id) ?? (u.kind === "group" && u.cluster?.payers.includes(u.cluster.creator) ? u.cluster : undefined);
      // A payer that created other payers here says so, like any other creating account.
      const made = (children.get(id) ?? []).flatMap((c) => linkLabelsUnder(c));
      if (made.length > 0) lines.push(...wrapped([...new Set(made)].sort().join(", "), "hard"));
      if (own) lines.push(...wrapped(own.label, "cluster"));
      priority = u.payer?.link ? 1 : u.kind !== "payer" ? 2 : own ? 2 : u.payer?.flow || u.payer?.single ? 3 : u.cluster ? 4 : 5;
    } else {
      lines.push({ text: id, role: "id" });
      const hard = linkLabelsUnder(id);
      const own = clusterAt(id);
      if (n.intermediary) lines.push(...wrapped("intermediary: no link", "muted"));
      else {
        if (hard.length > 0) lines.push(...wrapped(hard.join(", "), "hard"));
        if (own) lines.push(...wrapped(own.label, "cluster"));
      }
      priority = 0;
    }
    const deep = inForest(id) ? height(rootOf(id)) : 0;
    // The arc bulges toward the middle rows, so a label clears it at its widest line.
    const half = (lines.length * V.line) / 2;
    const near = row.y - half <= 0 && row.y + half >= 0 ? 0 : Math.abs(row.y - half) < Math.abs(row.y + half) ? row.y - half : row.y + half;
    const bulge = ringX(Math.max(-ry, Math.min(ry, near)));
    const out = isUnit(id) ? bulge + Math.max(deep * V.level, n.r) + 7 : bulge + height(id) * V.level + n.r + 6;
    n.label = {
      lines,
      x: f(row.side * out),
      y: f(row.y - ((lines.length - 1) * V.line) / 2 + V.font * 0.36),
      anchor: row.side === 1 ? "start" : "end",
      shown: false,
    };
    wanted.push({ node: n, priority, amount: u?.amount ?? new Map() });
  }
  // Labels are given out in order of importance; one that would touch a label already placed
  // on its side is cut to its first line, and failing that left for hover and focus.
  const taken: { side: number; top: number; bottom: number }[] = [];
  const free = (side: number, top: number, bottom: number): boolean =>
    !taken.some((t) => t.side === side && top < t.bottom + 1.5 && bottom > t.top - 1.5);
  for (const w of [...wanted].sort(
    (a, b) => a.priority - b.priority || amountOrder(a.amount, b.amount) || compareIds(a.node.id, b.node.id),
  )) {
    const label = w.node.label!;
    const side = rows.get(w.node.id)!.side;
    const y = w.node.y;
    const box = (count: number): [number, number] => [y - (count * V.line) / 2, y + (count * V.line) / 2];
    const [top, bottom] = box(label.lines.length);
    if (free(side, top, bottom)) {
      label.shown = true;
      taken.push({ side, top, bottom });
      continue;
    }
    const [t1, b1] = box(1);
    if (label.lines.length > 1 && free(side, t1, b1)) {
      label.lines = label.lines.slice(0, 1);
      label.y = f(y + V.font * 0.36);
      label.shown = true;
      taken.push({ side, top: t1, bottom: b1 });
    }
  }
  // The account under review. Beside it when one side is free, under it otherwise.
  {
    const c = nodes.get(center)!;
    const lines: LabelLine[] = [
      { text: center, role: "id" },
      { text: "account under review", role: "note" },
    ];
    // Under the middle the label sits just low enough to clear the steepest payment line.
    const slope = Math.max(0, ...[...rows.values()].filter((r) => r.y > 0).map((r) => r.y / Math.max(1, ringX(r.y))));
    const half = (line: LabelLine): number => (line.text.length * V.font * (line.role === "id" ? MONO : SANS)) / 2 + 5;
    const under = Math.min(
      V.centerR + 90,
      Math.max(V.centerR + 16, slope * half(lines[0]!) + V.font, slope * half(lines[1]!) + V.font - V.line),
    );
    c.label =
      options.variant === "wide" && fan
        ? { lines, x: -(V.centerR + 10), y: f(-V.line / 2 + V.font * 0.36), anchor: "end", shown: true }
        : options.variant === "wide"
          ? { lines, x: 0, y: f(under), anchor: "middle", shown: true }
          : { lines, x: -V.centerR - 3, y: f(-(V.centerR + 9 + V.line)), anchor: "start", shown: true };
  }

  // --- the box that holds it all ---------------------------------------------------------
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const grow = (x0: number, y0: number, x1: number, y1: number): void => {
    minX = Math.min(minX, x0);
    maxX = Math.max(maxX, x1);
    minY = Math.min(minY, y0);
    maxY = Math.max(maxY, y1);
  };
  for (const n of nodes.values()) {
    const halo = n.single ? 4 : 1;
    grow(n.x - n.r - halo, n.y - n.r - halo, n.x + n.r + halo, n.y + n.r + halo);
    const l = n.label;
    if (!l) continue;
    const w = Math.max(...l.lines.map(widthOf));
    const x0 = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
    grow(x0, l.y - V.font, x0 + w, l.y + (l.lines.length - 1) * V.line + V.font * 0.4);
  }
  for (const c of clusters) {
    const ids = collapsed.has(c) ? [`group:${c.creator}`] : c.payers.filter((id) => rows.has(id));
    for (const id of ids) {
      const row = rows.get(id)!;
      const deep = Math.max(1, height(rootOf(id)));
      const padY = Math.min(pitch * 0.46, 15);
      const x = row.side * (ringX(row.y) + deep * V.level + 10);
      grow(Math.min(x, row.side * ringX(row.y)), row.y - padY, Math.max(x, row.side * ringX(row.y)), row.y + padY);
    }
  }
  const width = Math.max(V.width, maxX - minX + 2 * V.pad);
  const viewBox = {
    x: f((minX + maxX) / 2 - width / 2),
    y: f(minY - V.pad),
    width: f(width),
    height: f(maxY - minY + 2 * V.pad),
  };

  const drawnPayers = [...units.values()].filter((u) => u.kind === "payer").length;
  const order = (n: LayoutNode): number => (n.kind === "center" ? -1 : (rows.get(n.id)?.index ?? total));
  return {
    empty: false,
    variant: options.variant,
    viewBox,
    nodes: [...nodes.values()]
      .map((n) => ({ ...n, x: f(n.x), y: f(n.y) }))
      .sort((a, b) => order(a) - order(b) || compareIds(a.id, b.id)),
    edges,
    hulls,
    summary: {
      payers: payers.length,
      drawn: drawnPayers,
      hardLinked: payers.filter((p) => p.link).length,
      inconclusive: payers.filter((p) => p.inconclusive).length,
      clusters: clusters.length,
      clustered: clusters.reduce((n, c) => n + c.payers.length, 0),
      twoWay: payers.filter((p) => p.flow).length,
      single: payers.filter((p) => p.single).length,
      more: rest.length,
      collapsed: clusters.filter((c) => collapsed.has(c)).map((c) => ({ creator: c.creator, size: c.payers.length })),
      maxPayers,
      scaleAsset: scale,
      assets,
      offScale: scale ? payers.filter((p) => big(p.amountRaw[scale]) === 0n).length : 0,
    },
  };
}
