# Fortune 402: review record

This file records how the plan was reviewed, what the reviewers found, what people online say about the problem, and what changed as a result.

## How the plan was written and reviewed

| Step | Tool | Notes |
|---|---|---|
| Research and first plan | Claude Code (Claude Fable 5.2), directed by Hemang | Read the ETHGlobal prize and rules pages, the Hedera workshop transcript and the Hedera x402 docs; ran read-only queries against the public mirror node |
| Outside review 1 | Codex CLI 0.153.1, model `gpt-6-astra`, high effort, read-only | Prompt in [reviews/codex-prompt.md](reviews/codex-prompt.md); full output in [reviews/codex-review.md](reviews/codex-review.md) |
| Outside review 2 | A second Claude instance with a fresh context | Same brief; it also ran its own mirror-node queries |
| Outside review 3 | Codex again, on the rewritten plan and architecture | Full output in [reviews/codex-review-2.md](reviews/codex-review-2.md) |
| Online sentiment | Web search, then the primary articles | Sources at the end of this file |
| Rewrite | Claude Code | PLAN.md and ARCHITECTURE.md were rewritten around the findings |

Nothing here has been checked by Hemang or Aladeen yet. PLAN.md section 15 lists the decisions the plan made that either of them can overturn.

## Review 1: Codex (34 findings)

Verdict: findings, with the recommendation to "revise and narrow the plan before implementation". Two were rated Critical (signing keys, fetching customer URLs). All 34 were accepted.

| # | Finding | Where it landed |
|---|---|---|
| 1 | A finished product can still have no qualifying revenue | Gate Q1 at hour 36; discovery before the product (PLAN 9, 10) |
| 2 | The paid input is not secured | A10 with a deadline; HCS fees are extra, not the whole case |
| 3 | The CPA's own ledger is weaker than its customers' pages | Ledger is P0 with capital, subsidy and refund kinds (A8, ARCH 10) |
| 4 | Hosting is optional but necessary | P0 (H8) |
| 5 | Payment is treated as identity | Purchaser and subject are separate; claim rules (ARCH 7, 8) |
| 6 | Payment is not bound to an order | Order model (ARCH 7) |
| 7 | No paid-job lifecycle, replay protection or recovery | States, row lock, resume, refund (A4) |
| 8 | "Keys only in env" does not protect a funded agent (Critical) | Signer boundary, caps, small balance (A9, ARCH 11) |
| 9 | Attacker-controlled text can dictate the opinion | Classification is deterministic; the LLM sees IDs and numbers only (ARCH 9) |
| 10 | Submitted URLs are an SSRF path (Critical) | Customer URLs are never fetched (ARCH 12) |
| 11 | Stored content on public pages | Text-only rendering, strict CSP (ARCH 12) |
| 12 | A tiny payment can trigger unbounded work | Limits (A11, ARCH 7) |
| 13 | Facilitator activity is not proof of a sale | "Observed" wording; delivery evidence only for our own orders (ARCH 5) |
| 14 | "Every agent" does not match what is indexed | Coverage registry; "not indexed" instead of zero (ARCH 5, H10) |
| 15 | One transaction is not one payment row | Raw records kept; legs normalized; ambiguous ones quarantined (ARCH 5) |
| 16 | No durable paging or deduplication | Cursor committed with data, overlap, key on consensus timestamp (H1) |
| 17 | Failed transactions can become sales | Successful records only (H1) |
| 18 | Units and valuation are undefined | Integer amounts, token IDs, versioned rate, testnet separate (ARCH 4, H3) |
| 19 | Transfers are confused with profit | The board shows cash flow; unclassified movements are listed as such (ARCH 6) |
| 20 | Windows and snapshots are not reproducible | Explicit window, watermark and versions on every report (ARCH 4, 10) |
| 21 | Creator and funder lookup is not trivial | Provenance with confidence; the creation-transaction path was checked live (H2, ARCH 3) |
| 22 | R1 can be weaponized with unsolicited funding | Hard links come only from account creation (ARCH 6) |
| 23 | The common-funder exception is too broad and too narrow | Intermediaries are "inconclusive" (ARCH 6) |
| 24 | R2, R3 and R5 describe normal customers | Indicators only (ARCH 6, H9) |
| 25 | The rules are easy to evade | Limits stated; "no link found" is the label (ARCH 6) |
| 26 | Honest two-way trade looks like a round trip | R4 is an indicator; the CPA does not buy from customers |
| 27 | The operator can deny competitors revenue | Operator payments still count; the CPA is unranked; rules are versioned |
| 28 | "Certified" and "clean" overstate the evidence | "Limited-scope review"; no badge; payment never changes rank |
| 29 | HCS is a destination, not a protocol | Message schema, submit key, supersede records (ARCH 10) |
| 30 | The x402 acceptance test is too thin | One network and asset first; findings recorded by A3 |
| 31 | The shared interface omits fields | Data model and order model rewritten (ARCH 4, 7) |
| 32 | The stretch gate opens before qualification | Stretch needs Q1 and M3; stretch list reduced |
| 33 | The Smartest track has no qualifying action | Track dropped |
| 34 | Validation misses the failure modes that matter | Fixtures and a deployed rehearsal (ARCH 14, S7) |

## Review 2: second reviewer (18 findings, with live queries)

Verdict: revise before merge. One finding was rated Critical (the selling window was too short).

| # | Finding | Where it landed |
|---|---|---|
| 1 | Qualification depends on a sale inside a 4-hour window (Critical) | Paid report buyable at M2 on day 1; lookup endpoint A13; fallback list in S5. The lookup is P1, not P0 as suggested. |
| 2 | No spend, rate or size limits; testnet payments are free to send and cost money to serve | A11 is P0; price follows revenue, not balance |
| 3 | Hot keys in a public repo with no enforcement | `.gitignore` added with this plan; scanner and push protection in A1; separate keys in A2 |
| 4 | Honest traffic already trips R2, R3 and R5 | Indicators only; "not enough history" label. Not adopted: letting a team mark its own test payers. |
| 5 | A hostile team can frame a competitor for free | Creation-only links; indicators describe the payer; unsolicited inbound is not revenue |
| 6 | Rank can be inflated without tripping any rule | "No link found" label; testnet in HBAR. Not adopted for v1: ranking on positive evidence only. |
| 7 | The CPA's sample purchases create the round trip it detects | The CPA never buys from a customer |
| 8 | The fee-payer listing is not a list of settlements | Filter on success and on who paid; key on consensus timestamp; paging rule; new done-when for H1. Confirmed by our own probe. |
| 9 | Caller-controlled text reaches the opinion, HCS and a public page | Same fix as Codex 9 to 11; the LLM has no tools |
| 10 | Settlement order, replay and idempotency are undefined | Settle first, then an asynchronous job; `202` with a status URL; row lock |
| 11 | Payment proves control of an account only; third-party reports are contradictory | Policy table in ARCH 7: public when self-purchased, private otherwise |
| 12 | The ledger omits the largest cost; unit margin may be negative | Measured inference cost is a ledger entry; seed is capital; price set from measurement. How inference is paid is still open (PLAN 15, question 2). |
| 13 | One person carries most of P0; hosting is P1 | README and form moved; hosting P0; decisions forced at M0 (S11) |
| 14 | HCS topics: no submit key, oversized messages, no reconciliation | Separate submit key; compact messages; reconciliation |
| 15 | Arbitrary tokens settle through the facilitator | Value HBAR and USDC by token ID only |
| 16 | A contestant ranks its competitors; the example account's owner is unknown | Neutral wording; dispute link; CPA unranked; the account ID was removed from these docs |
| 17 | Scope to cut and tasks with no owner | Cut list; buyer script, intermediary list, dispute link, alerts and video script added |
| 18 | "Every agent" is not what the indexer covers | Coverage page; hourly `/supported` poll; one unlisted fee-paying account to check in H1 |

The first commit on this branch still contains the example account's ID. It is public ledger data, but we should not point at it again.

## Review 3: Codex, second pass on the rewritten documents (11 findings)

Verdict: findings, 7 of them blocking. All were accepted and fixed in the documents. **These fixes have not been reviewed again.**

| # | Finding | Where it landed |
|---|---|---|
| 1 | An idle facilitator freezes the watermark, so recent reports never build | The scan boundary advances on every completed scan, even an empty one (ARCH 5) |
| 2 | Recovery strands orders in `PAYING` and `REFUND_DUE`; a refund could go out twice | Payment and refund transaction IDs are stored before sending; a reconciler resolves both states (ARCH 7) |
| 3 | A signer library in the agent process is not a boundary | The signer is a separate process that checks each refund against the mirror node (ARCH 11), with an honest fallback if there is no time |
| 4 | Payment verification could pick the wrong record or debit | One settlement matcher shared by the indexer and the verifier (ARCH 8) |
| 5 | The ledger cannot reconcile; fee entries recurse | On-ledger and off-ledger kinds are separate; hourly fee entries; reconciliation per asset at a cutoff (ARCH 10) |
| 6 | Free testnet traffic can occupy the workers | No future windows, bounded queue, separate mainnet workers (ARCH 7) |
| 7 | Booking inference as a subsidy does not meet the paid-input rule | Stated in PLAN 6 and 15; option (c) no longer counts |
| 8 | The timeline put launch prerequisites after launch and overlapped work | Timeline rebuilt around the paid slice; M2 scope spelled out (PLAN 9) |
| 9 | The repeat-order shortcut could hand a private report to another caller | Only public reports are reused; private ones need the order secret (ARCH 7) |
| 10 | An allowance payment could trigger public publication without consent | Public only when the subject's own key signed the payment (ARCH 7) |
| 11 | Creating six accounts switched off the sibling rule | Intermediaries come from a list with evidence, never from a count (ARCH 6) |

## Where the first two reviews agree

Codex's first pass and the second reviewer both said, independently: qualification is the main risk; the LLM must not decide anything; soft signals must not be verdicts; the agent's own books and the key handling were too weak; and the stretch work should be cut. Those five drove the rewrite.

## Checks we ran ourselves

| Check | Result |
|---|---|
| Mainnet history of Blocky402's fee payer | 82 records: 66 successful and paid by the facilitator, 8 failed, 8 sent to the fee payer by others. 10 payees, 15 payers, about 170 days. |
| First two hours of the hackathon on testnet | 80 successful settlements, 20 payees, 19 payers |
| One executor-settled payment on testnet | Three records under one transaction ID; the transfer is a child record with `is_approval: true` |
| Creation transaction of a payer in a suspected test loop | Created by the seller and funded with 20 HBAR in the same transaction |
| Paging | 41 of 44 pages were empty and still had a `next` link |

## What people say online

**The x402 numbers are not trusted.**

- Artemis: about half of x402 transactions are artificial, from self-dealing (one wallet is buyer and seller) and wash trading (seller funds cycle back). Its analyst called the agent payments boom "largely a mirage". Real daily volume is put near $28,000. [Forkast](https://forkast.news/half-of-x402s-transaction-volume-is-artificial-the-infrastructure-layer-keeps-building-anyway/)
- The same article: "There is no public audit to determine what fraction of this activity constitutes" real buyer-to-seller commerce.
- A Visa and Artemis analysis put adjusted x402 volume at roughly $19 million once wash trading and self-dealing are removed. [Startup Fortune](https://startupfortune.com/ai-agents-have-moved-over-200-million-payments-on-x402-but-half-may-be-fake/)
- Other coverage reports that most agent payments are worth under a cent and that value fell while counts rose. We did not read those primary reports. [BeInCrypto](https://beincrypto.com/uncomfortable-truth-ai-agent-payments-2026/), [Yahoo Finance](https://finance.yahoo.com/technology/ai/articles/ai-agent-economy-really-booming-104745992.html)

**On-chain agent reputation is easy to fake.**

- An empirical study of ERC-8004 concludes that the registry "as currently deployed, cannot function as a trust signal: values are not commensurable, feedback records are rarely grounded in verifiable interactions, and reputation can be manipulated at minimal cost". [arXiv 2606.26028](https://arxiv.org/abs/2606.26028)

**What this means for us.**

- The complaint is real and current, and nobody has answered it for Hedera. That supports the board.
- The same sources are a warning: a tool that claims to certify "real" revenue will be judged against that scepticism. That supports the neutral wording and the stated limits.
- A reputation signal grounded in settled payments, with the evidence attached, is a stronger position than ratings.

**Gap.** We found no independent developer sentiment about x402 on Hedera specifically. The results were Hedera's own posts and hackathon repos. The best source of that sentiment is the Discord channel (S2, S3).

## Still open for a human

- Ask the Hedera judge whether HCS fees count as a paid input, and what would make the board useful to him (S3).
- Decide how the CPA pays for inference (PLAN 15, question 2).
- Decide whether to rank on positive evidence only (second reviewer, finding 6).
