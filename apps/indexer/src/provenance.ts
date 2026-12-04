import { provenanceFromCreation, unknownProvenance } from "@fortune402/books";
import type { MirrorTransaction } from "@fortune402/books";
import type { AccountId, AccountProvenance, Network } from "@fortune402/shared";
import type { Db } from "./db/index";
import type { MirrorClient } from "./mirror-client";
import { accountsWithoutProvenance, upsertProvenance } from "./store";

/**
 * Read an account's creation time, creator and initial funder from the mirror node.
 *
 *   GET /api/v1/accounts/{id}                      -> created_timestamp
 *   GET /api/v1/transactions?timestamp={created}   -> the CRYPTOCREATEACCOUNT record
 *   GET /api/v1/transactions/{transaction id}      -> only when that record is a child
 *
 * Returns "unknown" when the account or its creation record cannot be found. It never
 * guesses, and it never looks at anything after creation. Network errors are thrown so
 * that a mirror-node outage is not stored as "unknown".
 */
export async function resolveProvenance(
  client: MirrorClient,
  network: Network,
  accountId: AccountId,
): Promise<AccountProvenance> {
  const account = await client.getAccount(accountId);
  const createdTs = account?.created_timestamp ?? null;
  if (!account || !createdTs) return unknownProvenance(network, accountId);

  const atCreation = await client.getTransactionsAt(createdTs);
  const creation = atCreation.find((r) => r.name === "CRYPTOCREATEACCOUNT" && r.entity_id === accountId);
  let sameTransaction: MirrorTransaction[] = [];
  if (creation && creation.nonce > 0) {
    sameTransaction = await client.getTransactionsById(creation.transaction_id);
  }
  return provenanceFromCreation(network, accountId, createdTs, atCreation, sameTransaction);
}

/** Resolve and store provenance for payers and payees that have none yet. */
export async function resolveMissingProvenance(
  db: Db,
  client: MirrorClient,
  network: Network,
  limit = 200,
): Promise<{ resolved: number; unknown: number }> {
  const ids = await accountsWithoutProvenance(db, network, limit);
  let unknown = 0;
  for (const id of ids) {
    const p = await resolveProvenance(client, network, id);
    if (p.confidence === "unknown") unknown += 1;
    await upsertProvenance(db, p);
  }
  return { resolved: ids.length, unknown };
}
