import { describe, expect, it } from "vitest";
import { HBAR, USDC } from "@fortune402/shared";
import { matchSettlement, normalizeRecord } from "../src/settlement";
import {
  FEE_PAYER,
  PAYEE,
  PAYER,
  executorSettlement,
  feeLegs,
  hbar,
  hbarSettlement,
  record,
  token,
} from "./fixtures";

describe("matchSettlement", () => {
  it("turns a facilitator-paid HBAR transfer into one payment", () => {
    const rec = hbarSettlement(PAYER, PAYEE, 100000);
    const res = matchSettlement(rec, FEE_PAYER, "testnet");
    expect(res).toEqual({
      ok: true,
      payment: {
        network: "testnet",
        consensusTs: rec.consensus_timestamp,
        leg: 0,
        txId: rec.transaction_id,
        feePayer: FEE_PAYER,
        payer: PAYER,
        payee: PAYEE,
        asset: HBAR,
        amountRaw: "100000",
        isApproval: false,
      },
    });
  });

  it("turns a facilitator-paid USDC transfer into one payment", () => {
    const rec = record({ token_transfers: token(USDC.testnet, PAYER, PAYEE, 1500000) });
    const res = matchSettlement(rec, FEE_PAYER, "testnet");
    expect(res.ok && res.payment).toMatchObject({
      asset: USDC.testnet,
      amountRaw: "1500000",
      payer: PAYER,
      payee: PAYEE,
    });
  });

  it("quarantines two debits and one credit", () => {
    const rec = record({
      transfers: [
        ...feeLegs(),
        { account: PAYEE, amount: 100000 },
        { account: PAYER, amount: -60000 },
        { account: "0.0.11339999", amount: -40000 },
      ],
    });
    const res = matchSettlement(rec, FEE_PAYER, "testnet");
    expect(res).toMatchObject({ ok: false, reason: "quarantined", code: "legs_not_one_debit_one_credit" });
  });

  it("quarantines one debit split across two credits", () => {
    const rec = record({
      transfers: [
        ...feeLegs(),
        { account: PAYER, amount: -100000 },
        { account: PAYEE, amount: 99000 },
        { account: "0.0.11339999", amount: 1000 },
      ],
    });
    expect(matchSettlement(rec, FEE_PAYER, "testnet")).toMatchObject({ ok: false, reason: "quarantined" });
  });

  it("never turns a failed transaction into a payment", () => {
    const rec = record({
      result: "INVALID_SIGNATURE",
      transfers: [...feeLegs(), ...hbar(PAYER, PAYEE, 100000)],
    });
    expect(matchSettlement(rec, FEE_PAYER, "testnet")).toMatchObject({ ok: false, reason: "not_success" });
  });

  it("rejects a transfer that merely sends 1 tinybar to the fee payer", () => {
    // The attacker pays for the transaction and moves money between its own accounts,
    // adding 1 tinybar to the fee payer so the record shows up in the listing.
    const attacker = "0.0.11400001";
    const sock = "0.0.11400002";
    const rec = record({
      transaction_id: `${attacker}-1796318000-000000001`,
      transfers: [
        { account: "0.0.6", amount: 16000 },
        { account: "0.0.802", amount: 367141 },
        { account: attacker, amount: -383141 },
        { account: FEE_PAYER, amount: 1 },
        { account: sock, amount: -5000000001 },
        { account: PAYEE, amount: 5000000000 },
      ],
    });
    expect(matchSettlement(rec, FEE_PAYER, "testnet")).toMatchObject({ ok: false, reason: "not_fee_payer" });
  });

  it("quarantines a top-up the fee payer sends out (one credit, no debit left)", () => {
    const rec = record({
      transfers: [
        { account: "0.0.6", amount: 16000 },
        { account: "0.0.802", amount: 367141 },
        { account: FEE_PAYER, amount: -(383141 + 700) },
        { account: PAYEE, amount: 700 },
      ],
    });
    expect(matchSettlement(rec, FEE_PAYER, "testnet")).toMatchObject({ ok: false, reason: "quarantined" });
  });

  it("quarantines a single record with only fee legs", () => {
    expect(matchSettlement(record(), FEE_PAYER, "testnet")).toMatchObject({
      ok: false,
      reason: "quarantined",
      code: "no_legs",
    });
  });

  it("matches an executor settlement: three records, one payment keyed by consensus timestamp", () => {
    const records = executorSettlement(USDC.testnet, 250000);
    expect(new Set(records.map((r) => r.transaction_id)).size).toBe(1);
    const res = matchSettlement(records, FEE_PAYER, "testnet");
    expect(res).toEqual({
      ok: true,
      payment: {
        network: "testnet",
        consensusTs: "1796320008.100000001",
        leg: 0,
        txId: records[0]!.transaction_id,
        feePayer: FEE_PAYER,
        payer: PAYER,
        payee: PAYEE,
        asset: USDC.testnet,
        amountRaw: "250000",
        isApproval: true,
      },
    });
  });

  it("matches the executor child record on its own, as the indexer sees it", () => {
    const child = executorSettlement(USDC.testnet)[1]!;
    const res = normalizeRecord(child, FEE_PAYER, "testnet");
    expect(res.ok && res.payments).toHaveLength(1);
    expect(res.ok && res.payments[0]).toMatchObject({ isApproval: true, consensusTs: child.consensus_timestamp });
  });

  it("quarantines a transaction id whose records carry two payments", () => {
    const records = executorSettlement(USDC.testnet);
    records[2] = { ...records[2]!, token_transfers: token(USDC.testnet, PAYER, "0.0.11339999", 5) };
    expect(matchSettlement(records, FEE_PAYER, "testnet")).toMatchObject({
      ok: false,
      reason: "quarantined",
      code: "more_than_one_payment",
    });
  });

  it("rejects an executor settlement whose parent failed", () => {
    const records = executorSettlement(USDC.testnet);
    records[0] = { ...records[0]!, result: "CONTRACT_REVERT_EXECUTED" };
    expect(matchSettlement(records, FEE_PAYER, "testnet")).toMatchObject({ ok: false, reason: "not_success" });
  });

  it("quarantines records from different transaction ids and an empty list", () => {
    expect(matchSettlement([hbarSettlement(), hbarSettlement()], FEE_PAYER, "testnet")).toMatchObject({
      ok: false,
      code: "mixed_transaction_ids",
    });
    expect(matchSettlement([], FEE_PAYER, "testnet")).toMatchObject({ ok: false, code: "no_records" });
  });

  it("keeps a token that is not USDC as a payment in its own asset id", () => {
    const fake = "0.0.5550001";
    const res = matchSettlement(record({ token_transfers: token(fake, PAYER, PAYEE, 9) }), FEE_PAYER, "testnet");
    expect(res.ok && res.payment.asset).toBe(fake);
  });

  it("refuses amounts that JSON could not carry exactly", () => {
    const rec = record({ token_transfers: token("0.0.5550001", PAYER, PAYEE, 2 ** 60) });
    expect(matchSettlement(rec, FEE_PAYER, "testnet")).toMatchObject({ ok: false, code: "unsafe_amount" });
  });

  it("quarantines an NFT movement", () => {
    const rec = record({ nft_transfers: [{ token_id: "0.0.1", serial_number: 1 }] });
    expect(matchSettlement(rec, FEE_PAYER, "testnet")).toMatchObject({ ok: false, code: "nft_transfer" });
  });
});
