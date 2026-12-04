import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ancestryOf, hardLinks, provenanceIndex } from "@fortune402/books";
import { openDb } from "../src/db/index";
import type { OpenDb } from "../src/db/index";
import { resolveMissingAncestry, resolveMissingProvenance, resolveProvenance } from "../src/provenance";
import { accountsWithoutProvenance, listProvenance, upsertRecords } from "../src/store";
import { FEE_PAYER, fakeMirror, settlement } from "./helpers";

const SELLER = "0.0.11000001";
const OWNED = "0.0.11000002";
const HONEST = "0.0.11000003";
const PORTAL = "0.0.2";

interface Creation {
  createdTs: string;
  creator: string;
  initial: number;
}

/** A mirror node that knows how these accounts were created, and nothing else. */
function mirrorWith(creations: Record<string, Creation>) {
  return fakeMirror((path) => {
    const account = /^\/api\/v1\/accounts\/([\d.]+)/.exec(path)?.[1];
    if (account) {
      const c = creations[account];
      return c ? { body: { account, created_timestamp: c.createdTs } } : undefined;
    }
    const ts = /^\/api\/v1\/transactions\?timestamp=([\d.]+)$/.exec(path)?.[1];
    const entry = Object.entries(creations).find(([, c]) => c.createdTs === ts);
    if (!entry) return { body: { transactions: [], links: { next: null } } };
    const [id, c] = entry;
    return {
      body: {
        transactions: [
          {
            consensus_timestamp: c.createdTs,
            transaction_id: `${c.creator}-1796000000-000000001`,
            name: "CRYPTOCREATEACCOUNT",
            result: "SUCCESS",
            nonce: 0,
            entity_id: id,
            transfers: [
              { account: "0.0.98", amount: 420000 },
              { account: c.creator, amount: -(420000 + c.initial) },
              ...(c.initial > 0 ? [{ account: id, amount: c.initial }] : []),
            ],
          },
        ],
        links: { next: null },
      },
    };
  });
}

const CREATIONS: Record<string, Creation> = {
  [SELLER]: { createdTs: "1796000010.000000001", creator: PORTAL, initial: 100000000000 },
  [OWNED]: { createdTs: "1796000020.000000001", creator: SELLER, initial: 2000000000 },
  [HONEST]: { createdTs: "1796000030.000000001", creator: PORTAL, initial: 100000000000 },
};

describe("resolveProvenance", () => {
  it("resolves the known shape: created and funded by the seller", async () => {
    const { client, calls } = mirrorWith(CREATIONS);
    expect(await resolveProvenance(client, "testnet", OWNED)).toEqual({
      network: "testnet",
      accountId: OWNED,
      createdTs: "1796000020.000000001",
      creator: SELLER,
      initialFunder: SELLER,
      confidence: "confirmed",
    });
    expect(calls).toEqual([
      `/api/v1/accounts/${OWNED}?transactions=false`,
      "/api/v1/transactions?timestamp=1796000020.000000001",
    ]);
  });

  it("returns unknown for an account the mirror node does not have", async () => {
    const { client } = mirrorWith(CREATIONS);
    expect(await resolveProvenance(client, "testnet", "0.0.99999999")).toEqual({
      network: "testnet",
      accountId: "0.0.99999999",
      createdTs: null,
      creator: null,
      initialFunder: null,
      confidence: "unknown",
    });
  });

  it("returns unknown when the creation record is missing; never guesses", async () => {
    const { client } = fakeMirror((path) =>
      path.startsWith("/api/v1/accounts/")
        ? { body: { account: OWNED, created_timestamp: "1796000020.000000001" } }
        : { body: { transactions: [settlement(1796000020)], links: { next: null } } },
    );
    expect(await resolveProvenance(client, "testnet", OWNED)).toMatchObject({
      createdTs: "1796000020.000000001",
      creator: null,
      initialFunder: null,
      confidence: "unknown",
    });
  });

  it("throws on a mirror-node outage instead of storing unknown", async () => {
    const { client } = fakeMirror(() => ({ status: 503 }));
    await expect(resolveProvenance(client, "testnet", OWNED)).rejects.toThrow();
  });
});

describe("resolveProvenance for a portal-style account", () => {
  it("fetches the whole transaction when the creation record is a child", async () => {
    const txId = "0.0.2-1796000000-000000001";
    const child = {
      consensus_timestamp: "1796000040.000000001",
      transaction_id: txId,
      name: "CRYPTOCREATEACCOUNT",
      result: "SUCCESS",
      nonce: 1,
      entity_id: HONEST,
      transfers: [],
    };
    const main = {
      consensus_timestamp: "1796000040.000000002",
      transaction_id: txId,
      name: "CRYPTOTRANSFER",
      result: "SUCCESS",
      nonce: 0,
      entity_id: null,
      transfers: [
        { account: "0.0.98", amount: 100 },
        { account: PORTAL, amount: -100000000100 },
        { account: HONEST, amount: 100000000000 },
      ],
    };
    const { client, calls } = fakeMirror((path) => {
      if (path.startsWith("/api/v1/accounts/")) return { body: { account: HONEST, created_timestamp: child.consensus_timestamp } };
      if (path.includes("?timestamp=")) return { body: { transactions: [child], links: { next: null } } };
      if (path === `/api/v1/transactions/${txId}`) return { body: { transactions: [child, main] } };
      return undefined;
    });
    expect(await resolveProvenance(client, "testnet", HONEST)).toMatchObject({
      creator: PORTAL,
      initialFunder: PORTAL,
      confidence: "inferred",
    });
    expect(calls).toHaveLength(3);
  });
});

describe("resolveMissingProvenance", () => {
  let handle: OpenDb;
  beforeEach(async () => {
    handle = await openDb();
  });
  afterEach(async () => {
    await handle.close();
  });

  it("stores provenance for every payer and payee once, and the rules read it back", async () => {
    const pay = (second: number, from: string, to: string) =>
      settlement(second, {
        transfers: [
          { account: FEE_PAYER, amount: -383141 },
          { account: "0.0.802", amount: 383141 },
          { account: to, amount: 100000 },
          { account: from, amount: -100000 },
        ],
      });
    await upsertRecords(handle.db, "testnet", FEE_PAYER, [
      pay(1796320001, OWNED, SELLER),
      pay(1796320002, HONEST, SELLER),
      pay(1796320003, "0.0.99999999", SELLER),
    ]);
    expect(await accountsWithoutProvenance(handle.db, "testnet")).toHaveLength(4);

    const { client, calls } = mirrorWith(CREATIONS);
    expect(await resolveMissingProvenance(handle.db, client, "testnet")).toEqual({ resolved: 4, unknown: 1 });
    const requests = calls.length;
    expect(await resolveMissingProvenance(handle.db, client, "testnet")).toEqual({ resolved: 0, unknown: 0 });
    expect(calls).toHaveLength(requests);

    const provenance = await listProvenance(handle.db, "testnet");
    expect(provenance).toHaveLength(4);
    const rules = (payer: string) =>
      hardLinks(SELLER, payer, provenance, "testnet").map((l) => `${l.rule}:${l.kind}`).sort();
    expect(rules(OWNED)).toEqual(["R1a:related", "R1c:related"]);
    expect(rules(HONEST)).toEqual(["R1b:inconclusive"]);
    expect(rules("0.0.99999999")).toEqual([]);
  });
});

describe("resolveMissingAncestry", () => {
  let handle: OpenDb;
  beforeEach(async () => {
    handle = await openDb();
  });
  afterEach(async () => {
    await handle.close();
  });

  const PAYER = "0.0.11000010";
  const C1 = "0.0.11000011";
  const C2 = "0.0.11000012";
  const C3 = "0.0.11000013";
  const C4 = "0.0.11000014";
  const at = (n: number) => `17960001${n}0.000000001`;
  const CHAIN: Record<string, Creation> = {
    [SELLER]: { createdTs: at(0), creator: PORTAL, initial: 1 },
    [PAYER]: { createdTs: at(1), creator: C1, initial: 1 },
    [C1]: { createdTs: at(2), creator: C2, initial: 1 },
    [C2]: { createdTs: at(3), creator: C3, initial: 1 },
    [C3]: { createdTs: at(4), creator: C4, initial: 1 },
    [C4]: { createdTs: at(5), creator: PORTAL, initial: 1 },
  };

  it("stores the creation chain one step per pass, stops after three steps and at the portal", async () => {
    await upsertRecords(handle.db, "testnet", FEE_PAYER, [
      settlement(1796320001, {
        transfers: [
          { account: FEE_PAYER, amount: -383141 },
          { account: "0.0.802", amount: 383141 },
          { account: SELLER, amount: 100000 },
          { account: PAYER, amount: -100000 },
        ],
      }),
    ]);
    const { client, calls } = mirrorWith(CHAIN);
    // Nothing to do before the payer and payee themselves are resolved.
    expect(await resolveMissingAncestry(handle.db, client, "testnet")).toEqual({ resolved: 0, unknown: 0 });
    await resolveMissingProvenance(handle.db, client, "testnet");

    expect(await resolveMissingAncestry(handle.db, client, "testnet")).toEqual({ resolved: 1, unknown: 0 });
    expect(await resolveMissingAncestry(handle.db, client, "testnet")).toEqual({ resolved: 1, unknown: 0 });
    const requests = calls.length;
    expect(await resolveMissingAncestry(handle.db, client, "testnet")).toEqual({ resolved: 0, unknown: 0 });
    expect(calls).toHaveLength(requests);

    const provenance = await listProvenance(handle.db, "testnet");
    // The payer, the seller, and the creators one and two steps back. C3 is named in C2's
    // row; its own record and C4 are beyond three steps, and the portal is never fetched.
    expect(provenance.map((p) => p.accountId).sort()).toEqual([SELLER, PAYER, C1, C2].sort());
    expect(calls.some((c) => c.includes(C3) || c.includes(C4) || c.includes(`/accounts/${PORTAL}?`))).toBe(false);

    const chain = ancestryOf(PAYER, provenanceIndex(provenance, "testnet"), "testnet");
    expect(chain.end).toBe("limit");
    expect(chain.steps).toEqual([
      { account: PAYER, creator: C1, createdTs: at(1) },
      { account: C1, creator: C2, createdTs: at(2) },
      { account: C2, creator: C3, createdTs: at(3) },
    ]);
  });

  it("stores an ancestor it cannot read as unknown and does not ask again", async () => {
    await upsertRecords(handle.db, "testnet", FEE_PAYER, [
      settlement(1796320001, {
        transfers: [
          { account: FEE_PAYER, amount: -383141 },
          { account: "0.0.802", amount: 383141 },
          { account: SELLER, amount: 100000 },
          { account: PAYER, amount: -100000 },
        ],
      }),
    ]);
    const { client } = mirrorWith({ [SELLER]: CHAIN[SELLER]!, [PAYER]: CHAIN[PAYER]! });
    await resolveMissingProvenance(handle.db, client, "testnet");
    expect(await resolveMissingAncestry(handle.db, client, "testnet")).toEqual({ resolved: 1, unknown: 1 });
    expect(await resolveMissingAncestry(handle.db, client, "testnet")).toEqual({ resolved: 0, unknown: 0 });
    const chain = ancestryOf(PAYER, provenanceIndex(await listProvenance(handle.db, "testnet"), "testnet"), "testnet");
    expect(chain).toMatchObject({ end: "unknown" });
    expect(chain.steps).toHaveLength(1);
  });
});
