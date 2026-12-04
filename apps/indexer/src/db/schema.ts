import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// Consensus timestamps are stored as the mirror node prints them, "seconds.nanos" with
// nine nano digits, so text order is time order. Amounts are integer strings.

export const facilitators = pgTable(
  "facilitators",
  {
    network: text("network").notNull(),
    feePayer: text("fee_payer").notNull(),
    name: text("name").notNull(),
    indexedSince: text("indexed_since").notNull(),
    scannedThrough: text("scanned_through").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.network, t.feePayer] })],
);

/** Every record a fee-payer listing returned, kept raw, with what we made of it. */
export const transactions = pgTable(
  "transactions",
  {
    network: text("network").notNull(),
    consensusTs: text("consensus_ts").notNull(),
    /** The facilitator whose listing returned the record. */
    feePayer: text("fee_payer").notNull(),
    txId: text("tx_id").notNull(),
    /** The account in the transaction id: who paid for the transaction. */
    txPayer: text("tx_payer").notNull(),
    name: text("name").notNull(),
    result: text("result").notNull(),
    nonce: integer("nonce").notNull(),
    parentConsensusTs: text("parent_consensus_ts"),
    /** "payment", "not_success", "not_fee_payer" or "quarantined". */
    status: text("status").notNull(),
    reasonCode: text("reason_code"),
    detail: text("detail"),
    raw: jsonb("raw").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.network, t.consensusTs] }),
    index("transactions_tx_id_idx").on(t.network, t.txId),
    index("transactions_status_idx").on(t.network, t.status),
  ],
);

export const payments = pgTable(
  "payments",
  {
    network: text("network").notNull(),
    consensusTs: text("consensus_ts").notNull(),
    leg: integer("leg").notNull(),
    txId: text("tx_id").notNull(),
    feePayer: text("fee_payer").notNull(),
    payer: text("payer").notNull(),
    payee: text("payee").notNull(),
    asset: text("asset").notNull(),
    amountRaw: text("amount_raw").notNull(),
    isApproval: boolean("is_approval").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.network, t.consensusTs, t.leg] }),
    index("payments_payee_idx").on(t.network, t.payee, t.consensusTs),
    index("payments_payer_idx").on(t.network, t.payer, t.consensusTs),
  ],
);

/** Account provenance, read once from the creation transaction. */
export const accounts = pgTable(
  "accounts",
  {
    network: text("network").notNull(),
    accountId: text("account_id").notNull(),
    createdTs: text("created_ts"),
    creator: text("creator"),
    initialFunder: text("initial_funder"),
    /** "confirmed", "inferred" or "unknown". */
    confidence: text("confidence").notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.network, t.accountId] })],
);
