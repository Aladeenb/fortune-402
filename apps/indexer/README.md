# Indexer

Pulls x402 settlements from the Hedera mirror node into Postgres. It reads the
`CRYPTOTRANSFER` listing of each facilitator's fee-payer account, keeps every raw
record, and turns the ones that qualify into payments with `matchSettlement` /
`normalizeRecord` from `packages/books`. Design: `docs/ARCHITECTURE.md` sections 4 to 6.

No keys are needed. The mirror node is public and read-only.

## Run

```
pnpm --filter indexer start
pnpm --filter indexer scan -- --network testnet --since 1796317200
pnpm --filter indexer snapshot -- --out board.json
```

`start` backfills every facilitator in `packages/shared` and then tails every ten
seconds. `scan` reads a bounded range once and prints counts as JSON; add
`--fee-payer <id>` for one facilitator, `--until <unix seconds>` for a fixed end, and
`--provenance` to resolve the creator and initial funder of every payer and payee, and
then their creation ancestry: the creator's creator and the one before, up to three steps.
Each ancestor is stored as its own row in `accounts`, read from its creation transaction
with the same confidence levels. A chain stops at an intermediary (the list in
`packages/books`), at a system account and at a record that could not be read.

`snapshot` writes one JSON file with everything the board and the account pages show:
books rows per network and window, each account's counterparties with their links and
evidence timestamps, the coverage registry with every facilitator's scan boundary, the
watermark, and the rule and intermediary-list versions. Since rule version 2 a row also
carries its clustered revenue and an account lists its payer clusters (rule R6). The web app reads it through
`F402_SNAPSHOT` when there is no Postgres: an embedded PGlite directory can be open in
one process only, so stop `start` (or wait for `scan` to end) before taking a snapshot.

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Postgres connection string. When unset, an embedded PGlite database in `apps/indexer/.pglite` is used. |
| `PGLITE_DIR` | Where the embedded database lives. |
| `HEDERA_NETWORKS` | Networks for `start`, default `testnet,mainnet`. |
| `INDEXED_SINCE` | Unix seconds a new facilitator is indexed from, default `1796317200`. |

## Tables

| Table | Key | Holds |
|---|---|---|
| `facilitators` | `network, fee_payer` | `indexed_since` and `scanned_through` (the scan boundary) |
| `transactions` | `network, consensus_ts` | every listed record, raw, with `status`: `payment`, `not_success`, `not_fee_payer` or `quarantined` |
| `payments` | `network, consensus_ts, leg` | payer, payee, asset, `amount_raw` (integer string), `is_approval` |
| `accounts` | `network, account_id` | creation time, creator, initial funder, confidence; one row per payer, payee and ancestor |

Tables are created on start. Every write is an upsert, so reading a range again
changes nothing. Each page is stored in one database transaction together with the
boundary it proves; a completed scan sets the boundary to the horizon even when it
found nothing. The watermark for a network is the oldest boundary across its
facilitators (`watermark()` in `src/store.ts`).

## Not done yet

- The hourly poll of each facilitator's `/supported` endpoint.
- USD values and the HBAR rate.
- Indicators R2 to R5 (R6, payer clusters, is computed).
