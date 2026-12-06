import { describe, expect, it } from "vitest";
import type { SnapshotCounterparty, SnapshotWindow } from "@fortune402/books";
import type { Link } from "@fortune402/shared";
import { groupsOf, layoutNetwork, networkModel } from "@/lib/network-graph";

function cp(payer: string, paymentCount: number, extra: Partial<SnapshotCounterparty> = {}): SnapshotCounterparty {
  return {
    payer,
    paymentCount,
    amountRaw: { "0.0.0": String(paymentCount * 100) },
    creator: null,
    createdTs: null,
    firstSeenTs: "1.0",
    lastSeenTs: "2.0",
    links: [],
    ...extra,
  };
}

const related = (seller: string, payer: string): Link => ({
  network: "testnet",
  seller,
  payer,
  rule: "R1a",
  kind: "related",
  evidenceTs: "1.0",
  ruleVersion: "2",
});

function win(accounts: Record<string, SnapshotCounterparty[]>): Pick<SnapshotWindow, "accounts"> {
  return {
    accounts: Object.fromEntries(Object.entries(accounts).map(([id, counterparties]) => [id, { links: [], counterparties }])),
  };
}

// A sells to B and C; B also sells to A (two-way); D created E and E pays D (related);
// F pays CPA; G is a lone pair with H.
const WINDOW = win({
  "0.0.10": [cp("0.0.20", 3), cp("0.0.30", 1)],
  "0.0.20": [cp("0.0.10", 2)],
  "0.0.40": [cp("0.0.50", 5, { creator: "0.0.40", links: [related("0.0.40", "0.0.50")] })],
  "0.0.99": [cp("0.0.60", 1)],
  "0.0.70": [cp("0.0.80", 1)],
});

describe("networkModel", () => {
  const model = networkModel(WINDOW, "0.0.99");

  it("keeps one node per account and one edge per payer and payee", () => {
    expect(model.nodes.map((n) => n.id)).toEqual(["0.0.10", "0.0.20", "0.0.30", "0.0.40", "0.0.50", "0.0.60", "0.0.70", "0.0.80", "0.0.99"]);
    expect(model.edges).toHaveLength(6);
    expect(model.stats.payments).toBe(3 + 1 + 2 + 5 + 1 + 1);
  });

  it("marks accounts that both sell and buy, and links from one seller to another", () => {
    const both = model.nodes.filter((n) => n.sells && n.buys).map((n) => n.id);
    expect(both).toEqual(["0.0.10", "0.0.20"]);
    expect(model.stats.agentToAgent).toBe(2);
  });

  it("classes money going both ways and payments the rules set aside", () => {
    const kind = (payer: string, payee: string) => model.edges.find((e) => e.payer === payer && e.payee === payee)?.kind;
    expect(kind("0.0.20", "0.0.10")).toBe("two-way");
    expect(kind("0.0.10", "0.0.20")).toBe("two-way");
    expect(kind("0.0.50", "0.0.40")).toBe("related");
    expect(kind("0.0.30", "0.0.10")).toBe("payment");
    expect(model.stats.twoWayPairs).toBe(1);
    expect(model.stats.related).toBe(1);
  });

  it("keeps a creation step only when both accounts are in the graph", () => {
    expect(model.creations).toEqual([{ creator: "0.0.40", account: "0.0.50" }]);
  });

  it("marks the operator", () => {
    expect(model.nodes.find((n) => n.operator)?.id).toBe("0.0.99");
  });

  it("is empty for an empty window", () => {
    const empty = networkModel(win({}), null);
    expect(empty.nodes).toEqual([]);
    expect(empty.stats.accounts).toBe(0);
  });
});

describe("layoutNetwork", () => {
  const model = networkModel(WINDOW, "0.0.99");

  it("groups connected accounts, largest first", () => {
    expect(groupsOf(model).map((g) => g.length)).toEqual([3, 2, 2, 2]);
  });

  it("draws the same picture every time", () => {
    const a = layoutNetwork(model, { width: 600, minGroup: 2 });
    const b = layoutNetwork(networkModel(WINDOW, "0.0.99"), { width: 600, minGroup: 2 });
    expect(a).toEqual(b);
  });

  it("leaves out small groups but always draws the operator's", () => {
    const l = layoutNetwork(model, { width: 600, minGroup: 3 });
    const drawn = new Set(l.nodes.map((n) => n.id));
    expect(drawn.has("0.0.10")).toBe(true);
    expect(drawn.has("0.0.99")).toBe(true);
    expect(drawn.has("0.0.70")).toBe(false);
    expect(l.hidden).toEqual({ groups: 2, accounts: 4 });
  });

  it("keeps every group inside the width and groups apart", () => {
    const l = layoutNetwork(model, { width: 300, minGroup: 1 });
    for (const g of l.groups) expect(g.x + g.size).toBeLessThanOrEqual(300);
    for (const n of l.nodes) {
      const g = l.groups.find((x) => n.x >= x.x && n.x <= x.x + x.size && n.y >= x.y && n.y <= x.y + x.size);
      expect(g, n.id).toBeDefined();
    }
    for (let i = 0; i < l.groups.length; i += 1) {
      for (let j = i + 1; j < l.groups.length; j += 1) {
        const a = l.groups[i]!;
        const b = l.groups[j]!;
        const apart = a.x + a.size <= b.x || b.x + b.size <= a.x || a.y + a.size <= b.y || b.y + b.size <= a.y;
        expect(apart).toBe(true);
      }
    }
  });

  it("lays out a few hundred accounts quickly", () => {
    const accounts: Record<string, SnapshotCounterparty[]> = {};
    for (let s = 0; s < 150; s += 1) {
      accounts[`0.0.${1000 + s}`] = [cp(`0.0.${5000 + s}`, 2), cp(`0.0.${1000 + ((s + 1) % 150)}`, 1), cp(`0.0.${6000 + (s % 40)}`, 1)];
    }
    const big = networkModel(win(accounts), null);
    const t = performance.now();
    const l = layoutNetwork(big, { width: 1200 });
    const ms = performance.now() - t;
    expect(l.nodes.length).toBe(big.nodes.length);
    expect(ms).toBeLessThan(3000);
  });
});

describe("egoModel", () => {
  const model = networkModel(WINDOW, "0.0.99");

  it("keeps the agent, its trading partners and theirs, and marks the agent", async () => {
    const { egoModel } = await import("@/lib/network-graph");
    const ego = egoModel(model, "0.0.20")!;
    expect(ego.nodes.map((n) => n.id)).toEqual(["0.0.10", "0.0.20", "0.0.30"]);
    expect(ego.nodes.filter((n) => n.center).map((n) => n.id)).toEqual(["0.0.20"]);
    expect(ego.stats.links).toBe(3);
    expect(ego.stats.twoWayPairs).toBe(1);
  });

  it("stops after one step when asked, and caps the second step", async () => {
    const { egoModel } = await import("@/lib/network-graph");
    expect(egoModel(model, "0.0.30", 1)!.nodes.map((n) => n.id)).toEqual(["0.0.10", "0.0.30"]);
    expect(egoModel(model, "0.0.30", 2, 2)!.nodes.map((n) => n.id)).toEqual(["0.0.10", "0.0.30"]);
  });

  it("is null for an account with no payment in the window", async () => {
    const { egoModel } = await import("@/lib/network-graph");
    expect(egoModel(model, "0.0.12345")).toBeNull();
  });

  it("draws the agent in the middle", async () => {
    const { egoModel } = await import("@/lib/network-graph");
    const l = layoutNetwork(egoModel(model, "0.0.10")!, { width: 600, minGroup: 1, maxGroups: 1 });
    const g = l.groups[0]!;
    const c = l.nodes.find((n) => n.center)!;
    expect(Math.abs(c.x - (g.x + g.size / 2))).toBeLessThan(1);
    expect(Math.abs(c.y - (g.y + g.size / 2))).toBeLessThan(1);
  });
});
