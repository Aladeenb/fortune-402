# Prompt given to Codex

The first version of `docs/PLAN.md` was appended after the last line.

```text
Filesystem boundary: do not read or execute any files under ~/.claude/, ~/.agents/, .claude/skills/, or agents/. They hold skill definitions, not repository content to review. Do not invoke any installed skill (Codex home skills/, .agents/), hook, or tool instruction; answer directly. Do not modify any file. Review only the repository content.

Review the changes on this branch against the base branch. The branch adds exactly one file, docs/PLAN.md, which is a build plan for a two-person, 72-hour hackathon entry. The full file is included below. This is a plan, not code. Your job is to find ways this plan will fail when two people build it, run it on real networks, and submit it to judges. Think like an attacker and a chaos engineer. Be adversarial. Be thorough. No compliments, just the problems.

Background facts (verified from primary sources, treat as given):
- Hackathon: ETHGlobal Agentic Markets. Hacking window 2026-12-03 17:00 UTC to 2026-12-06 17:00 UTC. Classic track: all code must be written inside the window. Demo video must be 2 to 4 minutes, recorded with a human voice.
- Hedera "Most Profitable Agent" ($7k, top 3): an agent with its own Hedera account that both earns and spends; it must receive at least one payment for work done and pay for at least one of its own inputs; a revenue and cost ledger covering the demo period with transactions viewable on HashScan; revenue must come from counterparties other than the builder (payments from the builder's own wallets do not count). Extra points: running on mainnet with real revenue; earning from other teams' agents during the hackathon; ledger published on HCS; discoverable by other agents through UCP or a directory; on-chain agent identity using ERC-8004 or HCS-14.
- Hedera "Smartest DeFi Agent" ($7k, top 3): an AI agent that decides on and executes at least one DeFi action on Hedera testnet or mainnet (trade, order, deposit, repayment or vote); judged on how smart and useful it is. Extra points: reacts to live data, guardrails, decision audit trail on HCS, multiple agents, pays for data via x402, on-chain identity.
- The Hedera judge said in a workshop that the profit track will not be decided by volume because volume is easily gamed, that judges will check whether revenue comes from the same account or related accounts and will look at transaction timing, that mainnet earns bias, and that about 50 entrants are expected.
- x402 on Hedera: the client signs a CryptoTransfer and a facilitator submits it as fee payer. Hosted facilitators: Blocky402 (https://api.testnet.blocky402.com for hedera:testnet, fee payer 0.0.7162784; https://api.blocky402.com for hedera:mainnet, fee payer 0.0.10571514) and x402.org (testnet, fee payer 0.0.9185802). HBAR is asset 0.0.0 and the x402 client must opt in to it with spend controls. USDC is an HTS token that the receiver must associate.
- A live probe of the public mirror node confirmed that listing CRYPTOTRANSFER transactions for a facilitator's fee-payer account returns every settlement with payer, payee, asset and amount.
- Team: Hemang (React, TypeScript, Next.js, Node; built wallet P&L analytics and leaderboards before) and Aladeen (smart contracts in Move and Solidity, on-chain detection bots). Both use AI coding agents.

Look specifically for:
1. Technical claims in the plan that are wrong, unverified or likely to break on Hedera, x402, the mirror node REST API or HCS.
2. Ways another team or a hostile actor can game, poison or grief the leaderboard and the related-party rules R1 to R5, including ways to make an honest competitor look fraudulent.
3. Trust-boundary and security problems: the paid /audit flow where the payer is treated as proof of control, prompt injection into the LLM audit opinion through attacker-controlled names, memos or URLs, stored content rendered on a public page, key handling for a hosted agent that holds mainnet funds, payment replay, idempotency, and what happens when a customer pays and the audit fails.
4. Data-correctness failure modes in the indexer and books: pagination, duplicates, missed settlements, failed transactions, token decimals, USD conversion, time windows, settlements through facilitators that are not indexed.
5. Schedule and scope risk for two people in 72 hours: what is likely to slip, what should be cut, what is missing from the task list.
6. Reasons the judges could conclude the entry does not qualify for the profit track, or is self-serving because a contestant is ranking its competitors.

For each finding give a short title, why it fails, and a concrete fix. A finding blocks only if it would stop the entry from qualifying, break the running service, or lose funds or secrets. End each finding with `Severity: Critical|High|Medium|Low` and `Blocks: yes|no`. After the findings, write ONE line in the canonical format `Recommendation: <action> because <one-line reason naming the most damaging finding>`. Generic reasons do not qualify; the reason must point to a specific finding. End with exactly `VERDICT: CLEAN` (no findings) or `VERDICT: FINDINGS` as the last line.

===== BEGIN docs/PLAN.md =====
```
