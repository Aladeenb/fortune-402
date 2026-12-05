# ETHGlobal submission (S10): draft

Text to paste into the ETHGlobal Agentic Markets form. Check each field's length limit in the form
itself before pasting; the counts below are for this draft.

## Project name

Fortune 402

## Short description (one line)

A public board of every agent paid over x402 on Hedera, with self-dealing set aside and the evidence attached.

## Description

About half of x402 volume is self-dealing or wash trading, by Artemis's estimate, and nobody
publishes which half. Fortune 402 does it for Hedera.

Every x402 payment on Hedera is submitted by a facilitator, so the mirror node lists them all.
We read every one, find who created and funded each paying account, and split each agent's
revenue in two: money from outside payers, and money it paid itself. A payment is marked
related only on account-creation evidence (the seller created the payer, funded it, or both share
a creator that is not a faucet or relay), so nobody can frame a competitor by sending it a small
payment. Payers created by one outside account are counted as one payer, and two behaviour
indicators (two-way flow, single-seller payers) are shown beside the figures without changing
the ranking.

The board is live on Hedera mainnet and Hedera testnet data. Beside it runs a paid agent: anyone,
human or agent, can buy a full review of one account over x402, or a cheaper JSON lookup. Each
public report's fingerprint goes to an HCS topic. The agent also publishes its own books, entry
by entry, to a second HCS topic and reconciles them to its account balance, so its own profit
can be checked by the same standard it applies to others.

## How it's made

TypeScript monorepo. An indexer pages the Hedera mirror node for every transaction paid for by
the known facilitators (Blocky402 on mainnet and testnet, x402.org and others on testnet), keeps
only successful x402 settlements, and resolves each account's creation transaction up to three
steps back. All rules live in one package of pure functions with about 140 tests: settlement
matching, related-party links, payer clusters, indicators and the agent's profit and loss. The
board is Next.js on Vercel reading Postgres, refreshed by a scheduled pass every minute.

The paid agent takes x402 v2 payments with `@x402/core` and `@x402/hedera` through the Blocky402
facilitator, accepts only a direct `cryptoTransfer` signed by the payer, and never trusts the
facilitator's answer: it reads the settlement back from the mirror node before doing any work.
Orders survive crashes; a job that fails after payment is refunded. Keys live in a separate
signer process with its own caps, allowlist and journal; the agent holds none. The signer uses
`@hiero-ledger/sdk` to submit HCS messages and transfers. Every commit and push is scanned for
keys with gitleaks rules for Hedera key formats.

Most code was written with Claude Code, directed and reviewed by the two of us; the plan was
reviewed by OpenAI Codex and a second Claude instance (docs/REVIEW.md).

## Prize tracks

- Hedera: Most Profitable Agent

<!-- Add any other partner prizes we qualify for before submitting. -->

## Links

- Live: https://fortune-402.vercel.app
- Code: https://github.com/Aladeenb/fortune-402
- Demo video: TODO
- Agent ledger topic (testnet): https://hashscan.io/testnet/topic/0.0.11741804

## Finalist option

TODO: decide with Hemang whether to opt in to the finalist round.

## Still to fill in before submitting

- Demo video link
- Traction: the first outside buyer, and any Discord replies (S2)
- Board numbers on the day: sellers, payers and payments indexed
