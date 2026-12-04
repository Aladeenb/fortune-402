import type { AccountId, AccountProvenance, ConsensusTs, Network } from "@fortune402/shared";
import { txIdAccount } from "./ids";
import type { MirrorTransaction } from "./mirror";

export function unknownProvenance(
  network: Network,
  accountId: AccountId,
  createdTs: ConsensusTs | null = null,
): AccountProvenance {
  return { network, accountId, createdTs, creator: null, initialFunder: null, confidence: "unknown" };
}

/** The only account debited in a record that credits `accountId`, or null when unclear. */
function soleFunder(record: MirrorTransaction, accountId: AccountId): AccountId | null {
  const transfers = record.transfers ?? [];
  const credited = transfers.some((t) => t.account === accountId && t.amount > 0);
  if (!credited) return null;
  const debited = new Set(transfers.filter((t) => t.amount < 0).map((t) => t.account));
  debited.delete(accountId);
  if (debited.size !== 1) return null;
  return [...debited][0] ?? null;
}

/**
 * Read an account's creator and initial funder from its creation record.
 *
 * `atCreation` is what `GET /api/v1/transactions?timestamp={created_timestamp}` returned.
 * Nothing that happened after the creation transaction is looked at.
 *
 * A plain creation (nonce 0): the creator is the account in the transaction id, and the
 * initial funder is the only account debited in that record, when the new account was
 * credited. Marked "confirmed".
 *
 * A creation that is a side effect of another transaction (nonce above 0: a transfer to
 * an alias, which is also how the testnet portal makes accounts) carries no money itself.
 * `sameTransaction` must then hold every record with the same transaction id, and the
 * nonce-0 record decides, marked "inferred":
 * - CRYPTOTRANSFER: the creator is the account in the transaction id; the funder is the
 *   only account that record debits.
 * - ETHEREUMTRANSACTION: the account in the transaction id is a JSON-RPC relay, not the
 *   creator. The creator is the only account the record debits (the EVM sender), which is
 *   also the funder.
 * - anything else, or no such record: "unknown". Never guessed.
 */
export function provenanceFromCreation(
  network: Network,
  accountId: AccountId,
  createdTs: ConsensusTs,
  atCreation: readonly MirrorTransaction[],
  sameTransaction: readonly MirrorTransaction[] = [],
): AccountProvenance {
  const creation = atCreation.find(
    (r) =>
      r.consensus_timestamp === createdTs &&
      r.name === "CRYPTOCREATEACCOUNT" &&
      r.result === "SUCCESS" &&
      r.entity_id === accountId,
  );
  if (!creation) return unknownProvenance(network, accountId, createdTs);

  if (creation.nonce === 0) {
    return {
      network,
      accountId,
      createdTs,
      creator: txIdAccount(creation.transaction_id),
      initialFunder: soleFunder(creation, accountId),
      confidence: "confirmed",
    };
  }

  const main = sameTransaction.find(
    (r) => r.transaction_id === creation.transaction_id && r.nonce === 0 && r.result === "SUCCESS",
  );
  if (!main) return unknownProvenance(network, accountId, createdTs);
  const initialFunder = soleFunder(main, accountId);
  let creator: AccountId | null = null;
  if (main.name === "CRYPTOTRANSFER") creator = txIdAccount(main.transaction_id);
  else if (main.name === "ETHEREUMTRANSACTION") creator = initialFunder;
  if (!creator) return unknownProvenance(network, accountId, createdTs);
  return { network, accountId, createdTs, creator, initialFunder, confidence: "inferred" };
}
