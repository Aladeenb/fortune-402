import { HTTPFacilitatorClient } from "@x402/core/server";
import type { PaymentPayload } from "@x402/core/types";
import { inspectHederaTransaction } from "@x402/hedera";
import { HBAR } from "@fortune402/shared";
import type { Network } from "@fortune402/shared";
import type { AgentConfig } from "./config";
import { toMirrorTxId } from "./payment";
import type { InspectedPayment, Requirements } from "./payment";

// The x402 settle step sits behind this interface so that tests can use a fake and the
// order logic never talks to a facilitator directly.

export interface SettleOutcome {
  success: boolean;
  /** Mirror-node form, when the facilitator returned one. Informational: the agent uses the id it decoded. */
  transactionId: string | null;
  /**
   * True when the facilitator refused the payment before submitting anything, so the
   * transaction cannot appear on the ledger from this attempt.
   */
  notSubmitted: boolean;
  errorReason?: string;
}

export class PaymentUndecodable extends Error {}

export interface Settler {
  /** Decode the client's signed transfer without sending it anywhere. Throws PaymentUndecodable. */
  inspect(payload: PaymentPayload): InspectedPayment;
  /** Ask the facilitator to verify and submit the transfer. Resolves even when it fails. */
  settle(network: Network, payload: PaymentPayload, requirements: Requirements): Promise<SettleOutcome>;
}

/** Decode with `@x402/hedera`, which reads the transaction bytes with the Hiero SDK. */
export function inspectPayload(payload: PaymentPayload): InspectedPayment {
  const transaction = (payload.payload as { transaction?: unknown } | undefined)?.transaction;
  if (typeof transaction !== "string" || transaction.length === 0) {
    // A `transferExecutor` payload carries an authorization, not a transaction. It is not
    // offered: there would be no transaction id to store before settlement.
    throw new PaymentUndecodable("the payment carries no signed transfer transaction");
  }
  let inspected: ReturnType<typeof inspectHederaTransaction>;
  try {
    inspected = inspectHederaTransaction(transaction);
  } catch (err) {
    throw new PaymentUndecodable(`the signed transaction cannot be decoded: ${(err as Error).message}`);
  }
  const transactionId = toMirrorTxId(inspected.transactionId);
  if (!transactionId) throw new PaymentUndecodable(`unexpected transaction id ${inspected.transactionId}`);

  const transfers: InspectedPayment["transfers"] = {};
  const add = (asset: string, account: string, amount: string) => {
    const legs = (transfers[asset] ??= {});
    legs[account] = (BigInt(legs[account] ?? "0") + BigInt(amount)).toString();
  };
  for (const t of inspected.hbarTransfers) add(HBAR, t.accountId, t.amount);
  for (const [token, entries] of Object.entries(inspected.tokenTransfers)) {
    for (const t of entries) add(token, t.accountId, t.amount);
  }
  return {
    transactionId,
    txPayer: inspected.transactionIdAccountId,
    onlyTransfers: !inspected.hasNonTransferOperations,
    transfers,
  };
}

/** The real settler: one x402 facilitator per network (Blocky402 by default). */
export class X402Settler implements Settler {
  private readonly clients = new Map<Network, HTTPFacilitatorClient>();

  constructor(config: Pick<AgentConfig, "networks">) {
    for (const cfg of Object.values(config.networks)) {
      if (cfg) this.clients.set(cfg.network, new HTTPFacilitatorClient({ url: cfg.facilitatorUrl }));
    }
  }

  inspect(payload: PaymentPayload): InspectedPayment {
    return inspectPayload(payload);
  }

  async settle(network: Network, payload: PaymentPayload, requirements: Requirements): Promise<SettleOutcome> {
    const client = this.clients.get(network);
    if (!client) throw new Error(`no facilitator configured for ${network}`);
    // Verify first. A refusal here is the one case where nothing can have been submitted.
    try {
      const verified = await client.verify(payload, requirements);
      if (!verified.isValid) {
        return {
          success: false,
          transactionId: null,
          notSubmitted: true,
          errorReason: verified.invalidReason ?? verified.invalidMessage ?? "the facilitator refused the payment",
        };
      }
    } catch (err) {
      return { success: false, transactionId: null, notSubmitted: true, errorReason: (err as Error).message };
    }
    try {
      const settled = await client.settle(payload, requirements);
      return {
        success: settled.success === true,
        transactionId: settled.transaction ? toMirrorTxId(settled.transaction) : null,
        notSubmitted: false,
        errorReason: settled.errorReason ?? settled.errorMessage,
      };
    } catch (err) {
      // A timeout or an error answer can follow a submitted transaction. The mirror node decides.
      return { success: false, transactionId: null, notSubmitted: false, errorReason: (err as Error).message };
    }
  }
}
