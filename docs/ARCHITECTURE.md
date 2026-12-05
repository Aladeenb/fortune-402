# Fortune 402: architecture

This is the technical design behind [PLAN.md](PLAN.md). It was rewritten after two adversarial reviews, one by Codex and one by a second reviewer that ran live queries; [REVIEW.md](REVIEW.md) lists each finding and where it landed.

Hedera's docs ask that Hedera be called a distributed ledger, not a blockchain, that HBAR be written in uppercase and singular, and that network names be lowercase ("Hedera mainnet"). The README and the demo follow that.

## 1. What the system does

| Part | Who uses it | What it does |
|---|---|---|
| Board | Anyone, free | Lists every account that received x402 payments through the facilitators we index, with related-party payments set aside and the evidence linked. |
| Review report | Any agent, paid over x402 | A full cash-flow review of one Hedera account over a stated window, stored as JSON, with its hash published on HCS. |
| CPA agent | Runs by itself | Quotes orders, takes payment, builds reports, publishes them, keeps its own ledger, refunds failed jobs. |

Words used in this document:

- **Seller / payee**: the account that receives a payment. **Payer**: the account that sends it.
- **Facilitator**: the x402 service that submits the client's signed transfer and pays the network fee.
- **Related-party revenue**: revenue from a payer with a hard link to the seller (section 6). It is shown but not counted.
- **Subject**: the account a report is about. **Purchaser**: the account that paid for the report. They can differ.

## 2. Components

![System architecture](diagrams/system-architecture.png)

| Component | Runs as | Holds keys | Responsibility |
|---|---|---|---|
| `apps/indexer` | Long-running worker | No | Pulls facilitator-settled transfers from the mirror node into Postgres. |
| `packages/books` | Library | No | Pure functions: payments and account provenance in, cash-flow rows, links and indicators out. |
| `apps/web` | Next.js app | No | Board, account page, report page, CPA books page, coverage and methodology pages. |
| `apps/agent` | Long-running HTTP service | No | Orders, x402 payment, payment verification, report building, ledger. Asks the signer to publish and refund. |
| `apps/signer` | Separate small process, reachable only from the agent | Yes | The only process that reads private keys. Exposes three operations, checks each request against the ledger itself, and enforces its own caps. |
| `packages/shared` | Library | No | Types and schema versions shared by all of the above. |
| Postgres | Managed database | No | All state. |

Nothing runs on a laptop. Every process must survive a restart without losing a paid order.

## 3. Data sources (what was checked, and how)

| Fact | How it was checked |
|---|---|
| Listing `CRYPTOTRANSFER` transactions for a facilitator's fee-payer account returns its settlements with payer, payee, asset and amount | Live mirror-node probe, Dec 1 and Dec 3 |
| The same listing also returns failed attempts and transfers that anyone sent *to* the fee payer. On mainnet, 82 records for Blocky402's fee payer contained 66 successful settlements it paid for, 8 `INVALID_SIGNATURE` attempts and 8 top-ups or 1-tinybar transfers | Live probe, Dec 3 |
| Blocky402 on testnet also settles through executor contracts. The payment is then a child `CRYPTOTRANSFER` (nonce above 0) of a `CONTRACTCALL`, three records share one transaction ID, and the payer's leg has `is_approval: true`. The child still appears in the fee-payer listing | Live probe of one such transaction, Dec 3 |
| An ascending listing can return many empty pages that still carry a `next` link (41 of 44 pages on mainnet) | Live probe, Dec 3 |
| Tokens other than USDC settle through the facilitators on both networks | Live probe (mainnet), second reviewer's probe (testnet) |
| Blocky402 testnet `/supported` lists four executor contracts and a `bazaar` extension; the executor list grew between Dec 1 and Dec 3 | Live probe |
| Fee payers: Blocky402 testnet `0.0.7162784`, Blocky402 mainnet `0.0.10571514`, x402.org testnet `0.0.9185802`, Launa testnet `0.0.9839454` | Each facilitator's `/supported` endpoint |
| An account's creator and initial funding can be read from its creation transaction | Live probe: `GET /api/v1/accounts/{id}` gives `created_timestamp`; `GET /api/v1/transactions?timestamp={created_timestamp}` returns the `CRYPTOCREATEACCOUNT` transaction, whose payer is the creator and whose transfers show the initial balance |
| A testnet account made through the Hedera portal has creator `0.0.2` | One observed case |
| USDC is `0.0.429274` on testnet and `0.0.456858` on mainnet, 6 decimals | Mirror node `/api/v1/tokens/{id}` |
| HBAR to USD rate is available from the network | `GET /api/v1/network/exchangerate` (about $0.051 per HBAR on Dec 3) |
| Server imports: `x402ResourceServer` from `@x402/core/server`, `ExactHederaScheme` from `@x402/hedera/exact/server` | Hedera docs, "Accept x402 on Hedera" |
| Client imports: `wrapFetchWithPayment` from `@x402/fetch`, `x402Client` from `@x402/core/client`, `ExactHederaScheme` from `@x402/hedera/exact/client`, `createClientHederaSigner` from `@x402/hedera` | Blocky402 home page example |
| HBAR is asset `0.0.0`, amounts in tinybars; the client must allow it with `setSpendControls` | Hedera exact-scheme docs and the Blocky402 example |
| The settlement response is `{success, transactionId, network, payer}` | Hedera exact-scheme docs |
| New JavaScript code imports the SDK from `@hiero-ledger/sdk` | Hedera docs |

Not yet verified, each owned by a task in the plan:

- Whether `x402ResourceServer` supports a price that differs per order. Until checked, use one fixed price per network.
- Whether our server can advertise the direct `cryptoTransfer` method only, so that every payment to us is signed by the paying account itself.
- How the facilitator's `bazaar` extension lists a service, and whether it gives us discovery for free.
- The exact meaning of `payer` in the settlement response. The docs example shows it equal to the fee payer, so we never use it for identity (section 8).
- The current HCS fee per message and the per-message size limit. Design for messages under 1 KB.
- Which LLM provider the CPA uses and how it pays for it.
- ERC-8004 and HCS-14 registration details (stretch).

## 4. Data model

![Data model](diagrams/data-model.png)

Rules that apply to every table:

- Amounts are stored as integer strings in the asset's smallest unit (`amount_raw`). No floating point anywhere.
- USD values are exact decimals with the rate that produced them (`rate_id`). Testnet values are nominal and are never mixed with mainnet values.
- Only two assets are valued: HBAR and USDC, identified by token ID per network. Any other token is stored and shown as "not valued". A token that merely calls itself USDC is not USDC.
- The primary key of a transaction is `(network, consensus_ts)`. A consensus timestamp is unique per transaction; a transaction ID is not.
- Every derived row records the `rule_version` and the `watermark` it was computed at.

`ORDERS.paid_consensus_ts` has a unique index. One settled payment can pay for exactly one order. The order also stores the payment's transaction ID before settlement and the refund's transaction ID before it is sent.

## 5. Indexer

```
for each facilitator (network, fee_payer):
  from    = facilitators.scanned_through - overlap
  horizon = now - 15 seconds                 # the mirror node lags the network
  url = /api/v1/transactions?account.id={fee_payer}
        &transactiontype=CRYPTOTRANSFER&order=asc&limit=100
        &timestamp=gt:{from}&timestamp=lte:{horizon}
  repeat:
    page = GET url
    in ONE database transaction: upsert raw records and normalized payments
    url = page.links.next
  until no next link
  set facilitators.scanned_through = horizon   # even when nothing was found
sleep 10 seconds, then run again
```

- **Overlap**: each run re-reads the last 60 seconds. Upserts make that harmless.
- **Paging**: follow `links.next` until it is null. An empty page with a `next` link is not the end. Start a backfill from the facilitator's `indexed_since` time, not from zero.
- **What counts as a settlement**: the record's result is `SUCCESS` **and** the account in its transaction ID is the fee payer. Without the second test, anyone can add a 1-tinybar transfer to the fee payer and have an arbitrary transfer between their own accounts show up as a "settlement".
- **Failed transactions and transfers sent to the fee payer**: stored with their result, never turned into payments.
- **Executor settlements**: child records (nonce above 0) are normal rows. Three records can share a transaction ID, which is why the key is the consensus timestamp.
- **Normalizing a transaction into payments**: take the HBAR transfer list and the token transfer list. Drop legs for the fee payer and for network accounts (entity number below 1000; these are fee and reward legs). If what remains for one asset is exactly one debit and one credit of equal size, that is one payment. Anything else is quarantined with its raw JSON and shown as "unclassified", never guessed.
- **Facilitator changes**: poll each `/supported` endpoint hourly and record new fee payers and executors.
- **Watermark**: the oldest `scanned_through` across facilitators for a network. It advances on every completed scan, including a scan that finds nothing, so an idle facilitator does not hold it back. The board prints it. An order is accepted only when its window ends at or before the watermark.
- **Coverage registry**: the `FACILITATORS` table is public on the coverage page with the time each one has been indexed from. The board's claim is "payments settled through these facilitators", not "every agent". A seller using a private facilitator does not appear until its fee payer is added. An account we have no data for is shown as "not indexed", never as zero.

A transfer sponsored by a facilitator is an *observed x402-pattern settlement*. It is not proof that work was delivered. The board says "observed", and only our own orders and paid inputs carry delivery evidence.

## 6. Books and rules

### Free board: observed x402 cash flow

For each `(network, account, window)`:

- receipts as payee, split into external and related-party
- payments made as payer ("paid out")
- distinct payers, and distinct creators among those payers
- descriptive indicators (below)

This is cash flow observed on one payment rail. It is not profit: the board cannot see costs paid elsewhere, loans, top-ups or refunds made off the rail. The page says so.

The mainnet board is in USD. The testnet board is in HBAR and token units, because testnet funds are free and a dollar figure there would be fiction. The two are never combined.

Wording on the board is neutral. A hard link is labelled "related-party or self-test", since most of it is a team testing its own service. The absence of a link is labelled "no link found", never "verified". An account with fewer than three payers or five payments is labelled "not enough history". Every account page has a "dispute this" link that opens a GitHub issue.

### Paid report: full account review

A report scans every transfer of the subject account in the window, capped at 2,000 transactions (beyond that the report states partial coverage). It separates:

| Category | Source |
|---|---|
| Service receipts | x402-pattern settlements where the subject is payee |
| Input payments | x402-pattern settlements where the subject is payer |
| Network fees | `charged_tx_fee` on transactions the subject paid for |
| Other inbound | Any other credit: listed as unclassified (could be capital, a loan, a refund) |
| Other outbound | Any other debit: listed as unclassified |

Unclassified movements are listed, not labelled as revenue or cost.

### Rules, version 1

<img src="diagrams/detection-flow.png" alt="Detection flow" width="560">

**Hard links** come only from account-creation evidence. They move revenue to "related-party".

| Rule | Condition |
|---|---|
| R0 | The payer is the seller's creator. |
| R1a | The seller created the payer. |
| R1b | The payer and the seller have the same creator, and that creator is not an intermediary. |
| R1c | The seller supplied the payer's initial balance in its creation transaction. |

An **intermediary** is an account on a list kept in the repo, each entry with its evidence: the testnet portal account, a facilitator, a named exchange. A shared intermediary is recorded as "inconclusive" and changes nothing. The number of accounts a creator has made is shown as an indicator and never makes it an intermediary; otherwise a seller could create six accounts to switch R1b off. Each report names the list version it used.

A transfer sent to an account after it was created never produces a hard link. This is deliberate: otherwise anyone could send a few tinybars to a competitor and its customers and make them look related.

**Indicators** are descriptive. They are displayed with their sample size and never move revenue between buckets on their own.

| Rule | What is shown |
|---|---|
| R2 | Payer has no other counterparty in our data and first paid within an hour of being created. |
| R3 | Ten or more payments from one payer at near-constant intervals or in a repeating burst pattern. |
| R4 | The seller sent the payer at least half of what the payer paid it, inside the window. |
| R5 | One payer supplies 80% or more of the seller's payments, with at least five payments. |

R4 also fires for honest two-way trade. It is a prompt to look, nothing more.

A seller cannot refuse an incoming payment, so indicators describe the payer's behaviour and are never held against the seller.

**Checked against real data:** one Hedera testnet account received 100 of its last 100 payments from a single payer. That payer was created by the seller and funded with 20 HBAR in the same transaction (R1a, R1c). Payments arrive three at a time roughly every 592 seconds (R3). This looks like a developer's test loop, which is what should not count as outside revenue. We do not name the account: its owner is unknown and it is active during the event.

**What honest traffic looks like in a hackathon** (second reviewer's sample of the first 96 minutes on testnet): 13 of 16 payers had paid exactly one payee, 5 of the 6 busiest payees had a single payer, and 19 of 30 accounts were created by the portal account. So R2 and R5 describe almost every honest first customer. That is why they are indicators.

**Limits, stated on the methodology page:**

- The rules find patterns visible on the ledger. They cannot see who owns an account.
- A team can avoid every rule with older accounts funded through an exchange. No link found is not proof of independence.
- On testnet most accounts share the portal as creator, so R1b is almost always inconclusive there.

### The operator's own position

The CPA agent is a contestant and also ranks contestants. To keep that honest:

- The CPA is not in the ranking. It has its own disclosure panel and books page.
- Rules, thresholds and the intermediary list are in the repo and versioned. A report names the version it used.
- The CPA never buys from an account that has paid it or that we have asked to buy. Two-way trade with a customer is the round trip our own rules look for.
- If the CPA does pay a ranked seller, the payment is tagged "paid by the operator of this board" and still counts as that seller's revenue. We do not get to delete a competitor's income.
- Buying a report never changes rank or bucket. Payment buys a report, not a better result.
- Anything sent to the CPA account outside an order is booked as "unsolicited, not revenue".

## 7. Orders and jobs

![Paid report sequence](diagrams/audit-sequence.png)

Endpoints on `apps/agent`:

| Endpoint | Paid | Purpose |
|---|---|---|
| `POST /orders` | No | Body: `{network, subject, window, visibility}`. Returns `{order_id, order_secret, asset, price_raw, expires_at, pay_url}`. The window must end at or before the current watermark. The order stores a hash of the body. |
| `POST /orders/{id}/pay` | x402 | Settles the quoted price, queues the job, returns `202` with a status URL. |
| `GET /orders/{id}` | No, needs the order secret | Order state, and the report URL once it is delivered. |
| `GET /reports/{id}` | No | The stored report. A private report also needs the order secret. |
| `GET /lookup/{account}` | x402 (P1) | About 0.1 HBAR for one account's observed cash flow and links as JSON. Made for another agent to call before it pays a seller. No job, no LLM, no HCS write. |
| `GET /ledger` | No | The CPA's own books for one network: every entry with its HCS message, a summary per asset, and the reconciliation against the account's balance (section 10). |
| `GET /health` | No | Liveness, watermark, and the state of the ledger reconciliation. |

**Who can buy a report about whom.** Anyone can order a report on any account, because the data is public. What happens to it depends on who paid:

| | Paid by a direct transfer signed by the subject account, with `visibility: public` | Anything else |
|---|---|---|
| Listed on the board as "reviewed" | Yes | No |
| Hash published on HCS | Yes | No |
| Profile claim (display name) | Allowed | Not allowed |
| Report URL | Public | Unlisted, known to the purchaser |

This stops one team from buying a permanent public record about another. A payment made by an approved spender or through an executor contract counts as "anything else", even when the money leaves the subject's account, because the subject's key did not sign it.

A Hedera transaction is valid for at most about three minutes after it is signed, so the agent settles first and does the work afterwards. That is why the job is asynchronous and why a failed job ends in a refund.

Order states:

```
QUOTED ─► PAYING ─► PAID ─► BUILDING ─► PUBLISHING ─► DELIVERED
   │         │                 │            │
   ▼         ▼                 └────────────┴──► REFUND_DUE ─► REFUNDING ─► REFUNDED
EXPIRED   (transaction never appeared: back to QUOTED)
```

- Before settling, the agent decodes the client's signed transfer, checks its amount, asset and recipient against the order, and stores its transaction ID on the order row as `PAYING`. Only then is the facilitator asked to settle.
- On start-up the agent resumes every order in `PAID`, `BUILDING` or `PUBLISHING`. For each order left in `PAYING` it looks the stored transaction ID up on the mirror node: found and successful means `PAID`; not found once the transaction's validity window has passed means back to `QUOTED`. A reconciler repeats this every minute, so a slow mirror node leaves an order in `PAYING` instead of failing it.
- Calling `pay` on an order that is already paid returns its status and report URL with no new charge.
- A job that cannot finish within 10 minutes of payment moves to `REFUND_DUE`. The signer builds the refund with a fixed transaction ID; the ID is stored and the order becomes `REFUNDING`; only then is it submitted. After a crash the stored ID is looked up: successful means `REFUNDED`, never appeared means it is sent again under a new ID. A refund cannot go out twice. This path was run on Hedera testnet on Dec 5: a paid job that could not publish was refunded once, in full, and asking the signer again returned the same transaction.
- The price is fixed when the order is created. A later price change affects new orders only.
- Crash tests cover the moment just before and just after each outside call: settle, HCS submit, refund.

Limits that protect the agent from a cheap flood:

- two jobs at a time; further orders are quoted with a later start or refused
- a repeat order for a subject that already has a public report for the same network, window and rule version is answered with that report's URL, free; a private report is never reused, and nobody sees it without its order secret
- an order whose window ends after the current watermark is refused, so no job waits on the future
- at most 20 unpaid orders and 10 queued jobs at a time; beyond that new orders are refused
- capacity and budget are reserved in the same database transaction that marks an order `PAID`
- mainnet and testnet have separate workers, so free testnet traffic cannot hold up mainnet customers
- testnet reports carry no LLM note
- 2,000 transactions and one LLM call of bounded size per report
- a daily LLM budget, with a hard spend limit set at the provider as well; when it runs out, reports ship without the note
- the agent stops quoting when the remaining budget cannot cover a worst-case job
- the price is at least three times the measured cost of a worst-case job, and any later price change is driven by settled revenue, never by the account balance (anyone can change a balance by sending HBAR)

Testnet payments cost the caller nothing and cost us real money to serve. These limits are P0 for that reason.

## 8. Payment verification

The facilitator's response is not trusted for identity. After settlement the agent:

1. Converts the returned `transactionId` (`0.0.X@seconds.nanos`) to the mirror-node form (`0.0.X-seconds-nanos`) and fetches every record under it. An executor settlement returns three.
2. Runs the same settlement matcher the indexer uses, from `packages/books`: the record must be `SUCCESS`; after dropping the fee payer's legs and network-account legs, exactly one debit and one credit must remain for the order's asset; the credit must be to our `payTo` account for exactly the order's price.
3. The account on that one remaining debit is the **purchaser**. If more than one record matches, or the legs are ambiguous, the payment is not accepted automatically and is flagged for a person.
4. Stores the network and consensus timestamp of the matched record on the order. The unique index rejects a payment that was already used.

The order row is locked while this runs, so the same payment header sent twice at once produces one job.

**Claims.** A profile claim (a display name on the board) is accepted only when the purchaser is the subject and the debit was a direct transfer signed by that account (`is_approval` is false). A payment that came through an executor contract has `is_approval: true`; it pays for a report but cannot claim a profile. Paying for a report proves control of the paying account and nothing else. Repository and website links are stored as self-declared text and labelled that way.

**Buyer script.** Many sellers only receive payments and have no x402 client wired to the earning account. The repo ships a small script that takes an account ID and key from the environment, orders a report and pays for it. It is tested on a machine that has never seen the repo. Before it orders anything it asks the mirror node whether the paying account has a key: an account created by a transfer, as a faucet does, has none until it signs one transaction of its own, and the facilitator rejects its payment as a bad signature. The script says so and stops before any money moves. With `--order` and the order secret in `ORDER_SECRET` it pays an order that already exists, such as one quoted on the website, instead of creating its own.

## 9. Report builder and the LLM boundary

The classification is deterministic. The LLM does not decide any number, bucket or link.

1. `packages/books` produces an **evidence object**: totals per category, counterparties by account ID, links with rule codes, indicators with sample sizes, coverage and limits.
2. The LLM receives that object and writes a short plain-language note. The object contains account IDs and numbers only. Memos, claimed names and URLs are never put in the prompt, so text controlled by a stranger cannot instruct the model.
3. The note is checked: every number and account ID in it must appear in the evidence object. If the check fails the report ships without a note.
4. The report is stored as structured JSON with a SHA-256 over its canonical form.

The LLM call has no tools and no access to the signer, the database connection or any secret. Its output is length-capped.

Report body (schema v1):

```json
{
  "report_id": "…", "schema": 1, "rule_version": "1",
  "network": "mainnet", "subject": "0.0.x", "purchaser": "0.0.y",
  "window": {"start": "…", "end": "…"}, "watermark": "…", "rate_version": "…",
  "totals": {"service_receipts": {}, "related_party": {}, "inputs": {}, "network_fees": {}, "unclassified_in": {}, "unclassified_out": {}},
  "counterparties": [], "links": [], "indicators": [],
  "coverage": {"transactions": 0, "partial": false, "facilitators": []},
  "limits": ["…"], "note": "…", "sha256": "…"
}
```

A report is called a **limited-scope review**. Its states are "unreviewed" (no report bought) and "reviewed" (a report exists, with its findings). There is no "clean" or "certified" badge, because a scan of the ledger cannot establish who owns an account or whether the work was good.

## 10. HCS

Two topics per network, each created with a submit key held by the signer, so only the CPA can write to them. The submit key is a different key from the account key. Readers also check that each message was paid for by the CPA account.

Report topic, one message per report, under 1 KB:

```json
{"t":"f402.report","v":1,"id":"…","net":"mainnet","subject":"0.0.x",
 "win":["…","…"],"rules":"1","sha256":"…","url":"https://…/reports/…","supersedes":null}
```

Ledger topic, one message per entry in the CPA's own books:

```json
{"t":"f402.ledger","v":1,"n":17,"kind":"receipt","asset":"0.0.0","amount":"200000000",
 "usd":"0.10","ts":"…","counterparty":"0.0.x","order":"…"}
```

`kind` is one of `receipt`, `refund`, `input`, `fees`, `capital`, `draw`, `unsolicited`, and, for costs that never touched the account, `offledger_input` and `subsidy`. A `fees` message also carries `since`, the cutoff of the fees entry before it.

The agent does not write these entries from memory alone. Every few minutes (`LEDGER_RECONCILE_SECONDS`, default 180) and once at start it reads the CPA account's own transactions back from the mirror node and books every one that moved the balance, exactly once, keyed on `(network, consensus_ts)`. A receipt or refund the agent booked while serving an order is recognised and not booked again.

- `capital` is the seed we put in: the transfer that created the account, and any later transfer from an account listed in `CPA_<NET>_CAPITAL_ACCOUNTS`. It is never revenue. On a ledger started with the account it is the first entry. `draw` is a transfer out to one of the operator's accounts (`CPA_<NET>_OWNER_ACCOUNTS`).
- `receipt` is a settlement matched to a paid order or a paid lookup, and nothing else.
- `unsolicited` is anything else that credits the account, including a payment that settled outside an order. It is not revenue.
- `refund` is a transfer out that the signer made for a paid order: it carries the signer's memo naming the payment, and its recipient, asset and amount must equal the order's. A second transfer for the same payment is not a refund. A refund is its own kind so that it is never read as money returning to a payer; its `ts` is the payment's consensus timestamp.
- `fees` sums the network fees the account itself paid, at most one entry per UTC hour. Its `ts` is the cutoff and its `since` is the previous cutoff: the entry covers every fee after `since` up to and including `ts`. The cutoff is the last balance snapshot the mirror node holds inside the hour, so the books can be checked against a balance at exactly that point. A fee paid after the cutoff, which includes the fee for publishing the entry itself, falls into a later entry. An hour with nothing to book gets no entry. So that the books do not write an entry every hour about their own last message, fees are booked once another entry falls inside the period or the oldest unbooked fee is a day old; until then `/ledger` shows them as `pending_fees`.
- `input` is a cost the account paid on the ledger through the signer's pay-input operation. `offledger_input` (for example inference billed to a card) and `subsidy` (for example hosting) are costs that never moved the account's balance. They are listed so the books are complete, and they are left out of the reconciliation.
- Any other transfer out is not booked under a made-up kind. It is listed under `reconciliation.unexplained` on `/ledger` with its transaction, and the reconciliation reads `mismatch` until a person explains it.
- An entry whose counterparty is one of our own accounts (`CPA_<NET>_RELATED_ACCOUNTS`, such as a test buyer) is marked `related_party`. The summary on `/ledger` gives revenue with and without those entries.
- A wrong report is corrected by publishing a new one whose `supersedes` names the old one. Nothing is edited.
- Reconciliation is per asset, at a fixed consensus cutoff: the on-ledger entries that moved the balance up to the cutoff must add up to the balance the mirror node holds for the account at the cutoff. The mirror node answers a balance question from snapshots taken about every 15 minutes, so the cutoff is always a snapshot timestamp, where the answer is exact. `/ledger` reports the cutoff, the booked and held amounts per asset, their difference, and the mirror-node URL the balance came from, so anyone can repeat the check. A difference shows on the `/cpa` page.

## 11. Signer boundary

`apps/signer` is a separate process and the only one that reads private keys. The agent reaches it over a private connection and holds no keys of its own. It exposes:

| Operation | Limits |
|---|---|
| `publish(topic, bytes)` | Topic must be one of ours; at most 1 KB; daily message cap |
| `refund(payment)` | The signer looks the original payment up on the mirror node itself: the refund goes to the account that paid, for no more than it paid, and a payment is refunded once. It does not rely on the agent's database for this. |
| `payInput(provider_id, amount)` | Provider must be on a hand-maintained allowlist; per-payment and daily caps |

- The web app and the agent have no keys. A bug or an injected instruction in the agent can ask the signer only for these three operations, inside these caps. The signer keeps its own durable record of caps used and refunds sent.
- The operating balance is kept small (target: under 100 HBAR on mainnet, about $5 on Dec 3). The balance is the real spending cap; revenue above it is moved out by a person and booked as an owner draw.
- Keys come from the host's secret store, are never logged, and differ per network. Every transaction sets a maximum fee.
- A single environment switch stops all signing.

If there is no time to split the signer out, keep it as a library, say so plainly in the README, and rely on the small balance. A library inside the agent process is a convention, not a boundary.

The repo is public and both of us commit often with AI tools, so before any key exists: `.gitignore` covers env files (added with this plan), a secret scanner runs as a pre-commit hook, and GitHub push protection is switched on by the repo owner.

## 12. Web safety

- All stored text is rendered as text by React. No raw HTML, no Markdown rendering of user or model text.
- Claimed names: letters, digits, spaces and `-_.`, at most 40 characters.
- Self-declared links are shown as plain text, not fetched by any server process, and not rendered as images.
- A strict content security policy with no remote scripts or images.
- The agent never fetches a URL supplied by a customer. Sample purchases go only to endpoints on the hand-maintained allowlist.

## 13. Deployment

| Process | Needs | Notes |
|---|---|---|
| `apps/web` | Database read access | Any Next.js host |
| `apps/indexer` | Database write access | One instance; restart-safe by design |
| `apps/agent` | Database, LLM key, private route to the signer | One instance; resumes paid orders on start |
| `apps/signer` | Signer secrets only | Not reachable from the internet |
| Postgres | | Managed, with backups on |

Checks before the first outside customer: kill and restart each process during a job; confirm the job resumes and the customer is charged once. An uptime check pings `/health`. A balance alert fires below a floor. Before mainnet, the refund path has been run once on testnet.

## 14. Tests that matter

Unit fixtures for `packages/books` and the indexer:

- a transaction with two debits and one credit (must be quarantined)
- a failed transaction (must not become a payment)
- a successful transfer that merely sends 1 tinybar to the fee payer (must not become a payment)
- an executor settlement: three records with one transaction ID (one payment, keyed by consensus timestamp)
- forty empty pages with a `next` link, then data (must keep going)
- the same page delivered twice (no duplicates)
- an idle facilitator (the watermark must still advance)
- a crash just before and just after settle, HCS submit and refund
- a creator with six created accounts (still not an intermediary)
- a second caller ordering a subject that has a private report (must not see it)
- twenty orders with rotating subjects while the mirror node stalls (the queue stays bounded and mainnet is still served)
- a payer funded by dust from an attacker after creation (no hard link)
- two honest accounts created by the same portal account (inconclusive, not related)
- a token named USDC with a different ID (not valued)
- hostile strings in a claimed name and in a memo (rendered inert; never in the prompt)

One deployed rehearsal before the freeze, using a client account that neither of us funded from the CPA: order, pay, receive report, see the HCS message, see the ledger entry, restart the agent mid-job, retry, confirm one charge.

## 15. Money flow

![Money flow](diagrams/money-flow.png)

The CPA's revenue is report fees and lookup fees. Its costs are HCS fees, inference, and any paid data it uses. Every entry goes to the ledger topic and to the `/cpa` page with a HashScan link.

Unit economics to confirm with the first real report: at about $0.05 per HBAR, a 2 HBAR report earns about $0.10. The costs are one small LLM call and two HCS messages. Measure both and set the price from the measurement.
