import { describe, expect, it } from "vitest";
import { HBAR, USDC } from "@fortune402/shared";
import type { AccountProvenance, Facilitator, Payment } from "@fortune402/shared";
import { ancestorsToResolve, ancestryOf, linkingAncestors } from "../src/ancestry";
import { buildBooks } from "../src/books";
import { payerClusters } from "../src/clusters";
import { hardLinks, isRelated, provenanceIndex } from "../src/links";
import { HACK_START, buildSnapshot, rankRows } from "../src/snapshot";

const NET = "testnet" as const;
const U = USDC.testnet;
const PORTAL = "0.0.2";
const SELLER = "0.0.11000001";
const MAKER = "0.0.11000500"; // creates many payers; not the seller, not its creator
const WINDOW = { start: "1796317200.000000000", end: "1796400000.000000000" };

const id = (n: number) => `0.0.${12000000 + n}`;

let n = 0;
function pay(payer: string, payee: string, amountRaw: string, asset = HBAR): Payment {
  n += 1;
  return {
    network: NET,
    consensusTs: `${1796320000 + n}.000000001`,
    leg: 0,
    txId: `0.0.7162784-${1796320000 + n}-000000001`,
    feePayer: "0.0.7162784",
    payer,
    payee,
    asset,
    amountRaw,
    isApproval: false,
  };
}

let created = 0;
function prov(accountId: string, creator: string | null, initialFunder: string | null = null): AccountProvenance {
  created += 1;
  return {
    network: NET,
    accountId,
    createdTs: `${1796000000 + created}.000000001`,
    creator,
    initialFunder,
    confidence: creator ? "confirmed" : "unknown",
  };
}

const rules = (links: { rule: string; kind: string }[]) => links.map((l) => `${l.rule}:${l.kind}`).sort();
const row = (rows: ReturnType<typeof buildBooks>, account: string) => {
  const r = rows.find((x) => x.accountId === account);
  if (!r) throw new Error(`no row for ${account}`);
  return r;
};

describe("creation ancestry", () => {
  const A = id(1);
  const B = id(2);
  const C = id(3);
  const D = id(4);
  const E = id(5);

  it("reads up to three steps, each with its creation timestamp", () => {
    const rows = [prov(A, B), prov(B, C), prov(C, D), prov(D, E)];
    const a = ancestryOf(A, provenanceIndex(rows, NET), NET);
    expect(a.end).toBe("limit");
    expect(a.steps.map((s) => [s.account, s.creator])).toEqual([[A, B], [B, C], [C, D]]);
    expect(a.steps.map((s) => s.createdTs)).toEqual(rows.slice(0, 3).map((r) => r.createdTs));
    expect(linkingAncestors(a).map((x) => [x.account, x.step])).toEqual([[B, 1], [C, 2], [D, 3]]);
  });

  it("stops at an intermediary, at a system account and at an unknown record, and never goes past", () => {
    const index = provenanceIndex(
      [prov(A, B), prov(B, PORTAL), prov(PORTAL, C), prov(D, "0.0.800"), prov(E, C), prov(C, null)],
      NET,
    );
    const viaPortal = ancestryOf(A, index, NET);
    expect(viaPortal.end).toBe("intermediary");
    expect(viaPortal.steps).toHaveLength(2);
    expect(linkingAncestors(viaPortal).map((x) => x.account)).toEqual([B]);

    expect(ancestryOf(D, index, NET).end).toBe("system");
    expect(linkingAncestors(ancestryOf(D, index, NET))).toEqual([]);

    const unknown = ancestryOf(E, index, NET);
    expect(unknown.end).toBe("unknown");
    expect(linkingAncestors(unknown).map((x) => x.account)).toEqual([C]);
    expect(ancestryOf(id(99), index, NET)).toEqual({ account: id(99), steps: [], end: "unknown" });
  });

  it("lists the ancestors whose creation record is still needed, and nothing beyond step two", () => {
    const rows = [prov(A, B)];
    expect(ancestorsToResolve([A], rows, NET)).toEqual([B]);
    rows.push(prov(B, C));
    expect(ancestorsToResolve([A], rows, NET)).toEqual([C]);
    rows.push(prov(C, D));
    // D is the ancestor at step three: its id is known, its own record is not needed.
    expect(ancestorsToResolve([A], rows, NET)).toEqual([]);
    // A root with no row is the job of the payer and payee pass, not of this one.
    expect(ancestorsToResolve([id(50)], rows, NET)).toEqual([]);
    // An intermediary or a system account is never looked up.
    expect(ancestorsToResolve([id(51), id(52)], [prov(id(51), PORTAL), prov(id(52), "0.0.800")], NET)).toEqual([]);
  });
});

describe("chain hard links (R1d, R1e, R1f)", () => {
  const PAYER = id(10);
  const MID = id(11);
  const MID2 = id(12);
  const OWNER = id(13);

  it("a payer created by a related payer is related through the chain", () => {
    // The seller created MID (R1a); MID created PAYER.
    const mid = prov(MID, SELLER, SELLER);
    const payer = prov(PAYER, MID, MID);
    const p = [prov(SELLER, PORTAL), mid, payer];
    expect(rules(hardLinks(SELLER, MID, p, NET))).toEqual(["R1a:related", "R1c:related"]);
    const links = hardLinks(SELLER, PAYER, p, NET);
    expect(rules(links)).toEqual(["R1d:related"]);
    expect(links[0]!.path).toEqual([
      { account: PAYER, creator: MID, createdTs: payer.createdTs },
      { account: MID, creator: SELLER, createdTs: mid.createdTs },
    ]);
    expect(links[0]!.evidenceTs).toBe(payer.createdTs);
    expect(links[0]!.ruleVersion).toBe("2");

    const rows = buildBooks([pay(MID, SELLER, "500"), pay(PAYER, SELLER, "700")], p, WINDOW, NET);
    expect(row(rows, SELLER)).toMatchObject({
      externalRaw: { [HBAR]: "0", [U]: "0" },
      relatedRaw: { [HBAR]: "1200", [U]: "0" },
      payerCount: 0,
    });
  });

  it("R1e: the payer is the seller's creator's creator", () => {
    const p = [prov(SELLER, MID), prov(MID, PAYER)];
    const links = hardLinks(SELLER, PAYER, p, NET);
    expect(rules(links)).toEqual(["R1e:related"]);
    expect(links[0]!.path!.map((s) => [s.account, s.creator])).toEqual([[SELLER, MID], [MID, PAYER]]);
  });

  it("R1f: the nearest shared ancestor that is not an intermediary, with both sides of the path", () => {
    const p = [prov(SELLER, OWNER), prov(PAYER, MID), prov(MID, OWNER)];
    const links = hardLinks(SELLER, PAYER, p, NET);
    expect(rules(links)).toEqual(["R1f:related"]);
    expect(links[0]).toMatchObject({ sharedAncestor: OWNER });
    expect(links[0]!.path!.map((s) => [s.account, s.creator])).toEqual([[PAYER, MID], [MID, OWNER], [SELLER, OWNER]]);
    // The latest creation among the three steps.
    expect(links[0]!.evidenceTs).toBe(p[2]!.createdTs);
  });

  it("the same direct creator stays R1b and is not reported twice", () => {
    expect(rules(hardLinks(SELLER, PAYER, [prov(SELLER, OWNER), prov(PAYER, OWNER)], NET))).toEqual(["R1b:related"]);
  });

  it("a shared ancestor that is an intermediary gives no link and no cluster", () => {
    // Directly under the portal: inconclusive, as before.
    const direct = [prov(SELLER, PORTAL), prov(PAYER, PORTAL)];
    expect(isRelated(hardLinks(SELLER, PAYER, direct, NET))).toBe(false);
    // One step further on each side: nothing at all.
    const deeper = [prov(SELLER, MID), prov(MID, PORTAL), prov(PAYER, MID2), prov(MID2, PORTAL)];
    expect(hardLinks(SELLER, PAYER, deeper, NET)).toEqual([]);
    // Even when the portal's own creation record is in the data, the chain does not go through it.
    const through = [...deeper, prov(PORTAL, OWNER), prov(OWNER, id(19))];
    expect(hardLinks(SELLER, PAYER, through, NET)).toEqual([]);

    // Three payers whose only shared ancestor is the portal are three payers.
    const payers = [id(14), id(15), id(16)];
    const p = [prov(SELLER, id(17)), prov(payers[0]!, PORTAL), prov(payers[1]!, PORTAL), prov(payers[2]!, MID), prov(MID, PORTAL)];
    expect(payerClusters(payers, provenanceIndex(p, NET), NET)).toEqual([]);
    const r = row(buildBooks(payers.map((x) => pay(x, SELLER, "100")), p, WINDOW, NET), SELLER);
    expect(r).toMatchObject({ payerCount: 3, clusteredRaw: { [HBAR]: "0", [U]: "0" }, indicators: [] });
  });

  it("a chain longer than three steps is not linked", () => {
    const c1 = id(21);
    const c2 = id(22);
    const c3 = id(23);
    // SELLER is four steps back from PAYER.
    const four = [prov(PAYER, c1), prov(c1, c2), prov(c2, c3), prov(c3, SELLER), prov(SELLER, PORTAL)];
    expect(hardLinks(SELLER, PAYER, four, NET)).toEqual([]);
    // Three steps back is still inside.
    const three = [prov(PAYER, c1), prov(c1, c2), prov(c2, SELLER), prov(SELLER, PORTAL)];
    expect(rules(hardLinks(SELLER, PAYER, three, NET))).toEqual(["R1d:related"]);
    // A shared ancestor four steps back from the payer is outside too.
    const shared = [prov(PAYER, c1), prov(c1, c2), prov(c2, c3), prov(c3, OWNER), prov(SELLER, OWNER)];
    expect(hardLinks(SELLER, PAYER, shared, NET)).toEqual([]);
  });

  it("a transfer after creation still never creates a link", () => {
    const p = [prov(SELLER, PORTAL), prov(PAYER, id(24)), prov(id(24), id(25))];
    // The seller pays the payer and the payer's creator; only creation records are read.
    const rows = buildBooks(
      [pay(SELLER, PAYER, "1"), pay(SELLER, id(24), "1"), pay(PAYER, SELLER, "900")],
      p,
      WINDOW,
      NET,
    );
    expect(row(rows, SELLER)).toMatchObject({ externalRaw: { [HBAR]: "900", [U]: "0" }, relatedRaw: { [HBAR]: "0", [U]: "0" } });
  });
});

describe("payer clusters (R6)", () => {
  const made = Array.from({ length: 22 }, (_, i) => id(100 + i));
  const X = id(200);
  const Y = id(201);

  it("22 payers that share a creator and 2 others are 3 independent payers", () => {
    const makerRows = made.map((m) => prov(m, MAKER, MAKER));
    const p = [prov(SELLER, PORTAL), prov(MAKER, PORTAL), ...makerRows, prov(X, PORTAL), prov(Y, id(202))];
    const payments = [
      ...made.map((m) => pay(m, SELLER, "100000000")),
      pay(made[0]!, SELLER, "5000000", U),
      pay(X, SELLER, "300000000"),
      pay(Y, SELLER, "40000000"),
      pay(Y, SELLER, "2500000", U),
    ];
    const r = row(buildBooks(payments, p, WINDOW, NET), SELLER);
    expect(r.payerCount).toBe(3);
    expect(r.externalAccountCount).toBe(24);
    expect(r.totalPayerCount).toBe(24);
    expect(r.paymentCount).toBe(26);
    // Clustered revenue stays in external revenue and is also reported on its own.
    expect(r.externalRaw).toEqual({ [HBAR]: "2540000000", [U]: "7500000" });
    expect(r.clusteredRaw).toEqual({ [HBAR]: "2200000000", [U]: "5000000" });
    expect(r.relatedRaw).toEqual({ [HBAR]: "0", [U]: "0" });
    expect(r.notEnoughHistory).toBe(false);
    expect(r.indicators).toEqual([
      {
        rule: "R6",
        payer: null,
        sampleSize: 23,
        text: "22 payers created by one account",
        creator: MAKER,
        payerCount: 22,
        evidenceTs: makerRows[0]!.createdTs,
      },
    ]);
    expect(r.ruleVersion).toBe("2");
  });

  it("not enough history is judged on the clustered payer count", () => {
    const p = [prov(SELLER, PORTAL), ...made.map((m) => prov(m, MAKER)), prov(X, PORTAL)];
    const r = row(buildBooks([...made.map((m) => pay(m, SELLER, "100")), pay(X, SELLER, "100")], p, WINDOW, NET), SELLER);
    expect(r.payerCount).toBe(2);
    expect(r.paymentCount).toBe(23);
    expect(r.notEnoughHistory).toBe(true);
  });

  it("someone who creates a seller's payers cannot make the revenue related: it clusters instead", () => {
    // The attacker made the payers. The seller was made through the portal and has no
    // creation tie to the attacker, and the attacker also sends the seller dust.
    const ATTACKER = MAKER;
    const p = [prov(SELLER, PORTAL), prov(ATTACKER, id(203)), ...made.slice(0, 5).map((m) => prov(m, ATTACKER, ATTACKER))];
    const payments = [
      ...made.slice(0, 5).map((m) => pay(m, SELLER, "100")),
      pay(ATTACKER, SELLER, "1"),
      pay(ATTACKER, made[0]!, "1"),
    ];
    for (const m of made.slice(0, 5)) expect(hardLinks(SELLER, m, p, NET)).toEqual([]);
    const r = row(buildBooks(payments, p, WINDOW, NET), SELLER);
    expect(r.relatedRaw).toEqual({ [HBAR]: "0", [U]: "0" });
    expect(r.externalRaw).toEqual({ [HBAR]: "501", [U]: "0" });
    // The attacker pays too, so it sits in the cluster with the accounts it created.
    expect(r.clusteredRaw).toEqual({ [HBAR]: "501", [U]: "0" });
    expect(r.payerCount).toBe(1);
    expect(r.indicators).toHaveLength(1);
    expect(r.indicators[0]).toMatchObject({ rule: "R6", creator: ATTACKER, payerCount: 6, text: "6 payers: one account and accounts it created" });
  });

  it("a payer whose ancestry is unknown is counted as its own payer", () => {
    const unknownA = id(210);
    const unknownB = id(211);
    const p = [prov(SELLER, PORTAL), prov(unknownA, null), prov(made[0]!, MAKER), prov(made[1]!, MAKER)];
    const payments = [unknownA, unknownB, made[0]!, made[1]!].map((x) => pay(x, SELLER, "100"));
    const index = provenanceIndex(p, NET);
    expect(payerClusters([unknownA, unknownB, made[0]!, made[1]!], index, NET).map((c) => c.payers)).toEqual([[made[0], made[1]]]);
    const r = row(buildBooks(payments, p, WINDOW, NET), SELLER);
    // Two payers with no readable creation record, plus one cluster of two.
    expect(r.payerCount).toBe(3);
    expect(r.clusteredRaw).toEqual({ [HBAR]: "200", [U]: "0" });
  });

  it("groups through two steps and records each member's path and the creation times", () => {
    const mid = id(220);
    const p = [prov(made[0]!, MAKER), prov(made[1]!, mid), prov(mid, MAKER), prov(MAKER, PORTAL)];
    const [cluster, ...rest] = payerClusters([made[0]!, made[1]!], provenanceIndex(p, NET), NET);
    expect(rest).toEqual([]);
    expect(cluster).toMatchObject({
      creator: MAKER,
      payers: [made[0], made[1]],
      firstCreatedTs: p[0]!.createdTs,
      lastCreatedTs: p[1]!.createdTs,
    });
    expect(cluster!.paths[made[1]!]!.map((s) => [s.account, s.creator])).toEqual([[made[1], mid], [mid, MAKER]]);
  });

  it("related payers are set aside first and are not part of a cluster", () => {
    // The seller created two payers; an outsider created two more.
    const own = [id(230), id(231)];
    const p = [prov(SELLER, PORTAL), ...own.map((o) => prov(o, SELLER)), prov(made[0]!, MAKER), prov(made[1]!, MAKER)];
    const r = row(buildBooks([...own, made[0]!, made[1]!].map((x) => pay(x, SELLER, "100")), p, WINDOW, NET), SELLER);
    expect(r.relatedRaw[HBAR]).toBe("200");
    expect(r.externalRaw[HBAR]).toBe("200");
    expect(r.clusteredRaw![HBAR]).toBe("200");
    expect(r.payerCount).toBe(1);
    expect(r.indicators.map((i) => i.payerCount)).toEqual([2]);
  });
});

describe("ranking and snapshot with clusters", () => {
  const S1 = id(300); // 900 external, all of it from one cluster
  const S2 = id(301); // 500 external, none clustered
  const S3 = id(302); // 400 unclustered + 300 clustered
  const solo = [id(310), id(311), id(312)];
  const kids = [id(320), id(321), id(322), id(323)];
  const p = [...kids.map((k) => prov(k, MAKER)), ...solo.map((s) => prov(s, PORTAL))];
  const payments = [
    pay(kids[0]!, S1, "450"),
    pay(kids[1]!, S1, "450"),
    pay(solo[0]!, S2, "500"),
    pay(solo[1]!, S3, "400"),
    pay(kids[2]!, S3, "150"),
    pay(kids[3]!, S3, "150"),
  ];
  const facilitator: Facilitator = {
    network: NET,
    feePayer: "0.0.7162784",
    name: "f",
    indexedSince: HACK_START,
    scannedThrough: WINDOW.end,
  };
  const snapshot = buildSnapshot({ payments, provenance: p, facilitators: [facilitator] });
  const win = snapshot.networks.testnet.windows!.hackathon;

  it("ranks by external revenue from unclustered payers first, then by clustered revenue", () => {
    expect(rankRows(win.rows).map((r) => r.accountId)).toEqual([S2, S3, S1]);
  });

  it("names the rule version and marks each clustered counterparty with its cluster", () => {
    expect(snapshot.ruleVersion).toBe("2");
    const account = win.accounts[S3]!;
    expect(account.clusters!.map((c) => [c.creator, c.payers])).toEqual([[MAKER, [kids[2], kids[3]]]]);
    expect(account.counterparties.map((c) => [c.payer, c.cluster])).toEqual([
      [solo[1], undefined],
      [kids[2], MAKER],
      [kids[3], MAKER],
    ]);
    // Clustered counterparties add up to the row's clustered total.
    const sum = account.counterparties.filter((c) => c.cluster).reduce((acc, c) => acc + BigInt(c.amountRaw[HBAR] ?? "0"), 0n);
    expect(sum.toString()).toBe(win.rows.find((r) => r.accountId === S3)!.clusteredRaw![HBAR]);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });
});
