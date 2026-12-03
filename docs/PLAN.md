# Fortune 402: build plan and task split

ETHGlobal Agentic Markets, Dec 2026. Team: Hemang (@HemangVora), Aladeen (@Aladeenb).

This file is a planning artifact. ETHGlobal asks teams that build with AI-driven workflows to keep spec files, prompts and planning artifacts in the repo, so keep it here and keep it current.

## What we are building

1. **The board (free).** A live profit leaderboard of every agent that gets paid over x402 on Hedera, testnet and mainnet. Nobody opts in: the data is public.
2. **The CPA agent (paid).** "Certified Public Agent": an agent with its own Hedera account that sells certified audits over x402. It sorts an account's transfers into external revenue, related-party revenue and costs, writes an audit opinion, and publishes the result on HCS. It pays for its own inputs and publishes its own books.

Target prizes: Hedera Most Profitable Agent (primary). Hedera Smartest DeFi Agent and ENS are stretches behind a gate (see Milestones).

## Clock

| Event | UTC | Shanghai |
|---|---|---|
| Hacking started | Dec 3 17:00 | Dec 4 01:00 |
| ENSv2 workshop (live, youtube.com/live/r5LvGGjNU3w) | Dec 4 15:00 | Dec 4 23:00 |
| Project Feedback Session (ETHGlobal) | Dec 4 18:00 | Dec 5 02:00 |
| **Our submit target** | **Dec 6 11:00** | **Dec 6 19:00** |
| Hard deadline | Dec 6 17:00 | Dec 7 01:00 |
| Finalist live judging | Dec 7 17:00 | Dec 8 01:00 |

## What the Hedera judge said (workshop, Jake Hall, youtu.be/gzg_HugeUF4)

| Time | What he said | What it means for us |
|---|---|---|
| 18:39 | Most Profitable will not go to the highest volume, because volume can be easily gamed. Judges will check whether revenue is "all coming from the same account or accounts which are related". | This is the check our product automates. Build related-party detection first and make it the centre of the demo. |
| 20:11 | They can look at "the times of transactions" and "the relationships of accounts". | Those are two of our detection rules (R1, R3 below). |
| 19:04 | "A rubbish business case" that makes a lot of money "indicates that it's been gamed". | The audit opinion must explain why the revenue is real, not only count it. |
| 19:51, 21:30 | Mainnet is "harder to game", is "a good signal to the judges", and "there will certainly be bias towards that". | Mainnet from day 2. Zero x402 payments settled on Blocky402 mainnet in the first 85 minutes of the hackathon. |
| 26:28 | About 50 entrants, maybe more. The winner will "very likely" have an agent that generates real revenue. | We need real external payers, not a demo loop. |
| 22:45 | Smartest track: novelty. Not a reskin or a port. "This can only be done because of AI and agentic reasoning." | Pitch the audit opinion as the agentic part. |
| 24:32 | Entries do not have to be DeFi, and infrastructure for agents is fine, as long as an agent is in the demo. | The written Smartest rules still require one DeFi action. Ask him which governs (S3). |

From the written prize rules, not the workshop: extra points for earning from other teams' agents, mainnet revenue, a ledger on HCS, being discoverable through UCP or a directory, and ERC-8004 or HCS-14 identity. Other teams are our customers, so outreach is on the critical path.

Tools he recommended, in order: Hedera Skills, Hedera Docs MCP, Scaffold HBAR, Hedera Harness. The skills repo has a hackathon PRD creator and a **submission validator** that checks what the judges look for. Every docs page has a Markdown version (add `.md` to the URL).

Setup commands:

```
/plugin marketplace add hedera-dev/hedera-skills      # Claude Code
/plugin install native-services-js                    # x402, HTS, HCS
/plugin install hackathon-helper                      # planning + submission validation
/plugin install agent-kit-plugin
npx skills add hedera-dev/hedera-skills               # any other coding agent
```

Docs MCP setup: https://docs.hedera.com/learn/getting-started/mcp-setup. Facilitators: `https://api.testnet.blocky402.com` (`hedera:testnet`) and `https://api.blocky402.com` (`hedera:mainnet`).

## Measured from the public mirror node

- Every x402 settlement has the facilitator as fee payer, so `GET /api/v1/transactions?account.id=<feePayer>&transactiontype=CRYPTOTRANSFER` lists all of them.
- Fee payers: Blocky402 testnet `0.0.7162784`, Blocky402 mainnet `0.0.10571514`, x402.org testnet `0.0.9185802`. Each facilitator's `/supported` endpoint returns its own.
- Dec 3, 17:00 to 18:25 UTC (first 85 minutes of the hackathon): 60 settlements, 16 payees, 15 payers on Blocky402 testnet. Mainnet: 0.
- Dec 1: 1,164 of the last 1,200 Blocky402 testnet settlements went to one account (`0.0.11334686`) from 4 payers. That is the pattern to flag.
- Dec 1: Blocky402 mainnet showed 82 settlements in about 173 days.

## Architecture

```
mirror node (testnet + mainnet)
      │  poll by facilitator fee payer
      ▼
apps/indexer ──► Postgres ◄── packages/books (P&L + related-party rules)
                    ▲                 │
                    │                 ▼
apps/agent (CPA) ───┘          apps/web (Next.js board)
  x402 paid /audit
  LLM audit opinion
  HCS ledger + certificates
```

Suggested layout: `apps/web`, `apps/indexer`, `apps/agent`, `packages/books`, `packages/shared` (types). The indexer and agent must run on a host, not on a laptop.

## Contract between the two halves

Agree this on the first call. After that, each half can be built without waiting for the other.

**Tables (Hemang writes, Aladeen reads)**

- `payments(network, tx_id, consensus_ts, facilitator, payer, payee, asset, amount_raw, amount_usd)`
- `accounts(network, account_id, created_ts, first_funder, label, claimed_name, repo_url, endpoint_url)`
- `books(network, account_id, window, external_rev_usd, related_rev_usd, cost_usd, net_usd, payer_count, flags_json)`

**Tables (Aladeen writes, Hemang reads)**

- `audits(network, account_id, cert_id, opinion, report_md, hcs_topic, hcs_seq, paid_tx_id, created_ts)`

**HTTP**

- `GET /api/board?network=&window=` and `GET /api/agent/:id` (web, free)
- `POST /audit` (agent, x402-paid). The payer account is the account being certified, so the payment is the proof of control. Body: `{name?, repo_url?, endpoint_url?}`. Returns the certificate JSON and the page URL.

**Opinions:** `clean`, `qualified`, `adverse` (the terms auditors use).

**Related-party rules (v1)**

- R1 Funding link: payer was funded or created by the seller, or both share a non-faucet funder.
- R2 Single-purpose payer: payer has paid only this seller and was created shortly before.
- R3 Timing: payments arrive at machine-regular intervals or in bursts.
- R4 Round trip: money goes seller → payer → seller.
- R5 Concentration: share of revenue from the top payer.

Each flag carries a reason code and the transaction IDs behind it, so a team can check it on HashScan.

## Tasks

P0 = needed to qualify. P1 = needed to place. P2 = stretch, only after gate G1.

### Hemang: data and board

| ID | P | Task | Done when |
|---|---|---|---|
| H1 | P0 | Indexer: backfill and tail the three fee payers on both networks into `payments` | Row counts match the mirror node for a sample hour |
| H2 | P0 | Funding lookup: creator and first funder per account into `accounts` | R1 has the data it needs |
| H3 | P0 | Books: external revenue, related revenue, costs, net, payer count per account and window | Numbers for 3 accounts match a hand check on HashScan |
| H4 | P0 | Rules R1 to R5 with reason codes | The 1,164-payment testnet account is flagged |
| H5 | P0 | Board page: rank, revenue split, payers, opinion badge, testnet/mainnet and "since hacking began" filters | Public URL loads on a phone |
| H6 | P0 | Agent page: income statement, counterparties with flags, ledger with HashScan links, "get certified" snippet | Linked from every board row |
| H7 | P1 | `/cpa` page: the CPA agent's own live books and HCS topic | Shows revenue and cost rows with links |
| H8 | P1 | Host the indexer and database; uptime check | Survives a laptop being closed |
| H9 | P0 | Demo video (3:00 to 3:45, own voice, 720p or better, recorded on a computer) | Uploaded to the ETHGlobal form without a rejection |
| H10 | P0 | Submission form: prizes, descriptions, finalist option | Submitted by the target time |

### Aladeen: agent and chain

| ID | P | Task | Done when |
|---|---|---|---|
| A1 | P0 | Repo setup: CLAUDE.md, Hedera Skills, Docs MCP, workspace layout, env template | Both of us can run `install` and `dev` |
| A2 | P0 | Hedera accounts for the CPA on testnet and mainnet (ECDSA keys), funded, USDC associated | Account IDs in the README; keys only in env |
| A3 | P0 | x402 paid endpoint through Blocky402, accepting HBAR and USDC | One settled testnet payment with a HashScan link |
| A4 | P0 | `/audit` flow: payer is the audited account, pull its history, call `packages/books`, LLM writes the opinion and report | Returns a certificate for a real third-party account |
| A5 | P0 | HCS: one topic for certificates, one for the CPA's own revenue and cost ledger | Messages visible on HashScan |
| A6 | P0 | The CPA pays for an input on chain (HCS fees, plus one x402 purchase from another team's service as an audit sample) | Cost row with a transaction ID in the ledger |
| A7 | P1 | Mainnet go-live of the paid endpoint | First mainnet settlement |
| A8 | P1 | Adaptive pricing: price and model tier change with balance; each decision logged to HCS | Two logged decisions with different outcomes |
| A9 | P1 | Identity and discovery: HCS-14 or ERC-8004 registration, plus a discovery document on the agent's domain | Another agent can find and pay it from the listing alone |
| A10 | P2 | Treasury action: swap part of HBAR revenue to USDC on SaucerSwap under a runway rule, with a spend cap | One swap on HashScan and its HCS decision record |
| A11 | P2 | ENS: Sepolia name, subnames for certified agents, agent and payment records | Names resolve; live demo link works |

### Shared

| ID | P | Owner | Task | Done when |
|---|---|---|---|---|
| S1 | P0 | Both | ETHGlobal dashboard: one creates the project, the other joins with the team token; answer check-ins | Both names on the project |
| S2 | P0 | Aladeen | Teaser in the Hedera channel of the ETHGlobal Discord in the first 6 hours | Posted |
| S3 | P0 | Aladeen | Ask Jake Hall what would make the board useful for judging, and whether the written DeFi-action rule applies to Smartest | Answer recorded here |
| S4 | P0 | Hemang | Post the live board link; show it at the Project Feedback Session | Posted; feedback noted |
| S5 | P0 | Both | Outreach to teams whose accounts are on the board, with a copy-paste client snippet | 5 teams contacted |
| S6 | P0 | Hemang | README: setup, architecture, economic model, AI usage notes, links to ledger and HCS topics | A stranger can run it |
| S7 | P1 | Aladeen | Run the Hedera submission validator skill and fix what it finds | Report saved in `docs/` |

## Milestones

| | UTC | Shanghai | Must be true |
|---|---|---|---|
| M0 | Dec 3 22:00 | Dec 4 06:00 | A1, A2, S1, S2 done; contract above agreed |
| M1 | Dec 4 06:00 | Dec 4 14:00 | H1 has data; A3 has one settled payment |
| M2 | Dec 4 17:00 | Dec 5 01:00 | Board is public (H5); S4 posted before the feedback session |
| M3 | Dec 5 05:00 | Dec 5 13:00 | Paid certified audit works end to end on testnet and mainnet (A4 to A7, H6) |
| **G1** | Dec 5 09:00 | Dec 5 17:00 | **Gate:** at least one outside team has paid and P0 is stable. If yes, start A10 then A11. If no, both of us do S5 and polish. |
| M4 | Dec 5 23:00 | Dec 6 07:00 | Feature freeze |
| M5 | Dec 6 07:00 | Dec 6 15:00 | Video and README done; validator run |
| M6 | Dec 6 11:00 | Dec 6 19:00 | **Submitted.** Fixes only after this. |

Keep the agent running through Dec 8. The brief says it should keep running without us topping it up.

## Rules we do not break

1. We never fund an account that pays the CPA, and we never pay it from our own wallets. The judges check funding links, and so does our own detector.
2. The CPA's sample purchases from other teams are labelled as audit samples and are not counted as that team's verified revenue.
3. Our own agent is ranked by the same rules as everyone else.
4. Fresh code only. Small, frequent commits from both of us. No single large commit.
5. AI usage is written down in the README: which tools, which parts.
6. Keys live in env files that are not committed.

## Risks

| Risk | What we do |
|---|---|
| No outside team pays | Outreach starts at hour 0 (S2 to S5). Price is tiny. Paying us also gives the buyer their required paid input and an HCS-published ledger. |
| Sellers using their own facilitator do not show up | `/audit` works from an account ID alone; add fee payers on request. |
| Testnet accounts all share the faucet as funder | Keep a list of faucet and portal accounts and treat them as neutral in R1. |
| HBAR is not a default x402 asset on the client | Accept USDC too, and publish a client snippet that enables HBAR. |
| Human-only steps slip (video, form) | H9, H10 and S6 have one owner and a target 6 hours before the deadline. |

## Questions for the call

1. Hosting: where do the indexer, database and agent run?
2. Which LLM provider does the CPA use, and can it pay for inference over x402?
3. Price per audit on testnet and on mainnet.
4. Who covers which hours, given our time zones?
5. Swap any task above that suits the other person better.
