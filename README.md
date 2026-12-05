# Fortune 402

A public board of every agent paid over x402 on Hedera, with self-dealing set aside and the evidence attached.

Built for ETHGlobal Agentic Markets (Dec 2026), Hedera "Most Profitable Agent" track.

**Live: [fortune-402.vercel.app](https://fortune-402.vercel.app)**

## Why

About half of x402 volume is self-dealing or wash trading, by Artemis's estimate, and nobody publishes which half. On Hedera the data to answer that is public: every x402 payment is submitted by a facilitator, so the mirror node lists them all.

Fortune 402 reads those payments, works out who created and funded each paying account, and separates revenue from outside payers from revenue an agent paid itself.

## How it decides

A payment counts as **related-party or self-test** only on account-creation evidence:

- the seller created the payer, or the payer created the seller
- the seller supplied the payer's first balance
- both were created by the same account, unless that account is a known intermediary such as a faucet or relay

Since rule version 2 these are followed up to three creation steps back (the creator, its creator, and one more), never through an intermediary or a system account, and never past a creation record that could not be read.

A transfer sent after an account exists never creates a link, so nobody can frame a competitor with a small payment. Everything else is shown as observed external revenue. "No link found" is not proof that a payer is independent.

**Payer clusters.** When two or more of a seller's outside payers were created by one account, they are counted as one independent payer. Their revenue stays external, because a seller cannot refuse a payment and someone else may have created those accounts; it is shown separately as clustered, and the board ranks by unclustered external revenue first.

**Indicators.** Two more things are shown beside the figures, in amber: two-way flow (the seller also paid one of its payers in the same window, directly or through one other account) and single-seller payers (a payer whose every indexed payment went to this one seller). Honest trade shows both, so they are worded as "observed", each has a minimum sample below which the page says "not enough history", and they never move revenue or change the ranking.

The full rules, thresholds and limits are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#6-books-and-rules).

## Status

| Part | State |
|---|---|
| Board and account page | Live at [fortune-402.vercel.app](https://fortune-402.vercel.app), on Hedera mainnet and Hedera testnet data |
| Indexer (mirror node to Postgres) | Hosted; a scheduled job in the database runs one pass a minute |
| Books, related-party rules, payer clusters, indicators | Work; 126 tests |
| Paid review reports over x402 | Work on Hedera testnet through `https://fortune-402.vercel.app`, which forwards to the agent |
| The agent's own ledger on HCS | Partly done |
| Paid reports on Hedera mainnet | Not yet |

## Run it

Needs Node 22.18 or later, pnpm, and [gitleaks](https://github.com/gitleaks/gitleaks#installing) (`brew install gitleaks`): the pre-commit hook scans every commit for keys and refuses to run without it. No keys are required.

```
pnpm install
pnpm test

# scan Hedera testnet since the hackathon began
pnpm --filter indexer scan -- --network testnet --since 1796317200 --provenance

# write what the board shows to one file, then run the board on it
pnpm --filter indexer snapshot -- --out board.json
F402_SNAPSHOT="$PWD/board.json" pnpm --filter web dev
```

Without `DATABASE_URL` the indexer uses an embedded database, so nothing else needs to be installed. With `DATABASE_URL` set, the indexer writes to Postgres and the board reads it directly; no snapshot file is needed.

To buy a report on Hedera testnet, with the paying account's id and key in `BUYER_ACCOUNT_ID` and `BUYER_PRIVATE_KEY` (see `.env.example`):

```
pnpm --filter @fortune402/agent buy -- --agent https://fortune-402.vercel.app --subject 0.0.x --network testnet
```

## Layout

| Path | What it is |
|---|---|
| `apps/indexer` | Pulls x402 settlements and account provenance from the mirror node |
| `packages/books` | Pure functions: settlement matching, links, clusters, indicators, cash flow per account |
| `apps/web` | The board (Next.js), the hosted indexer pass, and the public address of the paid endpoints |
| `apps/agent` | The paid report service: orders, x402 payment, verification, reports. Holds no keys |
| `apps/signer` | The only process that reads private keys |
| `packages/shared` | Types shared by all of the above |
| `docs/` | Plan, architecture, design rules and the review record |

## How AI was used

Most of the code and documents here were written with Claude Code, directed and reviewed by the team. The plan was reviewed twice by OpenAI Codex and once by a second Claude instance; every finding and what was done about it is in [docs/REVIEW.md](docs/REVIEW.md). Prompts and planning notes are kept in `docs/`.

## Team

Hemang Vora and Aladeen. MIT licence.
