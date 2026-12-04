import { describe, expect, it } from "vitest";
import type { AccountProvenance } from "@fortune402/shared";
import { hardLinks, isRelated } from "../src/links";
import { provenanceFromCreation } from "../src/provenance";
import { INTERMEDIARIES } from "../src/intermediaries";
import { record } from "./fixtures";

const SELLER = "0.0.11000001";
const PAYER = "0.0.11000002";
const OWNER = "0.0.11000003";
const PORTAL = "0.0.2";

function prov(
  accountId: string,
  creator: string | null,
  initialFunder: string | null = creator,
  createdTs = "1796000000.000000001",
): AccountProvenance {
  return {
    network: "testnet",
    accountId,
    createdTs,
    creator,
    initialFunder,
    confidence: creator ? "confirmed" : "unknown",
  };
}

const rules = (links: { rule: string; kind: string }[]) => links.map((l) => `${l.rule}:${l.kind}`).sort();

describe("hard links", () => {
  it("R0: the payer is the seller's creator", () => {
    const links = hardLinks(SELLER, PAYER, [prov(SELLER, PAYER, null), prov(PAYER, PORTAL)], "testnet");
    expect(rules(links)).toEqual(["R0:related"]);
    expect(links[0]).toMatchObject({ seller: SELLER, payer: PAYER, evidenceTs: "1796000000.000000001", ruleVersion: "2" });
  });

  it("R1a and R1c: the seller created the payer and supplied its initial balance", () => {
    const links = hardLinks(
      SELLER,
      PAYER,
      [prov(SELLER, PORTAL), prov(PAYER, SELLER, SELLER, "1796100000.000000005")],
      "testnet",
    );
    expect(rules(links)).toEqual(["R1a:related", "R1c:related"]);
    expect(links.every((l) => l.evidenceTs === "1796100000.000000005")).toBe(true);
    expect(isRelated(links)).toBe(true);
  });

  it("R1b: the same creator, when that creator is not an intermediary", () => {
    const links = hardLinks(SELLER, PAYER, [prov(SELLER, OWNER), prov(PAYER, OWNER)], "testnet");
    expect(rules(links)).toEqual(["R1b:related"]);
  });

  it("R1c alone: funded by the seller but created by someone else", () => {
    const links = hardLinks(SELLER, PAYER, [prov(SELLER, PORTAL), prov(PAYER, OWNER, SELLER)], "testnet");
    expect(rules(links)).toEqual(["R1c:related"]);
  });

  it("two honest accounts created by the same portal account are inconclusive, not related", () => {
    const links = hardLinks(SELLER, PAYER, [prov(SELLER, PORTAL), prov(PAYER, PORTAL)], "testnet");
    expect(rules(links)).toEqual(["R1b:inconclusive"]);
    expect(isRelated(links)).toBe(false);
  });

  it("a shared facilitator fee payer as creator is inconclusive too", () => {
    for (const i of INTERMEDIARIES.filter((x) => x.kind === "facilitator")) {
      const p = [
        { ...prov(SELLER, i.accountId), network: i.network },
        { ...prov(PAYER, i.accountId), network: i.network },
      ];
      expect(rules(hardLinks(SELLER, PAYER, p, i.network))).toEqual(["R1b:inconclusive"]);
    }
  });

  it("the intermediary list is per network: 0.0.2 is not exempt on mainnet", () => {
    const p = [
      { ...prov(SELLER, PORTAL), network: "mainnet" as const },
      { ...prov(PAYER, PORTAL), network: "mainnet" as const },
    ];
    expect(rules(hardLinks(SELLER, PAYER, p, "mainnet"))).toEqual(["R1b:related"]);
  });

  it("a creator with six created accounts is still not an intermediary", () => {
    const kids = ["0.0.11000011", "0.0.11000012", "0.0.11000013", "0.0.11000014", "0.0.11000015", "0.0.11000016"];
    const all = kids.map((k) => prov(k, OWNER));
    expect(rules(hardLinks(kids[0]!, kids[5]!, all, "testnet"))).toEqual(["R1b:related"]);
  });

  it("no link without provenance, with unknown provenance, or for unrelated creators", () => {
    expect(hardLinks(SELLER, PAYER, [], "testnet")).toEqual([]);
    expect(hardLinks(SELLER, PAYER, [prov(SELLER, null), prov(PAYER, null)], "testnet")).toEqual([]);
    expect(hardLinks(SELLER, PAYER, [prov(SELLER, OWNER), prov(PAYER, "0.0.11000009")], "testnet")).toEqual([]);
  });

  it("ignores provenance rows from the other network", () => {
    const p = [prov(SELLER, PORTAL), { ...prov(PAYER, SELLER), network: "mainnet" as const }];
    expect(hardLinks(SELLER, PAYER, p, "testnet")).toEqual([]);
  });
});

describe("provenanceFromCreation", () => {
  const createdTs = "1796100000.000000005";
  const creation = (over = {}) =>
    record({
      consensus_timestamp: createdTs,
      transaction_id: `${SELLER}-1796099990-000000001`,
      name: "CRYPTOCREATEACCOUNT",
      entity_id: PAYER,
      transfers: [
        { account: "0.0.5", amount: 20000 },
        { account: "0.0.98", amount: 400000 },
        { account: SELLER, amount: -2000420000 },
        { account: PAYER, amount: 2000000000 },
      ],
      ...over,
    });

  it("reads creator and initial funder: created and funded by the seller", () => {
    expect(provenanceFromCreation("testnet", PAYER, createdTs, [creation()])).toEqual({
      network: "testnet",
      accountId: PAYER,
      createdTs,
      creator: SELLER,
      initialFunder: SELLER,
      confidence: "confirmed",
    });
  });

  it("leaves the funder null when the account was created with no balance", () => {
    const rec = creation({
      transfers: [
        { account: "0.0.98", amount: 420000 },
        { account: SELLER, amount: -420000 },
      ],
    });
    expect(provenanceFromCreation("testnet", PAYER, createdTs, [rec])).toMatchObject({
      creator: SELLER,
      initialFunder: null,
      confidence: "confirmed",
    });
  });

  it("returns unknown when no creation record matches; never guesses", () => {
    const other = creation({ name: "CRYPTOTRANSFER" });
    const wrongEntity = creation({ entity_id: "0.0.999999" });
    const failed = creation({ result: "INSUFFICIENT_PAYER_BALANCE" });
    for (const recs of [[], [other], [wrongEntity], [failed]]) {
      expect(provenanceFromCreation("testnet", PAYER, createdTs, recs)).toEqual({
        network: "testnet",
        accountId: PAYER,
        createdTs,
        creator: null,
        initialFunder: null,
        confidence: "unknown",
      });
    }
  });

  describe("an account created as a side effect (nonce above 0)", () => {
    const txId = `${OWNER}-1796099990-000000001`;
    const child = creation({ transaction_id: txId, nonce: 1, transfers: [] });
    const main = (over = {}) =>
      record({
        consensus_timestamp: "1796100000.000000006",
        transaction_id: txId,
        transfers: [
          { account: "0.0.98", amount: 500000 },
          { account: OWNER, amount: -1000500000 },
          { account: PAYER, amount: 1000000000 },
        ],
        ...over,
      });

    it("a transfer to an alias: creator from the transaction id, funder from the transfer, inferred", () => {
      expect(provenanceFromCreation("testnet", PAYER, createdTs, [child], [child, main()])).toMatchObject({
        creator: OWNER,
        initialFunder: OWNER,
        confidence: "inferred",
      });
    });

    it("through a relay: the transaction id names the relay, so the creator is the sender that paid", () => {
      const relay = "0.0.7314364";
      const relayTx = `${relay}-1796099990-000000001`;
      const viaRelay = [
        creation({ transaction_id: relayTx, nonce: 1, transfers: [] }),
        main({ transaction_id: relayTx, name: "ETHEREUMTRANSACTION" }),
      ];
      expect(provenanceFromCreation("testnet", PAYER, createdTs, viaRelay, viaRelay)).toMatchObject({
        creator: OWNER,
        initialFunder: OWNER,
        confidence: "inferred",
      });
    });

    it("unknown without the nonce-0 record, when it failed, or when it is some other kind", () => {
      const cases = [[], [child], [child, main({ result: "FAIL_INVALID" })], [child, main({ name: "CONTRACTCALL" })]];
      for (const same of cases) {
        expect(provenanceFromCreation("testnet", PAYER, createdTs, [child], same)).toMatchObject({
          creator: null,
          initialFunder: null,
          confidence: "unknown",
        });
      }
    });
  });

  it("leaves the funder null when two accounts were debited", () => {
    const rec = creation({
      transfers: [
        { account: "0.0.98", amount: 420000 },
        { account: SELLER, amount: -420000 },
        { account: OWNER, amount: -2000000000 },
        { account: PAYER, amount: 2000000000 },
      ],
    });
    expect(provenanceFromCreation("testnet", PAYER, createdTs, [rec]).initialFunder).toBeNull();
  });
});
