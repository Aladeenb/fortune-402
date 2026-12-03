# Fortune 402: build plan

ETHGlobal Agentic Markets, Dec 2026. Team: Hemang (@HemangVora), Aladeen (@Aladeenb).

| | |
|---|---|
| Technical design | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Review record (Codex, a second reviewer, online sentiment) | [REVIEW.md](REVIEW.md) |
| Task status | [Issue #2: task tracker](https://github.com/Aladeenb/fortune-402/issues/2) |
| Diagram sources | [diagrams/](diagrams/) (`.mmd`, `.svg`, `.png`, `.excalidraw`) |

This is a planning artifact. ETHGlobal asks teams that build with AI-driven workflows to keep spec files, prompts and planning artifacts in the repo. How AI was used to write this plan is recorded in [REVIEW.md](REVIEW.md).

## 1. What we are building

**The board (free).** A public page listing every account paid over x402 on Hedera through the facilitators we index. For each account it shows observed revenue, sets aside revenue from related parties, and links every number to the transactions behind it.

**The review report (paid).** An agent pays once over x402 and gets a full cash-flow review of its Hedera account: receipts, payments, fees, related-party analysis, limits. The report is stored as JSON and its hash is published on HCS.

**The CPA agent.** "Certified Public Agent" is the agent that runs both. It has its own Hedera account, quotes and takes orders, builds and publishes reports, refunds failed jobs, pays for its inputs and keeps its own ledger on HCS.

Primary target: Hedera **Most Profitable Agent** ($7k, top 3). Nothing else is committed. Section 5 lists what is a stretch and what is cut.

![Board wireframe](images/wireframe-board.png)

![Account page wireframe](images/wireframe-account.png)

The wireframes use sample data. Their HTML is in [wireframes/](wireframes/).

## 2. Why this idea

**The judge described this problem.** From the Hedera workshop (Jake Hall, [youtu.be/gzg_HugeUF4](https://youtu.be/gzg_HugeUF4)):

| Time | What he said | What it means for us |
|---|---|---|
| 18:39 | The profit track will not go to the highest volume because volume can be easily gamed. Judges will check whether revenue is "all coming from the same account or accounts which are related". | This is the check the board automates. |
| 20:11 | They can look at "the times of transactions" and "the relationships of accounts". | Both are in our rules. |
| 19:04 | "A rubbish business case" that makes a lot of money "indicates that it's been gamed". | Our own business case has to be plain: a report other teams need. |
| 19:51, 21:30 | Mainnet is "harder to game", "a good signal to the judges", and "there will certainly be bias towards that". | Mainnet as soon as testnet works end to end. |
| 26:28 | About 50 entrants. The winner will "very likely" have an agent that generates real revenue. | One real outside customer early matters more than any feature. |
| 24:32 | Entries need not be DeFi, and infrastructure for agents is fine if an agent is in the demo. | The written Smartest rules still require a DeFi action, so we do not target that track. |

**The market has the same complaint.** Artemis estimates that about half of x402 transactions are self-dealing or wash trading, and a Visa and Artemis analysis put adjusted volume at about $19 million against hundreds of millions implied by raw counts. Forkast's write-up notes there is "no public audit" of what share is real commerce. A study of ERC-8004 found its reputation registry "cannot function as a trust signal" because feedback is rarely grounded in verifiable interactions. Sources are in [REVIEW.md](REVIEW.md).

**The data is public and small.** Every x402 settlement on Hedera has the facilitator as fee payer, so the mirror node lists them. In the first two hours of the hackathon the main testnet facilitator settled 80 payments to 20 payees. The main mainnet facilitator settled none in that time, and 66 in the 170 days before.

**The rules work on real data.** One testnet account received 100 of its last 100 payments from a payer it had created and funded itself, on a ten-minute timer. Details in ARCHITECTURE.md, section 6.

## 3. What changed after the reviews

Two adversarial reviews read the first version of this plan: Codex (34 findings) and a second reviewer that ran live queries against the mirror node (18 findings). They agreed on most points. The main changes:

1. **Qualify first.** One outside team paying for a delivered report is a gate at hour 36, ahead of every other feature. The first plan allowed reaching hour 40 without it.
2. **Build one thin slice end to end** (order, pay, report, HCS, ledger, hosted) before the board gets any polish. The paid report must be buyable at the feedback session on day 1.
3. **The CPA's own ledger, hosting and spend limits are P0.** They were P1 or missing.
4. **Hard links come only from account creation.** A later transfer never makes two accounts "related", so nobody can frame a competitor by sending it dust.
5. **Timing and concentration are indicators, not verdicts.** A sample of the first 96 minutes showed that most honest payers pay one payee and most busy payees have one payer.
6. **Reports are "limited-scope reviews".** No "clean" or "certified" badge. Buying a report never changes rank.
7. **The CPA is not ranked**, and it never buys from an account that has paid it.
8. **Orders bind payment to work.** A quote fixes subject, window, price and expiry; one settled payment pays for one order; a paid job resumes after a crash or refunds.
9. **A report is public only when the account itself paid for it.** A report bought about someone else stays private to the buyer and is not published on HCS.
10. **The LLM writes a note and decides nothing.** It sees account IDs and numbers only, and has no tools.
11. **A signer in its own process** with allowlists and caps, a small operating balance, and secret scanning before any key exists.
12. **The indexer filters harder.** The fee-payer listing also contains failed attempts and transfers anyone sent to the fee payer; a settlement must be successful and paid for by the facilitator.
13. **Testnet is shown in HBAR, mainnet in USD.** They are never combined.
14. **Work was rebalanced.** The README and the submission form moved from Hemang to Aladeen; indicators moved out of the first public release.
15. **Cut:** the Smartest DeFi track, the treasury swap and ENS.

One correction to numbers quoted earlier: the mainnet facilitator's history is 66 successful settlements, not 82. The other 16 records were failed attempts and transfers sent to the fee payer.

**Second Codex pass.** Codex then read the rewritten plan and architecture and found 11 further problems, 7 of them blocking. They are fixed in ARCHITECTURE.md: an idle facilitator no longer freezes the watermark; payments and refunds store their transaction IDs before they are sent, so a crash cannot strand or repeat them; the signer is a separate process; the payment verifier and the indexer share one settlement matcher; the ledger reconciles per asset at a cutoff; orders for future windows are refused and the queue is bounded; a private report is never returned to another caller; a report is public only when the subject's own key signed the payment; intermediaries come from a list, not a count; and the timeline no longer schedules launch prerequisites after launch. These fixes have not been reviewed again.

## 4. Clock

| Event | UTC | Shanghai |
|---|---|---|
| Hacking started | Dec 3 17:00 | Dec 4 01:00 |
| ENSv2 workshop (youtube.com/live/r5LvGGjNU3w) | Dec 4 15:00 | Dec 4 23:00 |
| Project Feedback Session (ETHGlobal) | Dec 4 18:00 | Dec 5 02:00 |
| **Our submit target** | **Dec 6 11:00** | **Dec 6 19:00** |
| Hard deadline | Dec 6 17:00 | Dec 7 01:00 |
| Finalist live judging | Dec 7 17:00 | Dec 8 01:00 |

## 5. Scope

| In (P0 and P1) | Stretch, only after gate G1 | Cut |
|---|---|---|
| Indexer for four facilitators, both networks | Identity (HCS-14 or ERC-8004) and discovery, starting with the facilitator's `bazaar` listing | Smartest DeFi track |
| Cash-flow books, hard links, indicators | Price that changes with settled revenue | Treasury swap on SaucerSwap |
| Board, account page, report page, CPA books page | USDC as a second payment asset | ENS registry |
| Orders, x402 payment in HBAR, verification, refunds, limits | | Lending / credit desk |
| Report builder with bounded LLM note | | Uniswap and Tachi prizes |
| HCS report topic and ledger topic | | |
| Buyer script | | |
| Mainnet endpoint; paid lookup endpoint | | |

## 6. Does it qualify? (Most Profitable Agent)

| Requirement | Our evidence | Tasks |
|---|---|---|
| An agent with its own Hedera account that earns and spends | CPA account on testnet and mainnet; ledger | A2, A8 |
| Receives at least one payment for work done | A paid order from another team: order row, report, HashScan link | A4 to A7, S2, S5 |
| Pays for at least one of its own inputs | HCS fees, plus one input the CPA account itself pays for and uses in a report (open question 2). A cost we pay ourselves and book as a subsidy does not meet this. | A7, A10 |
| Revenue and cost ledger for the demo period, viewable on HashScan | `/cpa` page and the HCS ledger topic, reconciled against the account balance | A8, H7 |
| Revenue from counterparties other than the builder | Purchasers we did not create or fund; our own rules applied to our own account; the seed booked once as capital | Rule 1, A8 |
| README with setup, architecture and economic model | README and these docs | S6 |
| Demo video | 2 to 4 minutes for ETHGlobal's uploader | H12 |

Extra points we go for: mainnet revenue (A12), earning from other teams (S5), ledger on HCS (A8). Identity and discovery are stretch (A14).

## 7. Build order

1. **Decisions (S11).** Host, LLM provider, price, hours. Before any code.
2. **Skeleton, hosted, with key hygiene.** Web, agent, indexer and database deployed and reachable.
3. **One payment.** The buyer script pays the agent on testnet through Blocky402.
4. **One report.** Order, pay, deterministic books for the subject, stored report, HCS hash, ledger entry.
5. **Board v0.** One table per network from the indexer, hard links only, with coverage and watermark.
6. **First outside customer.** Then mainnet.
7. **Hardening.** Restart recovery, refunds, hostile-input fixtures, rehearsal. Indicators and methodology pages.
8. Stretch, if the gate opens.

## 8. Tasks

P0 = needed to qualify. P1 = needed to place. P2 = stretch after G1. Task IDs changed from the first version of this plan.

### Hemang: data and board

| ID | P | Task | Done when |
|---|---|---|---|
| H1 | P0 | Indexer: durable backfill and tail for the four fee payers; raw records kept; a settlement is successful and paid for by the facilitator; child records handled; `next` followed through empty pages; the scan boundary advances even when a scan finds nothing | Restart mid-backfill loses and duplicates nothing; three payees match a hand check that includes a failed record and a transfer sent to the fee payer |
| H2 | P0 | Account provenance: creation time, creator, initial funder, confidence; intermediary list with evidence per entry | The known testnet example resolves to "created and funded by seller"; two portal-created accounts resolve to "inconclusive" |
| H3 | P0 | Books: receipts, related-party, paid out, payer counts per account and window; integer amounts; HBAR and USDC by token ID only; versioned HBAR rate; testnet in HBAR, mainnet in USD | Three accounts match a hand check on HashScan |
| H4 | P0 | Hard-link rules R0, R1a to R1c, with rule version and evidence on every row | Fixtures pass, including "dust after creation makes no link" |
| H5 | P0 | Board v0: one table per network, watermark, coverage link, neutral wording, operator disclosure panel | Public URL loads on a phone |
| H6 | P0 | Account page: cash flow, counterparties with links and evidence, order snippet, dispute link | Linked from every board row |
| H7 | P0 | CPA books page: every ledger entry with HashScan link, totals, reconciliation status | Matches the HCS ledger topic |
| H8 | P0 | Hosting for web, indexer and database on an always-on process; uptime check and alerts; restart test | Each process killed and restarted once with no data loss |
| H9 | P1 | Indicators R2 to R5 with sample sizes, shown beside the numbers | "Not enough history" shows below the thresholds |
| H10 | P1 | Coverage and methodology pages: facilitators and since-times, rule definitions, limits | Linked from the board footer |
| H11 | P1 | Hostile-input and edge fixtures for indexer and books | Test run is green |
| H12 | P0 | Demo video, 3:00 to 3:45, own voice, 720p or better, recorded on a computer; script written first; a backup take recorded at M4 | Uploaded to the ETHGlobal form without a rejection |

### Aladeen: agent and chain

| ID | P | Task | Done when |
|---|---|---|---|
| A1 | P0 | Repo setup: CLAUDE.md, Hedera Skills, Docs MCP, workspace layout, env template, `@hiero-ledger/sdk`; secret scanner as a pre-commit hook; GitHub push protection on | Both of us can run `install` and `dev`; a test commit containing a fake key is blocked |
| A2 | P0 | CPA accounts on testnet and mainnet (ECDSA, different keys per network); report and ledger topics with a separate submit key; seed booked as the first ledger entry | Account and topic IDs in the README; keys only in the host's secret store |
| A3 | P0 | First x402 payment: HBAR on testnet through Blocky402, paid by the buyer script from a clean machine; confirm per-order pricing and whether we can require direct transfers | One settled payment with a HashScan link; findings written into ARCHITECTURE.md section 3 |
| A4 | P0 | Orders and jobs: `POST /orders` with visibility and an order secret, `POST /orders/{id}/pay` returning 202, status endpoint, states, row lock, transaction IDs stored before settle and before refund, a reconciler for `PAYING` and `REFUNDING` | Kill the agent just before and just after settle, HCS submit and refund: one charge, one report, at most one refund |
| A5 | P0 | Payment verification with the settlement matcher shared with the indexer: one successful record, exact asset, amount and payTo, one debit, approval flag | A reused, mismatched or ambiguous payment is rejected in a test; an executor payment with three records is matched |
| A6 | P0 | Report builder: evidence object from `packages/books`, bounded LLM note, number check, stored JSON with hash; public only when the subject's own key signed the payment | A public report for a direct self-purchase; a private one for a third-party purchase and for an executor payment; a second caller cannot read the private one |
| A7 | P0 | HCS publication: versioned message under 1 KB, retries, supersede records | Message visible on HashScan and matching the report hash |
| A8 | P0 | CPA ledger with the entry kinds in ARCHITECTURE.md section 10; hourly fee entries; HCS ledger topic; reconciliation per asset at a cutoff | On-ledger entries equal the balance change at the cutoff |
| A9 | P0 | Signer as a separate process: three operations, its own check of each refund against the mirror node, caps, maximum fee, stop switch; the agent and web hold no keys | The signer refuses a refund that does not match a real payment |
| A10 | P0 | Paid input: pick a provider that is not a customer by Dec 4 06:00 UTC, pay it from the CPA account, use its output in a report | Ledger shows an `input` entry tied to an order |
| A11 | P0 | Limits: no window past the watermark, at most 20 unpaid orders and 10 queued jobs, separate mainnet and testnet workers, transaction cap, daily LLM budget with a no-note fallback, provider-side spend limit | Twenty orders with rotating subjects and a stalled mirror node leave the queue bounded and mainnet served |
| A12 | P1 | Mainnet go-live of the paid endpoint | First mainnet settlement |
| A13 | P1 | Paid lookup endpoint: one account's observed cash flow and links as JSON for about 0.1 HBAR | Another agent's script pays and reads it |
| A14 | P2 | Identity and discovery: `bazaar` listing first, then HCS-14 or ERC-8004 | Another agent can find and pay it from the listing alone |
| A15 | P2 | Price that follows settled revenue, with a floor above measured cost, each change logged to HCS | Two logged changes |

### Shared

| ID | P | Owner | Task | Done when |
|---|---|---|---|---|
| S1 | P0 | Both | ETHGlobal dashboard: one creates the project, the other joins with the team token; answer check-ins | Both names on the project |
| S2 | P0 | Aladeen | Customer discovery in the Hedera channel of the ETHGlobal Discord, within the first hours | Three teams have said they would buy a report |
| S3 | P0 | Aladeen | Ask Jake Hall: what would make the board useful for judging, and do HCS fees count as a paid input | Answer recorded in REVIEW.md |
| S4 | P0 | Hemang | Post the live link; show it at the Project Feedback Session | Posted; feedback noted |
| S5 | P0 | Both | Outreach with the buyer script; keep evidence per customer; keep a list of non-contestant x402 sellers on Hedera mainnet to approach if hackathon teams do not buy | One paid report by Q1; five by submission |
| S6 | P0 | Aladeen | README: setup, architecture, economic model, AI usage, links to ledger and topics. Hemang writes the data and board section. | A stranger can run it |
| S7 | P0 | Both | Deployed end-to-end rehearsal with a client account we did not fund from the CPA | Checklist in ARCHITECTURE.md section 14 passes |
| S8 | P1 | Aladeen | Run the Hedera submission validator skill after M2 and again at M5 | Both reports saved in `docs/` |
| S9 | P0 | Both | Mainnet HBAR for the CPA seed and for a test client | Funded |
| S10 | P0 | Aladeen | Submission form: prizes, descriptions, finalist option | Submitted by the target time |
| S11 | P0 | Both | Decide host, LLM provider, price and who covers which hours | Written at the top of the tracker |

## 9. Milestones and gates

![Timeline](diagrams/timeline.png)

| | UTC | Shanghai | Must be true |
|---|---|---|---|
| M0 | Dec 3 23:00 | Dec 4 07:00 | S11 decided; A1, A2, S1, S2 done; the contract in ARCHITECTURE.md sections 4 and 7 agreed; skeleton hosted |
| M1 | Dec 4 05:00 | Dec 4 13:00 | A3 has one settled payment from the buyer script; H1 has rows for all four fee payers |
| M2 | Dec 4 16:00 | Dec 5 00:00 | A stranger can buy a report on testnet: orders, verification, the signer, a deterministic report without the note, its HCS hash, a ledger row, basic limits, and A4's crash test passed. Refunds may still be done by hand. Board v0 is public with hard links. S4 posted before the feedback session. |
| **Q1** | **Dec 5 05:00** | **Dec 5 13:00** | **Qualification gate:** one outside team has paid and received a report; a paid input was used; the ledger reconciles; refunds are automatic; mainnet endpoint is live. If not, both of us stop everything else and work on S5, starting with the list of non-contestant sellers. |
| M3 | Dec 5 14:00 | Dec 5 22:00 | Restart recovery, refunds and limits work; fixtures green; S7 rehearsal passed |
| G1 | Dec 5 14:00 | Dec 5 22:00 | Stretch gate: Q1 and M3 both met. Then A14, then A15. Otherwise polish and outreach. |
| M4 | Dec 5 23:00 | Dec 6 07:00 | Feature freeze; backup demo take recorded |
| M5 | Dec 6 07:00 | Dec 6 15:00 | Video and README done; validator run |
| M6 | Dec 6 11:00 | Dec 6 19:00 | **Submitted.** Fixes only after this. |

M0 and M1 assume work starts within a few hours of Dec 3 19:00 UTC. If the first call is later, move M0 and M1 and keep M2 and Q1 where they are. If M2 slips, the feedback session still shows the board and collects account IDs.

Day 1 is the crunch: M2 needs about 16 working hours from each of us before Dec 4 16:00 UTC, and the timeline leaves one sleep gap per day. If that is not realistic, M2 moves; Q1 does not.

Keep every process running through Dec 8. The brief says the agent should keep running without us topping it up.

## 10. Getting customers

Revenue from other teams is the one thing we cannot build. It starts now.

1. **Discovery, before the product exists (S2).** Post in the Hedera channel:
   > We're building Fortune 402 for the Hedera tracks: a public board of every account paid over x402 on Hedera, plus a report your agent can buy in one x402 call. The report gives you the revenue and cost ledger the Most Profitable track asks for, published on HCS. Would you use it? Reply with your agent's account ID and we'll send your page when it's live.
2. **Launch (S4), when M2 is met.** Link, the buyer script, the price, the methodology and limits page.
3. **Feedback session**, Dec 4 18:00 UTC. Show the live board and take an order on the call.
4. **Direct outreach (S5).** Each team that replied gets its account page link and the one-command buyer script.
5. **Why a team buys.** The report is the ledger the track requires, it is published on HCS (an extra-points item), and paying for it is a real input cost for their agent.
6. **A second, smaller product (A13).** Another agent can call the lookup endpoint before it pays a seller. It costs about 0.1 HBAR and needs no order.
7. **Evidence we keep per customer:** order ID, report URL, HashScan link, and the Discord message where they asked. This is how we show the customer is independent.
8. **We do not buy from customers.** The CPA's paid input comes from a seller that has not paid us.

## 11. Demo outline (3:30)

| Time | Shot |
|---|---|
| 0:00 | The problem in two sentences: half of x402 volume is self-dealing or wash trading, and Hedera's judges said they check for it by hand. |
| 0:20 | The board, live. Open one account with related-party revenue. Click through to the creation transaction on HashScan. |
| 1:10 | An agent buys a report in a terminal: order, 402, payment, report. Show the HashScan payment, the HCS message, the report page. |
| 2:10 | The CPA's own books: revenue by customer, costs, the HCS ledger topic, reconciliation, mainnet. |
| 2:50 | How it is built to be trusted: deterministic rules, the LLM writes a note only, signer caps, stated limits. |
| 3:20 | Close. |

Do not name another team's account in the video unless its owner has agreed.

## 12. Submission checklist

- [ ] Public repo, commit history from both of us across the window, no single large commit
- [ ] README: setup, architecture, economic model, AI usage (tools and which parts), account and topic IDs
- [ ] `docs/` with this plan, the architecture, the review record
- [ ] Revenue and cost ledger for the demo period, each row linked to HashScan
- [ ] At least one outside paid order, with its evidence
- [ ] Demo video 2 to 4 minutes, own voice, 720p or better, not recorded on a phone, not sped up
- [ ] ETHGlobal form: Hedera selected as partner prize, how we used Hedera, feedback
- [ ] Hedera submission validator run and its findings addressed
- [ ] Every public link opens from a logged-out browser

## 13. Rules we do not break

1. We never create or fund an account that pays the CPA, and we never pay it from our own wallets. The seed is booked once as capital and there are no further top-ups.
2. The CPA is not ranked. Its books are public.
3. The CPA never buys from an account that has paid it.
4. Buying a report never changes a rank or a bucket.
5. Rules and thresholds are in the repo and versioned. A wrong report is superseded, not edited.
6. We do not name another team's account in public material without asking.
7. Fresh code only. Small, frequent commits from both of us.
8. AI usage is written down in the README.
9. Keys live in the host's secret store, are never committed and never logged.

## 14. Risks

| Risk | What we do |
|---|---|
| No outside team pays | Discovery starts before the product. The report is buyable on day 1. Q1 is a hard gate with a named response and a fallback list. |
| No paid input exists to buy | Decide by Dec 4 06:00 UTC (A10). See open question 2 for the fallbacks. |
| Free testnet traffic runs up our bill or blocks paying customers | No note on testnet reports, bounded queue, separate mainnet workers, daily budget, provider spend limit (A11). |
| A paid job fails after payment | Order states, resume on start, refund after 10 minutes (A4). |
| A hostile team tries to frame a competitor | Hard links come only from account creation. Indicators never move revenue. Third-party reports are private. |
| Judges see a contestant ranking its rivals | The CPA is unranked, the rules are public, wording is neutral, every number links to evidence, there is a dispute link. |
| A seller's facilitator is not indexed | Public coverage page; "not indexed" instead of zero; a report scans the whole account regardless of facilitator. |
| A key is committed to the public repo | `.gitignore`, secret scanner, push protection, small balance (A1, A9). |
| One of us is overloaded | README and form moved to Aladeen; indicators moved after M2; decisions forced at M0. |
| Human-only steps slip | H12, S6 and S10 each have one owner and a target 6 hours before the deadline. |

## 15. Open questions for the call

Decisions this plan made that either of you can overturn: reports about someone else's account are private; the CPA is unranked; indicators never change a bucket; the Smartest track and ENS are cut.

1. Hosting: where do the web app, indexer, agent and database run?
2. How does the CPA pay for inference? In order of preference: (a) an x402 inference seller on Hedera that is not a customer, if one is live; (b) the CPA sends us the exact invoice amount on the ledger, booked as a related-party expense with the invoice attached; (c) we pay and book it as a subsidy. Option (c) is honest bookkeeping but does not meet the paid-input requirement, so (a) or (b) must be in place by A10's deadline unless the judge confirms that HCS fees are enough.
3. Price per report. Proposal: 2 HBAR on both networks (about $0.10 on mainnet on Dec 3), confirmed against the measured cost of the first report.
4. Who covers which hours, given our time zones? Each of us needs sleep in a 70-hour window.
5. Who has mainnet HBAR today (S9)?
6. Is the name fine for a public submission, or do we want a fallback?
7. Swap any task that suits the other person better.

## 16. Setup

```
/plugin marketplace add hedera-dev/hedera-skills      # Claude Code
/plugin install native-services-js                    # x402, HTS, HCS
/plugin install hackathon-helper                      # planning + submission validation
/plugin install agent-kit-plugin
npx skills add hedera-dev/hedera-skills               # any other coding agent
```

- Docs MCP: https://docs.hedera.com/learn/getting-started/mcp-setup. Every docs page has a Markdown version (add `.md`).
- Facilitators: `https://api.testnet.blocky402.com` (`hedera:testnet`), `https://api.blocky402.com` (`hedera:mainnet`).
- Testnet HBAR: portal.hedera.com.
