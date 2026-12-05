# Hackathon Submission Review (S8, first run, after M2)

Scored on Dec 5 against the Hedera judging criteria with the `validate-submission` skill, from
the repository at `main` (88a7f42) and the live site. The second run is due at M5.

## Project Summary

- **Name**: Fortune 402
- **Description**: A public board of every agent paid over x402 on Hedera, with related-party
  revenue set aside on account-creation evidence, plus a paid agent that sells reviews of one
  account and keeps its own books on HCS.
- **Tech Stack**: TypeScript, Next.js (board), Hono (agent, signer), Postgres or PGlite,
  `@hiero-ledger/sdk`, `@x402/core` and `@x402/hedera`, Vercel.
- **Hedera Services Used**: HCS (two topics with a separate submit key: report fingerprints
  and the agent's ledger), HBAR transfers (x402 settlement and refunds), account creation for
  the agent, the mirror node throughout.

## Scorecard

| Section     | Score    | Weight | Weighted | Key Finding |
| ----------- | -------- | ------ | -------- | ----------- |
| Innovation  | 4/5      | 10%    | 2.8      | An independent revenue check for x402 agents is new on Hedera and elsewhere |
| Feasibility | 3/5      | 10%    | 2.1      | Real, cited problem that needs a public ledger; no business model canvas |
| Execution   | 4/5      | 20%    | 5.6      | Live board and working paid flow, about 340 tests, thorough docs; CI runs no tests |
| Integration | 4/5      | 15%    | 4.2      | HCS used as the agent's own public, reconciled books; Blocky402 facilitator |
| Validation  | 1/5      | 15%    | 1.1      | No outside user yet: every payment came from an account related to us |
| Success     | 2/5      | 20%    | 2.8      | Each sale makes a few transactions; network impact is not stated anywhere |
| Pitch       | 3/5      | 10%    | 2.1      | Clear README with a cited figure; no demo script, deck or board metrics |
| **Total**   | **21/35**|        | **20.7** |             |

**Estimated Final Grade: 59%**

## Detailed Findings

### Innovation - 4/5

**Evidence**: The README frames a gap nobody fills ("about half of x402 volume is self-dealing
… nobody publishes which half") and answers it with creation-evidence rules, payer clusters and
display-only indicators. The paid agent is itself a seller on the board it publishes.
**Gaps**: The README does not say how the board could plug into other platforms (facilitators,
agent directories, `bazaar` listings).
**Quick Wins**: One paragraph on who would consume the board and lookup API: facilitators,
marketplaces, judges, other agents (A13 already serves agents).

### Feasibility - 3/5

**Evidence**: The data exists only because Hedera publishes every facilitator-submitted payment;
this could not be done from a closed Web2 payment processor. Price per report is reasoned in
PLAN.md (2 HBAR, three times the worst-case cost).
**Gaps**: No Lean or Business Model Canvas. Who pays, and why, is spread across PLAN.md.
**Quick Wins**: Add a one-page canvas to `docs/` (customer segments: agent sellers proving
revenue, buyers checking a seller, judges; revenue: paid reports and lookups).

### Execution - 4/5

**Evidence**: Live board on Hedera mainnet and testnet data; paid reports, lookups, refunds and
the HCS ledger work on testnet. Crash tests around every outside call. About 340 tests across
books (140), signer (73), indexer (33) and agent (95). ARCHITECTURE, DESIGN, six diagrams and
an external review record (REVIEW.md, two Codex reviews).
**Gaps**: CI only scans for secrets; tests and typecheck run only on laptops. A10 (paid input)
and paid reports on mainnet are not done. The README status still says the ledger is "partly
done". No written post-hackathon plan or go-to-market.
**Quick Wins**: A CI job running `pnpm test` and `pnpm typecheck` (quick). A short "After the
hackathon" section with the roadmap and the first customers to approach (quick).

### Integration - 4/5

**Evidence**: Payment is native x402 through Blocky402, an ecosystem facilitator, and only the
direct `cryptoTransfer` method is accepted. HCS carries a fingerprint of every public report and
every entry of the agent's own books, under a separate submit key; the agent reads its account
back from the mirror node and reconciles the books to the balance at a cutoff. Refunds are
HBAR transfers from a separate signer process.
**Gaps**: No HTS, smart contracts or scheduled transactions; no wallet integration on the board.
**Quick Wins**: Present the HCS books as the creative part: an agent whose profit and loss
anyone can recompute from the public record. Mention Blocky402 by name in the README.

### Validation - 1/5

**Evidence**: The plan names the feedback channel (S2, the ETHGlobal Discord) and an expert
question (S3), and the reviews in REVIEW.md are recorded. But the live books show that every
payment so far came from `0.0.11741733`, which the agent's own rules mark as related.
**Gaps**: No outside user, buyer, survey or quote.
**Quick Wins**: One outside team paying for a report (Clar: "First paid report from an outside
buyer"); three Discord replies saved to `docs/VALIDATION.md`; Jake Hall's answer to S3.

### Success - 2/5

**Evidence**: Every sale is at least one x402 settlement, one HCS report message and several
ledger messages; buyers need a Hedera account; the board exposes Hedera's x402 market to anyone
looking at agent revenue.
**Gaps**: None of this is measured or written down. Mainnet paid reports are not live.
**Quick Wins**: Put live numbers on the board or README: sellers and payers indexed, payments
read, HCS messages published. State the transactions per report.

### Pitch - 3/5

**Evidence**: README states the problem with a cited source, the rules in plain words, a status
table and how to run and buy.
**Gaps**: No demo script, deck or video in the repo; no traction figures.
**Quick Wins**: A two-minute demo script in `docs/` that follows one paid report from quote to
HCS fingerprint, and the board's own numbers on the first slide.

## Top 5 Improvements (Ranked by Score Impact)

1. **One outside paying customer and saved feedback** - Validation (15%). From 1 to 3 is +2.1.
2. **Network impact in numbers, and mainnet reports (A12)** - Success (20%). From 2 to 3 is +1.4.
3. **"After the hackathon" section with roadmap and go-to-market, CI running tests** - Execution
   (20%). Secures the 4 and is the path to 5 (+1.4).
4. **Business model canvas** - Feasibility (10%). From 3 to 4 is +0.7.
5. **Demo script and metrics in the pitch** - Pitch (10%). From 3 to 4 is +0.7.

## Hedera Integration Depth Analysis

- **Services detected**: HCS (`TopicCreateTransaction` and `TopicMessageSubmitTransaction` in
  `apps/signer/src/hedera.ts`), HBAR transfers (`TransferTransaction`, refunds and paid inputs),
  x402 settlement through `@x402/hedera`, the mirror node (indexer, verification, reconciliation).
- **Ecosystem integrations**: Blocky402 facilitator (testnet and mainnet), x402 protocol.
- **Creative usage**: The agent's books are published entry by entry on HCS and reconciled to its
  balance, so its profit is checkable by anyone, the same standard the board applies to others.
- **Recommendation**: Finish A10 so the books show the agent paying another agent, and list the
  service in Blocky402's `bazaar` (A14) for discovery.

## Prioritized Action Items

| # | Action | Criterion | Effort | Potential gain |
|---|--------|-----------|--------|----------------|
| 1 | First outside buyer, feedback in `docs/VALIDATION.md` | Validation | Moderate | +2.1 |
| 2 | Board and HCS numbers in the README | Success, Pitch | Quick | +0.7 to +1.4 |
| 3 | CI job for tests and typecheck | Execution | Quick | protects 4/5 |
| 4 | "After the hackathon": roadmap and go-to-market | Execution, Pitch | Quick | +0.7 |
| 5 | Business model canvas | Feasibility | Quick | +0.7 |
| 6 | A10 paid input from another team | Integration, Validation | Moderate | +0.5 |
| 7 | Mainnet paid reports (A12) | Success | Significant | +0.7 |
