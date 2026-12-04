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
 * The creator is the account in the creation record's transaction id. The initial funder
 * is taken from that record's own transfers, and only when exactly one account was
 * debited; otherwise it stays null. Nothing that happened after creation is looked at.
 *
 * An account created as a side effect of another transaction (auto-creation by a transfer
 * to an alias) has a child creation record with no money in it. When the parent record is
 * supplied, the funder is read from there and the result is marked "inferred".
 */
export function provenanceFromCreation(
  network: Network,
  accountId: AccountId,
  createdTs: ConsensusTs,
  atCreation: readonly MirrorTransaction[],
  parent: readonly MirrorTransaction[] = [],
): AccountProvenance {
  const creation = atCreation.find(
    (r) =>
      r.consensus_timestamp === createdTs &&
      r.name === "CRYPTOCREATEACCOUNT" &&
      r.result === "SUCCESS" &&
      r.entity_id === accountId,
  );
  if (!creation) return unknownProvenance(network, accountId, createdTs);

  const creator = txIdAccount(creation.transaction_id);
  if (creation.nonce === 0) {
    return {
      network,
      accountId,
      createdTs,
      creator,
      initialFunder: soleFunder(creation, accountId),
      confidence: "confirmed",
    };
  }

  let initialFunder = soleFunder(creation, accountId);
  if (!initialFunder && creation.parent_consensus_timestamp) {
    const parentRecord = parent.find(
      (r) =>
        r.consensus_timestamp === creation.parent_consensus_timestamp &&
        r.transaction_id === creation.transaction_id &&
        r.result === "SUCCESS",
    );
    if (parentRecord) initialFunder = soleFunder(parentRecord, accountId);
  }
  return { network, accountId, createdTs, creator, initialFunder, confidence: "inferred" };
}
