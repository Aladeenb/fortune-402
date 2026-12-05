import { describe, expect, it } from "vitest";
import { HBAR } from "@fortune402/shared";
import { accountMoves, ledgerMessage, ledgerSummary } from "../src";
import type { MirrorTransaction } from "../src";

const US = "0.0.11500001";
const BUYER = "0.0.11500010";
const FACILITATOR = "0.0.11500099";
const TOKEN = "0.0.429274";

function record(over: Partial<MirrorTransaction>): MirrorTransaction {
  return {
    consensus_timestamp: "1796400010.000000001",
    transaction_id: `${US}-1796400002-000000001`,
    name: "CRYPTOTRANSFER",
    result: "SUCCESS",
    nonce: 0,
    charged_tx_fee: 0,
    transfers: [],
    token_transfers: [],
    ...over,
  };
}

const memo = (text: string) => Buffer.from(text).toString("base64");

describe("accountMoves", () => {
  it("reads a topic message the account paid for as a fee and nothing else", () => {
    const moves = accountMoves(
      record({
        name: "CONSENSUSSUBMITMESSAGE",
        charged_tx_fee: 608958,
        transfers: [
          { account: "0.0.802", amount: 608958 },
          { account: US, amount: -608958 },
        ],
      }),
      US,
    );
    expect(moves).toEqual([
      expect.objectContaining({ asset: HBAR, part: "fee", amountRaw: "608958", counterparty: null, selfPaid: true }),
    ]);
  });

  it("counts a record query's node payment as a fee on top of the charged fee", () => {
    const moves = accountMoves(
      record({
        charged_tx_fee: 225540,
        transfers: [
          { account: "0.0.8", amount: 20 },
          { account: "0.0.802", amount: 225540 },
          { account: US, amount: -225560 },
        ],
      }),
      US,
    );
    expect(moves.map((m) => [m.part, m.amountRaw])).toEqual([["fee", "225560"]]);
  });

  it("reads a facilitator-settled payment as one credit from the buyer, with no fee", () => {
    const moves = accountMoves(
      record({
        transaction_id: `${FACILITATOR}-1796400002-000000001`,
        charged_tx_fee: 451080,
        transfers: [
          { account: "0.0.802", amount: 451080 },
          { account: FACILITATOR, amount: -451080 },
          { account: US, amount: 200000000 },
          { account: BUYER, amount: -200000000 },
        ],
      }),
      US,
    );
    expect(moves).toEqual([
      expect.objectContaining({ part: "in", amountRaw: "200000000", counterparty: BUYER, selfPaid: false }),
    ]);
  });

  it("names the sender of a transfer the sender paid for itself", () => {
    const moves = accountMoves(
      record({
        transaction_id: `${BUYER}-1796400002-000000001`,
        charged_tx_fee: 100000,
        transfers: [
          { account: "0.0.3", amount: 4000 },
          { account: "0.0.802", amount: 96000 },
          { account: BUYER, amount: -50100000 },
          { account: US, amount: 50000000 },
        ],
      }),
      US,
    );
    expect(moves.map((m) => [m.part, m.amountRaw, m.counterparty])).toEqual([["in", "50000000", BUYER]]);
  });

  it("splits a transfer the account paid for into its fee and the amount sent, with the memo", () => {
    const moves = accountMoves(
      record({
        charged_tx_fee: 221052,
        memo_base64: memo("f402 refund 1796400010.000000001"),
        transfers: [
          { account: "0.0.5", amount: 9000 },
          { account: "0.0.802", amount: 212052 },
          { account: US, amount: -200221052 },
          { account: BUYER, amount: 200000000 },
        ],
      }),
      US,
    );
    expect(moves.map((m) => [m.part, m.amountRaw, m.counterparty])).toEqual([
      ["fee", "221052", null],
      ["out", "200000000", BUYER],
    ]);
    expect(moves[1]!.memo).toBe("f402 refund 1796400010.000000001");
    // In minus out minus fee is the account's net change.
    expect(200000000n + 221052n).toBe(200221052n);
  });

  it("still charges the fee of a transaction that failed", () => {
    const moves = accountMoves(
      record({
        result: "INSUFFICIENT_PAYER_BALANCE",
        charged_tx_fee: 90000,
        transfers: [
          { account: "0.0.802", amount: 90000 },
          { account: US, amount: -90000 },
        ],
      }),
      US,
    );
    expect(moves.map((m) => [m.part, m.amountRaw])).toEqual([["fee", "90000"]]);
  });

  it("reads token legs per token, and a record that does not move the account as nothing", () => {
    const moves = accountMoves(
      record({
        transaction_id: `${FACILITATOR}-1796400002-000000001`,
        charged_tx_fee: 400000,
        transfers: [
          { account: "0.0.802", amount: 400000 },
          { account: FACILITATOR, amount: -400000 },
        ],
        token_transfers: [
          { token_id: TOKEN, account: US, amount: 100000 },
          { token_id: TOKEN, account: BUYER, amount: -100000 },
        ],
      }),
      US,
    );
    expect(moves.map((m) => [m.asset, m.part, m.amountRaw, m.counterparty])).toEqual([[TOKEN, "in", "100000", BUYER]]);
    expect(accountMoves(record({ name: "CRYPTOUPDATEACCOUNT", nonce: 1 }), US)).toEqual([]);
  });

  it("leaves the counterparty open when a debit has more than one recipient", () => {
    const moves = accountMoves(
      record({
        charged_tx_fee: 100,
        transfers: [
          { account: "0.0.802", amount: 100 },
          { account: US, amount: -1100 },
          { account: BUYER, amount: 600 },
          { account: "0.0.11500011", amount: 400 },
        ],
      }),
      US,
    );
    expect(moves.map((m) => [m.part, m.amountRaw, m.counterparty])).toEqual([
      ["fee", "100", null],
      ["out", "1000", null],
    ]);
  });

  it("refuses an amount that has lost precision", () => {
    expect(() => accountMoves(record({ transfers: [{ account: US, amount: 2 ** 60 }] }), US)).toThrow(/safe integer/);
  });
});

describe("ledgerSummary", () => {
  const e = (kind: Parameters<typeof ledgerSummary>[0][number]["kind"], amountRaw: string, counterparty: string | null = null, asset = HBAR) => ({
    kind,
    asset,
    amountRaw,
    counterparty,
  });

  it("sums revenue, costs, capital and net per asset, and keeps related-party revenue apart", () => {
    const rows = ledgerSummary(
      [
        e("capital", "1000000000", "0.0.2"),
        e("receipt", "200000000", BUYER),
        e("receipt", "200000000", "0.0.11500020"),
        e("receipt", "200000000", "0.0.11500021"),
        e("refund", "200000000", "0.0.11500021"),
        e("fees", "3000000"),
        e("input", "1000000", "0.0.11500030"),
        e("unsolicited", "5", "0.0.11500040"),
        e("draw", "7", "0.0.11500050"),
        e("offledger_input", "11"),
        e("receipt", "250000", "0.0.11500020", TOKEN),
      ],
      new Set([BUYER]),
    );
    expect(rows).toEqual([
      {
        asset: HBAR,
        receipts_raw: "600000000",
        refunds_raw: "200000000",
        revenue_raw: "400000000",
        related_revenue_raw: "200000000",
        external_revenue_raw: "200000000",
        fees_raw: "3000000",
        inputs_raw: "1000000",
        costs_raw: "4000000",
        offledger_costs_raw: "11",
        capital_raw: "1000000000",
        unsolicited_raw: "5",
        returned_raw: "0",
        draws_raw: "7",
        net_raw: "395999989",
        external_net_raw: "195999989",
      },
      expect.objectContaining({ asset: TOKEN, revenue_raw: "250000", external_revenue_raw: "250000", net_raw: "250000" }),
    ]);
  });

  it("nets a related party's refund against its own receipt, and can go negative", () => {
    const [row] = ledgerSummary([e("receipt", "200", BUYER), e("refund", "200", BUYER), e("fees", "30")], new Set([BUYER]));
    expect(row).toMatchObject({ revenue_raw: "0", related_revenue_raw: "0", external_revenue_raw: "0", net_raw: "-30" });
  });

  it("counts a refund of an unsolicited payment as money handed back, not revenue returned", () => {
    const rows = ledgerSummary(
      [
        { ...e("unsolicited", "200", BUYER), ts: "1.000000001" },
        { ...e("refund", "200", BUYER), ts: "1.000000001" },
        // A refund that names no unsolicited entry is a refund of revenue.
        { ...e("receipt", "200", "0.0.11500020"), ts: "2.000000001" },
        { ...e("refund", "200", "0.0.11500020"), ts: "2.000000001" },
        // Same time, different amount: not paired.
        { ...e("unsolicited", "50", "0.0.11500040"), ts: "3.000000001" },
        { ...e("refund", "49", "0.0.11500040"), ts: "3.000000001" },
      ],
      new Set(),
    );
    expect(rows[0]).toMatchObject({ unsolicited_raw: "50", returned_raw: "200", receipts_raw: "200", refunds_raw: "249", revenue_raw: "-49" });
  });

  it("refuses an amount that is not an integer string", () => {
    expect(() => ledgerSummary([e("receipt", "1.5")], new Set())).toThrow();
  });
});

describe("ledgerMessage for a fees entry", () => {
  const fees = {
    n: 4,
    kind: "fees" as const,
    asset: HBAR,
    amountRaw: "1819038",
    usd: null,
    ts: "1796403420.000000000",
    counterparty: null,
    orderId: null,
  };

  it("states where the span starts, and leaves the field out of other entries", () => {
    expect(JSON.parse(ledgerMessage({ ...fees, since: "1796399820.000000000" }))).toMatchObject({
      kind: "fees",
      amount: "1819038",
      ts: "1796403420.000000000",
      since: "1796399820.000000000",
    });
    expect(JSON.parse(ledgerMessage({ ...fees, since: null }))).not.toHaveProperty("since");
    expect(JSON.parse(ledgerMessage(fees))).not.toHaveProperty("since");
    expect(() => ledgerMessage({ ...fees, since: "yesterday" })).toThrow(/since/);
  });
});
