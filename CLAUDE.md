# Fortune 402

Read `docs/PLAN.md` and `docs/ARCHITECTURE.md` before changing anything. Task codes (H1, A4, S5) match the plan and the Clarus board.

## Layout

- `apps/indexer`: pulls x402 settlements from the Hedera mirror node into Postgres
- `apps/web`: Next.js board (no keys, read-only database access)
- `apps/agent`, `apps/signer`: the paid report service and its key holder
- `packages/books`: pure functions for cash flow, hard links and indicators
- `packages/shared`: types shared by all of the above

## Rules

- Amounts are integer strings in the smallest unit. No floats.
- Key database rows on `(network, consensus_ts)`, never on a transaction id.
- A settlement counts only when it is `SUCCESS` and the facilitator paid for it.
- Never commit keys or `.env` files. Never log a key.
- Small commits. Each commit is one logical change.
- Hedera wording: a distributed ledger, not a blockchain; "HBAR" uppercase and singular; "Hedera mainnet", "Hedera testnet".
- New JavaScript code imports the Hedera SDK from `@hiero-ledger/sdk`.
- UI and motion follow `docs/DESIGN.md`.

## Commands

```
pnpm install
pnpm test
pnpm typecheck
```
