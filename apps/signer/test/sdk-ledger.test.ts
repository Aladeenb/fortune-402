// Offline checks of the real SDK adapter: nothing here opens a connection.
import { AccountId, Hbar, PrivateKey, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import { describe, expect, it } from "vitest";
import { loadNetwork } from "../src/config";
import { SdkLedger, toMirrorTxId, VALID_SECONDS } from "../src/hedera";

describe("sdk ledger (offline)", () => {
  const keys = loadNetwork(
    { SIGNER_TESTNET_ACCOUNT_ID: "0.0.1234", SIGNER_TESTNET_PRIVATE_KEY: PrivateKey.generateECDSA().toStringRaw() },
    "testnet",
  )!;

  it("success_mints_an_id_paid_by_our_account_valid_for_two_minutes", () => {
    const ledger = new SdkLedger({ testnet: keys }, 50_000_000n);
    const before = Date.now();
    const { transactionId, validUntilMs } = ledger.newTransactionId("testnet");
    expect(transactionId).toMatch(/^0\.0\.1234@\d+\.\d+$/);
    expect(toMirrorTxId(transactionId)).toMatch(/^0\.0\.1234-\d+-\d+$/);
    // The SDK backdates the start a few seconds so nodes with slow clocks accept it.
    expect(validUntilMs).toBeGreaterThan(before + (VALID_SECONDS - 30) * 1000);
    expect(validUntilMs).toBeLessThanOrEqual(Date.now() + VALID_SECONDS * 1000);
    expect(TransactionId.fromString(transactionId).toString()).toBe(transactionId);
    expect(() => ledger.newTransactionId("mainnet")).toThrow(/not configured/);
  });

  it("success_a_transfer_built_the_way_the_adapter_builds_it_keeps_id_fee_and_amounts", async () => {
    const id = TransactionId.generate(keys.accountId);
    const tx = new TransferTransaction()
      .setTransactionId(TransactionId.fromString(id.toString()))
      .setTransactionValidDuration(VALID_SECONDS)
      .setMaxTransactionFee(Hbar.fromTinybars("50000000"))
      .setTransactionMemo("f402 refund 1796472000.123456789")
      .addHbarTransfer(keys.accountId, Hbar.fromTinybars("-200000000"))
      .addHbarTransfer("0.0.5001", Hbar.fromTinybars("200000000"))
      .addTokenTransfer("0.0.429274", keys.accountId, -100000)
      .addTokenTransfer("0.0.429274", "0.0.5001", 100000)
      .setNodeAccountIds([AccountId.fromString("0.0.3")])
      .freeze();
    await tx.sign(keys.accountKey);
    const back = TransferTransaction.fromBytes(tx.toBytes()) as TransferTransaction;
    expect(back.transactionId?.toString()).toBe(id.toString());
    expect(back.maxTransactionFee?.toTinybars().toString()).toBe("50000000");
    expect(back.transactionValidDuration).toBe(VALID_SECONDS);
    expect(back.hbarTransfers.get("0.0.5001")?.toTinybars().toString()).toBe("200000000");
    expect(back.hbarTransfers.get(keys.accountId)?.toTinybars().toString()).toBe("-200000000");
    expect(back.tokenTransfers.get("0.0.429274")?.get("0.0.5001")?.toString()).toBe("100000");
  });
});
