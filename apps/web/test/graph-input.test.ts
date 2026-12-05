import { describe, expect, it } from "vitest";
import type { Link } from "@fortune402/shared";
import type { AccountView, Counterparty } from "../lib/data";
import { graphFromAccount, graphFromReport } from "../lib/graph-input";
import { layoutGraph } from "../lib/graph-layout";

// Every id here is made up, except 0.0.2: the testnet portal account, which is on the
// intermediary list and is what makes a link inconclusive.
const SELLER = "0.0.990000001";
const CREATOR = "0.0.990000500";
const PORTAL = "0.0.2";
const HBAR = "0.0.0";
const P = (n: number): string => `0.0.99001000${n}`;
const TS = "1796340000.000000001";

const link = (payer: string, rule: Link["rule"], over: Partial<Link> = {}): Link => ({
  network: "testnet",
  seller: SELLER,
  payer,
  rule,
  kind: "related",
  evidenceTs: TS,
  ruleVersion: "2",
  ...over,
});

const counterparty = (n: number, over: Partial<Counterparty> = {}): Counterparty => ({
  payer: P(n),
  name: null,
  memo: null,
  paymentCount: n,
  amount: { raw: { [HBAR]: String(n * 100_000_000) }, usd: null },
  creator: null,
  creatorIsSeller: false,
  createdTs: null,
  firstSeenTs: TS,
  link: null,
  cluster: null,
  ...over,
});

function view(over: Partial<AccountView>): AccountView {
  return {
    window: "hackathon",
    books: { network: "testnet", accountId: SELLER } as AccountView["books"],
    name: null,
    reviewed: false,
    fees: null,
    links: [],
    clusters: [],
    flow: null,
    counterparties: [],
    reports: [],
    ...over,
  };
}

describe("graphFromAccount", () => {
  it("copies links, clusters and indicators, and the creation steps behind them", () => {
    const links = [
      link(P(1), "R1a"),
      link(P(1), "R1c"),
      link(P(2), "R1b"),
      link(P(3), "R1b", { kind: "inconclusive" }),
      link(P(4), "R0"),
    ];
    const input = graphFromAccount(
      view({
        links,
        clusters: [
          {
            creator: P(5),
            payers: [P(5), P(6)],
            paths: { [P(5)]: [], [P(6)]: [{ account: P(6), creator: P(5), createdTs: TS }] },
            evidenceTs: TS,
            firstCreatedTs: TS,
            lastCreatedTs: TS,
          },
        ],
        flow: {
          twoWay: {
            payers: [
              {
                payer: P(7),
                received: { paymentCount: 7, amountRaw: { [HBAR]: "700000000" } },
                returned: { paymentCount: 2, amountRaw: { [HBAR]: "500000000" } },
                paths: [],
                observed: "direct",
              },
            ],
            observedPayerCount: 1,
            directPayerCount: 1,
            observedPaymentCount: 7,
            observedRaw: { [HBAR]: "700000000" },
            shareBps: { [HBAR]: 2500 },
          },
          singleSeller: {
            payers: [{ payer: P(8), paid: { paymentCount: 8, amountRaw: { [HBAR]: "800000000" } } }],
            paymentCount: 8,
            externalPayerCount: 5,
            notEnoughHistoryCount: 0,
            raw: { [HBAR]: "800000000" },
            shareBps: { [HBAR]: 2800 },
          },
        },
        counterparties: [
          counterparty(1, { creator: SELLER, creatorIsSeller: true, link: links[0]! }),
          counterparty(2, { creator: CREATOR, link: links[2]! }),
          counterparty(3, { creator: PORTAL, link: links[3]! }),
          counterparty(4, { link: links[4]! }),
          counterparty(5),
          counterparty(6, { creator: P(5) }),
          counterparty(7),
          counterparty(8),
          counterparty(9),
        ],
      }),
    );

    expect(input.center).toBe(SELLER);
    const by = new Map(input.payers.map((p) => [p.id, p]));
    expect(by.get(P(1))!.link).toEqual({ rules: ["R1a", "R1c"], label: "created and funded by seller" });
    expect(by.get(P(2))!.link).toEqual({ rules: ["R1b"], label: "shared creator" });
    expect(by.get(P(3))).toMatchObject({ link: null, inconclusive: true });
    expect(by.get(P(4))!.link?.label).toBe("payer created the seller");
    expect(by.get(P(5))!.cluster).toBe(P(5));
    expect(by.get(P(6))!.cluster).toBe(P(5));
    expect(by.get(P(7))!.flow).toEqual({ observed: "direct", returned: true, via: [] });
    expect(by.get(P(8))!.single).toBe(true);
    expect(by.get(P(9))).toMatchObject({ link: null, inconclusive: false, cluster: null, flow: null, single: false });
    // Amounts stay the integer strings they came as.
    expect(by.get(P(9))!.amountRaw).toEqual({ [HBAR]: "900000000" });

    expect(input.steps).toEqual(
      expect.arrayContaining([
        { account: P(1), creator: SELLER, tone: "hard", how: "created" },
        { account: P(1), creator: SELLER, tone: "hard", how: "funded" },
        { account: P(2), creator: CREATOR, tone: "hard", how: "created" },
        { account: SELLER, creator: CREATOR, tone: "hard", how: "created" },
        { account: P(3), creator: PORTAL, tone: "muted", how: "created" },
        { account: SELLER, creator: P(4), tone: "hard", how: "created" },
      ]),
    );
    expect(input.clusters).toEqual([
      {
        creator: P(5),
        payers: [P(5), P(6)],
        steps: [{ account: P(6), creator: P(5), tone: "cluster", how: "created" }],
        label: "2 payers: one created the other",
      },
    ]);
    expect(input.intermediaries).toEqual([PORTAL]);

    // And it lays out: the creator and the intermediary get nodes, the intermediary muted.
    const layout = layoutGraph(input, { variant: "wide" });
    expect(layout.nodes.find((n) => n.id === CREATOR)).toMatchObject({ kind: "ancestor", tone: "hard" });
    expect(layout.nodes.find((n) => n.id === PORTAL)).toMatchObject({ kind: "ancestor", tone: "muted", intermediary: true });
    expect(layout.summary).toMatchObject({ payers: 9, hardLinked: 3, inconclusive: 1, clusters: 1, twoWay: 1, single: 1 });
  });

  it("takes a chain link's steps from its path", () => {
    const mid = "0.0.990000501";
    const side = "0.0.990000502";
    const path = [
      { account: P(1), creator: mid, createdTs: TS },
      { account: mid, creator: CREATOR, createdTs: TS },
      { account: SELLER, creator: side, createdTs: TS },
      { account: side, creator: CREATOR, createdTs: TS },
    ];
    const l = link(P(1), "R1f", { path, sharedAncestor: CREATOR });
    const input = graphFromAccount(view({ links: [l], counterparties: [counterparty(1, { creator: mid, link: l })] }));
    expect(input.steps).toEqual(path.map((s) => ({ account: s.account, creator: s.creator, tone: "hard", how: "created" })));
    expect(input.payers[0]!.link).toEqual({ rules: ["R1f"], label: "shared ancestor" });
  });

  it("gives an empty graph for an account nobody paid", () => {
    const input = graphFromAccount(view({}));
    expect(input.payers).toEqual([]);
    expect(layoutGraph(input, { variant: "narrow" }).empty).toBe(true);
  });
});

describe("graphFromReport", () => {
  const row = (n: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
    account: P(n),
    payment_count: n,
    amount_raw: { [HBAR]: String(n * 100_000_000) },
    related: false,
    cluster: null,
    creator: null,
    created_ts: null,
    first_seen_ts: TS,
    last_seen_ts: TS,
    ...over,
  });

  it("reads a stored report: links with their paths, clusters by member", () => {
    const input = graphFromReport({
      subject: SELLER,
      network: "testnet",
      counterparties: [
        row(1, { related: true, creator: CREATOR }),
        row(2, { cluster: P(9), creator: P(9) }),
        row(3, { cluster: P(9), creator: "0.0.990000600" }),
        row(4, { related: true }),
        row(5),
      ],
      links: [{ payer: P(1), rule: "R1b", kind: "related", evidence_ts: TS, shared_ancestor: null, path: [] }],
      clusters: [{ creator: P(9), payers: [P(2), P(3)], evidence_ts: TS }],
      indicators: [{ rule: "R6", payer: null, sample_size: 5, creator: P(9), payer_count: 2 }],
    })!;
    expect(input.center).toBe(SELLER);
    const by = new Map(input.payers.map((p) => [p.id, p]));
    expect(by.get(P(1))!.link).toEqual({ rules: ["R1b"], label: "shared creator" });
    // Marked related with no link listed: still red, under the general label.
    expect(by.get(P(4))!.link).toEqual({ rules: [], label: "related-party or self-test" });
    expect(by.get(P(5))!.link).toBeNull();
    expect(by.get(P(2))!.cluster).toBe(P(9));
    expect(input.steps).toEqual([
      { account: P(1), creator: CREATOR, tone: "hard", how: "created" },
      { account: SELLER, creator: CREATOR, tone: "hard", how: "created" },
    ]);
    // A report lists a cluster's members, not their paths: the direct one reads "created".
    expect(input.clusters).toEqual([
      {
        creator: P(9),
        payers: [P(2), P(3)],
        label: "2 payers created by one account",
        steps: [
          { account: P(2), creator: P(9), tone: "cluster", how: "created" },
          { account: P(3), creator: P(9), tone: "cluster", how: "traces back" },
        ],
      },
    ]);
    // A report carries no two-way flow, so none is drawn.
    expect(input.payers.every((p) => p.flow === null && !p.single)).toBe(true);
    const layout = layoutGraph(input, { variant: "wide" });
    expect(layout.summary).toMatchObject({ payers: 5, hardLinked: 2, clusters: 1, clustered: 2 });
    // The link with no creation step to draw is still a red line to its payer.
    expect(layout.edges.find((e) => e.id === `link:${P(4)}`)).toMatchObject({ kind: "link", tone: "hard" });
  });

  it("gives an empty graph for a subject with no receipts, and null when no subject is named", () => {
    const input = graphFromReport({ subject: SELLER, network: "testnet", counterparties: [], links: [], clusters: [] })!;
    expect(input.payers).toEqual([]);
    expect(layoutGraph(input, { variant: "wide" }).empty).toBe(true);
    expect(graphFromReport({ network: "testnet" })).toBeNull();
  });

  it("drops what it cannot read instead of guessing", () => {
    const input = graphFromReport({
      subject: SELLER,
      counterparties: [row(1), { payment_count: 3 }, "junk", row(2, { amount_raw: { [HBAR]: 12.5 } })],
      links: [{ payer: P(1), rule: "R9", kind: "related" }, null],
      clusters: "none",
    })!;
    expect(input.payers.map((p) => p.id)).toEqual([P(1), P(2)]);
    expect(input.payers[1]!.amountRaw).toEqual({});
    expect(input.payers[0]!.link).toBeNull();
    expect(input.clusters).toEqual([]);
  });
});
