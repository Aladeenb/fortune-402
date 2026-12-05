import { describe, expect, it } from "vitest";
import { layoutGraph, scaleAsset } from "../lib/graph-layout";
import type { GraphCluster, GraphInput, GraphLayout, GraphPayer, GraphStep } from "../lib/graph-layout";

// Every id here is made up.
const CENTER = "0.0.990000001";
const HBAR = "0.0.0";
const TOKEN = "0.0.990000900";
const id = (n: number): string => `0.0.9900${String(10000 + n)}`;

function payer(n: number, over: Partial<GraphPayer> = {}): GraphPayer {
  return {
    id: id(n),
    amountRaw: { [HBAR]: String((n + 1) * 100_000_000) },
    paymentCount: n + 1,
    link: null,
    inconclusive: false,
    cluster: null,
    flow: null,
    single: false,
    creator: null,
    ...over,
  };
}

function graph(payers: GraphPayer[], over: Partial<GraphInput> = {}): GraphInput {
  return { center: CENTER, payers, steps: [], clusters: [], intermediaries: [], ...over };
}

const plain = (count: number): GraphPayer[] => Array.from({ length: count }, (_, i) => payer(i));
const both = (input: GraphInput, maxPayers?: number): GraphLayout[] =>
  (["wide", "narrow"] as const).map((variant) => layoutGraph(input, { variant, maxPayers }));

/** Smallest distance between two node centres. */
function closest(layout: GraphLayout): number {
  let best = Number.POSITIVE_INFINITY;
  layout.nodes.forEach((a, i) => {
    for (const b of layout.nodes.slice(i + 1)) best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y));
  });
  return best;
}

const created = (account: string, creator: string, tone: GraphStep["tone"] = "hard"): GraphStep => ({
  account,
  creator,
  tone,
  how: "created",
});

function cluster(creator: string, members: number[]): GraphCluster {
  const payers = members.map(id);
  return {
    creator,
    payers,
    steps: payers.filter((p) => p !== creator).map((p) => created(p, creator, "cluster")),
    label: `${payers.length} payers created by one account`,
  };
}

describe("layoutGraph", () => {
  it("gives no drawing when there are no payers", () => {
    for (const layout of both(graph([]))) {
      expect(layout.empty).toBe(true);
      expect(layout.nodes).toEqual([]);
      expect(layout.edges).toEqual([]);
      expect(layout.summary.payers).toBe(0);
    }
  });

  it("draws the same picture for the same data, in whatever order it arrives", () => {
    const hub = "0.0.990000500";
    const payers = plain(30).map((p, i) =>
      i < 4 ? { ...p, cluster: hub } : i === 7 ? { ...p, link: { rules: ["R1b"], label: "shared creator" } } : p,
    );
    const input = graph(payers, {
      steps: [created(id(7), hub), created(CENTER, hub)],
      clusters: [cluster(hub, [0, 1, 2, 3])],
    });
    const one = input.clusters[0]!;
    const shuffled = graph([...payers].reverse(), {
      steps: [...input.steps].reverse(),
      clusters: [{ ...one, payers: [...one.payers].reverse(), steps: [...one.steps].reverse() }],
    });
    for (const variant of ["wide", "narrow"] as const) {
      const a = layoutGraph(input, { variant });
      expect(layoutGraph(input, { variant })).toEqual(a);
      expect(layoutGraph(shuffled, { variant })).toEqual(a);
    }
  });

  it.each([1, 2, 12, 24, 60])("keeps every node centre apart with %i payers", (count) => {
    for (const layout of both(graph(plain(count)))) {
      expect(layout.empty).toBe(false);
      expect(closest(layout)).toBeGreaterThanOrEqual(10);
      // Everything drawn lies inside the box the SVG shows.
      const { x, y, width, height } = layout.viewBox;
      for (const n of layout.nodes) {
        expect(n.x).toBeGreaterThanOrEqual(x);
        expect(n.x).toBeLessThanOrEqual(x + width);
        expect(n.y).toBeGreaterThanOrEqual(y);
        expect(n.y).toBeLessThanOrEqual(y + height);
      }
    }
  });

  it("keeps node centres apart when every one of 60 payers must be drawn", () => {
    const all = plain(60).map((p) => ({ ...p, single: true }));
    for (const layout of both(graph(all))) {
      expect(layout.nodes.filter((n) => n.kind === "payer")).toHaveLength(60);
      expect(layout.summary.more).toBe(0);
      expect(closest(layout)).toBeGreaterThanOrEqual(10);
    }
  });

  it("stays as wide as its column on a phone", () => {
    for (const count of [1, 12, 60]) {
      expect(layoutGraph(graph(plain(count)), { variant: "narrow" }).viewBox.width).toBe(344);
    }
  });

  it("caps plain payers at the largest and adds the rest up in one node", () => {
    const layout = layoutGraph(graph(plain(60)), { variant: "wide" });
    const drawn = layout.nodes.filter((n) => n.kind === "payer");
    expect(drawn).toHaveLength(24);
    // The 24 largest: payer(i) pays more the higher i is.
    expect(drawn.map((n) => n.id).sort()).toEqual(
      plain(60)
        .slice(36)
        .map((p) => p.id)
        .sort(),
    );
    const more = layout.nodes.find((n) => n.kind === "more")!;
    expect(more.count).toBe(36);
    expect(more.account).toBeNull();
    // 1 + 2 + ... + 36 HBAR, added as integers.
    expect(more.amountRaw).toEqual({ [HBAR]: String(((36 * 37) / 2) * 100_000_000) });
    expect(layout.summary).toMatchObject({ payers: 60, drawn: 24, more: 36, maxPayers: 24 });
    expect(layout.edges.find((e) => e.id === "pay:more")).toBeDefined();
  });

  it("never drops a payer with a link, a cluster or an indicator, however little it paid", () => {
    const hub = "0.0.990000500";
    // The six smallest payers are the flagged ones.
    const flags: Record<number, Partial<GraphPayer>> = {
      0: { link: { rules: ["R1a"], label: "payer created by seller" } },
      1: { cluster: hub },
      2: { cluster: hub },
      3: { single: true },
      4: { flow: { observed: "direct", returned: true, via: [] } },
      5: { link: { rules: ["R1b"], label: "shared creator" } },
    };
    const payers = plain(60).map((p, i) => ({ ...p, ...flags[i] }));
    const input = graph(payers, {
      steps: [created(id(0), CENTER), created(id(5), hub), created(CENTER, hub)],
      clusters: [cluster(hub, [1, 2])],
    });
    for (const layout of both(input)) {
      const drawn = new Set(layout.nodes.filter((n) => n.kind === "payer").map((n) => n.id));
      for (const i of [0, 1, 2, 3, 4, 5]) expect(drawn.has(id(i))).toBe(true);
      expect(drawn.size).toBe(24);
      expect(layout.summary.more).toBe(36);
      expect(layout.nodes.find((n) => n.kind === "more")!.members).not.toContain(id(0));
    }
  });

  it("folds the largest cluster into one node when flagged payers alone pass the cap", () => {
    const big = "0.0.990000500";
    const small = "0.0.990000501";
    const payers = plain(45).map((p, i) => (i < 30 ? { ...p, cluster: big } : i < 33 ? { ...p, cluster: small } : p));
    const input = graph(payers, { clusters: [cluster(big, [...Array(30).keys()]), cluster(small, [30, 31, 32])] });
    for (const layout of both(input)) {
      expect(layout.summary.collapsed).toEqual([{ creator: big, size: 30 }]);
      const group = layout.nodes.find((n) => n.kind === "group")!;
      expect(group.count).toBe(30);
      expect(group.members).toHaveLength(30);
      expect(group.amountRaw).toEqual({ [HBAR]: String(((30 * 31) / 2) * 100_000_000) });
      // The small cluster is still drawn payer by payer, and so are the plain ones.
      expect(layout.nodes.filter((n) => n.kind === "payer")).toHaveLength(15);
      expect(layout.summary.more).toBe(0);
      // The account the folded cluster traces back to is still there, tied to the group.
      expect(layout.edges.find((e) => e.from === big && e.to === `group:${big}`)?.tone).toBe("cluster");
      expect(layout.hulls.map((h) => h.creator).sort()).toEqual([big, small]);
    }
  });

  it("puts the members of a cluster next to each other, with the account they trace back to", () => {
    const hub = "0.0.990000500";
    const members = [2, 9, 15, 21];
    const payers = plain(24).map((p, i) => (members.includes(i) ? { ...p, cluster: hub } : p));
    for (const layout of both(graph(payers, { clusters: [cluster(hub, members)] }))) {
      // Nodes come out in row order; the cluster and its creating account fill one run of rows.
      const rows = layout.nodes.filter((n) => n.kind === "payer" || n.kind === "ancestor").map((n) => n.id);
      const at = [...members.map(id), hub].map((x) => rows.indexOf(x)).sort((a, b) => a - b);
      expect(at[0]).toBeGreaterThanOrEqual(0);
      expect(at.at(-1)! - at[0]!).toBe(members.length);
      const ancestor = layout.nodes.find((n) => n.id === hub)!;
      expect(ancestor.kind).toBe("ancestor");
      expect(ancestor.tone).toBe("cluster");
      expect(ancestor.label?.lines.map((l) => l.text).join(" ")).toContain("4 payers created by one account");
      expect(layout.edges.filter((e) => e.kind === "creation" && e.from === hub && e.tone === "cluster")).toHaveLength(4);
      expect(layout.hulls).toHaveLength(1);
      // An indicator carries no arrowhead out there, and no payer in it is red.
      expect(layout.edges.filter((e) => e.from === hub).every((e) => e.arrow === null)).toBe(true);
      expect(layout.nodes.filter((n) => n.kind === "payer").every((n) => n.tone === "ink")).toBe(true);
    }
  });

  it("draws a shared creator as its own node, tied to the payer and to the account under review", () => {
    const creator = "0.0.990000500";
    const payers = [payer(0, { link: { rules: ["R1b"], label: "shared creator" }, creator }), payer(1)];
    const layout = layoutGraph(graph(payers, { steps: [created(id(0), creator), created(CENTER, creator)] }), {
      variant: "wide",
    });
    const node = layout.nodes.find((n) => n.id === creator)!;
    expect(node).toMatchObject({ kind: "ancestor", tone: "hard", intermediary: false });
    expect(node.label?.lines.map((l) => l.text)).toEqual([creator, "shared creator"]);
    expect(layout.edges.find((e) => e.id === `up:${creator}`)).toMatchObject({
      kind: "creation",
      tone: "hard",
      from: creator,
      to: CENTER,
    });
    expect(layout.edges.find((e) => e.id === `tree:${id(0)}`)).toMatchObject({ tone: "hard", from: creator, to: id(0) });
    expect(layout.nodes.find((n) => n.id === id(0))!.tone).toBe("hard");
    expect(layout.nodes.find((n) => n.id === id(1))!.tone).toBe("ink");
    expect(layout.nodes.find((n) => n.id === CENTER)!.createdBy).toBe(creator);
  });

  it("draws a direct creation both ways and labels it with the rule's short label", () => {
    const payers = [
      payer(0, { link: { rules: ["R1a", "R1c"], label: "created and funded by seller" } }),
      payer(1, { link: { rules: ["R0"], label: "payer created the seller" } }),
    ];
    const steps: GraphStep[] = [
      created(id(0), CENTER),
      { account: id(0), creator: CENTER, tone: "hard", how: "funded" },
      created(CENTER, id(1)),
    ];
    const layout = layoutGraph(graph(payers, { steps }), { variant: "wide" });
    const down = layout.edges.find((e) => e.id === `down:${id(0)}`)!;
    expect(down).toMatchObject({ from: CENTER, to: id(0), how: "created and funded", tone: "hard" });
    expect(down.label?.text).toBe("created and funded by seller");
    const up = layout.edges.find((e) => e.id === `up:${id(1)}`)!;
    expect(up).toMatchObject({ from: id(1), to: CENTER, tone: "hard" });
    expect(up.label?.text).toBe("payer created the seller");
  });

  it("draws a chain of creation steps with the accounts in between", () => {
    // `ancestor` created `mid`, which created the payer; it also created `side`, which created the centre.
    const [ancestor, mid, side] = ["0.0.990000500", "0.0.990000501", "0.0.990000502"] as const;
    const steps = [created(id(0), mid), created(mid, ancestor), created(CENTER, side), created(side, ancestor)];
    const input = graph([payer(0, { link: { rules: ["R1f"], label: "shared ancestor" } })], { steps });
    for (const layout of both(input)) {
      expect(layout.nodes.find((n) => n.id === ancestor)?.kind).toBe("ancestor");
      expect(layout.nodes.find((n) => n.id === mid)?.kind).toBe("step");
      expect(layout.nodes.find((n) => n.id === side)?.kind).toBe("step");
      expect(layout.edges.find((e) => e.id === `up:${ancestor}`)?.through).toEqual([side]);
      // An account in between sits one level out from the payer: 9 px on a phone.
      expect(closest(layout)).toBeGreaterThanOrEqual(9);
    }
  });

  it("draws an intermediary muted, and it makes no payer red", () => {
    const faucet = "0.0.990000002";
    const payers = [payer(0, { inconclusive: true, creator: faucet }), payer(1, { inconclusive: true, creator: faucet })];
    const steps = [created(id(0), faucet, "muted"), created(id(1), faucet, "muted"), created(CENTER, faucet, "muted")];
    const layout = layoutGraph(graph(payers, { steps, intermediaries: [faucet] }), { variant: "wide" });
    const node = layout.nodes.find((n) => n.id === faucet)!;
    expect(node).toMatchObject({ kind: "ancestor", tone: "muted", intermediary: true });
    expect(node.label?.lines.map((l) => l.text).join(" ")).toContain("intermediary");
    expect(layout.edges.filter((e) => e.kind === "creation").every((e) => e.tone === "muted")).toBe(true);
    expect(layout.nodes.filter((n) => n.kind === "payer").every((n) => n.tone === "ink")).toBe(true);
    expect(layout.summary.hardLinked).toBe(0);
  });

  it("draws two-way flow as a second line back, and the circular form through its middle account", () => {
    const via = "0.0.990000700";
    const payers = [
      payer(0, { flow: { observed: "direct", returned: true, via: [] } }),
      payer(1, { flow: { observed: "circular", returned: false, via: [{ account: via, enough: true }] } }),
      payer(2, { flow: { observed: null, returned: true, via: [] } }),
    ];
    for (const layout of both(graph(payers))) {
      const back = layout.edges.find((e) => e.id === `back:${id(0)}`)!;
      expect(back).toMatchObject({ kind: "return", tone: "flow", from: CENTER, to: id(0) });
      expect(back.arrow).not.toBeNull();
      // The payment itself points the other way.
      expect(layout.edges.find((e) => e.id === `pay:${id(0)}`)).toMatchObject({ from: id(0), to: CENTER });
      expect(layout.edges.find((e) => e.id === `pay:${id(0)}`)!.arrow).not.toBeNull();
      expect(layout.nodes.find((n) => n.id === via)?.kind).toBe("via");
      expect(layout.edges.find((e) => e.id === `out:${via}`)).toMatchObject({ from: CENTER, to: via, tone: "flow" });
      expect(layout.edges.find((e) => e.id === `in:${via}:${id(1)}`)).toMatchObject({ from: via, to: id(1), tone: "flow" });
      // Below the minimum sample it is drawn, but not in the indicator's colour.
      expect(layout.edges.find((e) => e.id === `back:${id(2)}`)?.tone).toBe("muted");
      expect(layout.summary.twoWay).toBe(3);
      expect(closest(layout)).toBeGreaterThanOrEqual(10);
    }
  });

  it("scales line width by exact integers in one asset, past what a float can hold", () => {
    const huge = "90071992547409930000"; // well past 2^53
    const payers = [
      payer(0, { amountRaw: { [HBAR]: huge } }),
      payer(1, { amountRaw: { [HBAR]: (BigInt(huge) / 2n).toString() } }),
      payer(2, { amountRaw: { [HBAR]: "1" } }),
      payer(3, { amountRaw: { [TOKEN]: "999999999999999999999999" } }),
    ];
    expect(scaleAsset(payers)).toBe(HBAR);
    const layout = layoutGraph(graph(payers), { variant: "wide" });
    const share = (n: number): number => layout.edges.find((e) => e.id === `pay:${id(n)}`)!.shareBps!;
    expect(share(0)).toBe(10000);
    expect(share(1)).toBe(5000);
    expect(share(2)).toBe(0);
    // Paid only in the other asset: the thinnest line, and the summary says how many.
    expect(share(3)).toBe(0);
    expect(layout.summary).toMatchObject({ scaleAsset: HBAR, assets: [HBAR, TOKEN], offScale: 1 });
    const width = (n: number): number => layout.edges.find((e) => e.id === `pay:${id(n)}`)!.width!;
    expect(width(0)).toBeGreaterThan(width(1));
    expect(width(1)).toBeGreaterThan(width(2));
    expect(width(3)).toBe(width(2));
  });

  it("uses the asset most payers paid in for the scale, HBAR on a tie", () => {
    const token = { amountRaw: { [TOKEN]: "5" } };
    expect(scaleAsset([payer(0, token), payer(1, token), payer(2)])).toBe(TOKEN);
    expect(scaleAsset([payer(0, token), payer(1)])).toBe(HBAR);
    expect(scaleAsset([payer(0, { amountRaw: { [HBAR]: "0" } })])).toBeNull();
  });

  it("shows fewer labels on a phone when rows are close, the linked ones first", () => {
    const payers = plain(24).map((p, i) =>
      i === 0 ? { ...p, link: { rules: ["R1a"], label: "payer created by seller" } } : p,
    );
    const layout = layoutGraph(graph(payers, { steps: [created(id(0), CENTER)] }), { variant: "narrow" });
    expect(layout.nodes.find((n) => n.id === id(0))!.label!.shown).toBe(true);
    // Every node keeps a label for hover and focus, shown or not.
    expect(layout.nodes.filter((n) => n.kind === "payer").every((n) => n.label !== null)).toBe(true);
    // Shown labels never overlap: on a phone they are all on one side.
    const boxes = layout.nodes
      .filter((n) => n.kind !== "center" && n.label?.shown)
      .map((n) => ({ top: n.label!.y - 10.5, bottom: n.label!.y + (n.label!.lines.length - 1) * 13 }))
      .sort((a, b) => a.top - b.top);
    expect(boxes.length).toBeGreaterThan(0);
    boxes.forEach((b, i) => {
      if (i > 0) expect(b.top).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom - 1);
    });
  });
});
