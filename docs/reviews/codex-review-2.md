# Codex second pass on the rewritten plan and architecture (verbatim output)

Run on 2026-12-03 with Codex CLI 0.153.1, model `gpt-6-astra`, high effort, read-only sandbox, against commit `5429457`. The fixes it asked for are described in `docs/REVIEW.md`.

1. **An idle facilitator prevents reports from completing.** ARCHITECTURE §5 advances cursors only when transactions appear, defines the watermark as the oldest facilitator cursor, and forbids building reports until that watermark passes the requested window. A fully indexed but inactive facilitator therefore freezes reporting. The documented mainnet inactivity makes this a practical failure: recent orders wait, then refund.

   **Fix:** separate the last transaction timestamp from the completed scan boundary. Scan bounded intervals against a safe mirror-node horizon, and advance completeness after exhausting every page—even when no transactions were found.

   Severity: High  
   Blocks: yes

2. **The recovery state machine strands settled payments and pending refunds.** ARCHITECTURE §7 resumes only `PAID`, `BUILDING` and `PUBLISHING`. If settlement succeeds and the process dies before recording `PAID`, the order remains `PAYING` forever. A mirror delay exceeding §8’s 15 seconds creates the same uncertainty. `REFUND_DUE` is also excluded from startup recovery. “Once per order” does not prevent a second refund after a crash between successful submission and the database update.

   **Fix:** persist payment and refund transaction identities before submission. Recover `PAYING` and `REFUND_DUE` by reconciling those identities; distinguish uncertain settlement from confirmed failure. Test crashes immediately before and after each external transaction.

   Severity: High  
   Blocks: yes

3. **The signer library is not a security boundary.** ARCHITECTURE §§2 and 13 place the signer, private keys, HTTP handlers and LLM integration inside the same agent process. Code executing in that process can read its secrets or invoke the SDK directly, bypassing the library’s allowlists, caps and stop switch. An import restriction does not enforce the promised isolation.

   **Fix:** run signing in a separate process with separate secret access. Expose only constrained operations, enforce durable spending limits there, and validate refund eligibility against settlement evidence rather than trusting arbitrary writable order fields.

   Severity: High  
   Blocks: yes

4. **Payment verification does not identify a unique settlement or purchaser.** ARCHITECTURE §3 explicitly documents three records sharing a transaction ID, but §8 treats fetching that ID as fetching one transaction. It then reads “the debited account” without distinguishing the customer’s debit from facilitator fee debits. The indexer’s normalization rules do not automatically apply to this separate verifier. Choosing the wrong record or debit can misattribute the purchase and send its refund to the wrong account.

   **Fix:** specify a shared settlement matcher: expected network, successful record, exact asset and recipient credit, and a uniquely identified matching economic debit. Handle parent/child records explicitly, persist the selected network and consensus timestamp, and reject ambiguous movements.

   Severity: High  
   Blocks: yes

5. **The ledger cannot reconcile under its stated accounting rules.** ARCHITECTURE §10 compares the sum of ledger entries with the account balance change, although builder-paid subsidies and inference expenses need not move that balance. Owner draws (§11) and unsolicited inbound (§6) also lack permitted ledger kinds. Furthermore, publishing one HCS message for every network-fee entry creates another fee requiring another message; there is no finite publication point under that literal rule.

   **Fix:** separate on-ledger cash movements from economic expenses and subsidies. Add explicit draw and unsolicited-transfer kinds. Reconcile per asset at a fixed consensus cutoff, and account for publication fees in a subsequent bounded batch rather than recursively publishing each fee.

   Severity: High  
   Blocks: yes

6. **Free testnet traffic can monopolize the paid service.** ARCHITECTURE §7 limits concurrency and reports per subject, but provides no maximum window end, queue bound, atomic resource reservation or separate capacity for mainnet. An attacker can rotate subjects and request future windows, occupying both workers until each ten-minute refund deadline. The LLM budget does not protect worker availability, mirror-node capacity or refund fees.

   **Fix:** reject unsupported or future windows before payment, reserve capacity and signing budget atomically, bound unpaid orders and queue length, and reserve mainnet capacity independently of testnet. Exercise the limits with rotating subjects and stalled dependencies, not just twenty ordinary orders.

   Severity: High  
   Blocks: yes

7. **The paid-input fallback does not preserve qualification.** PLAN A10 and Q1 require a consumed input paid for by the CPA, but PLAN §15 fallback (c) has the builders pay and records a subsidy. That records an expense honestly; it does not demonstrate that the agent paid for its input. Whether HCS fees alone suffice remains explicitly unanswered, so the fallback cannot currently support the qualification gate.

   **Fix:** commit by A10’s deadline to an executable CPA-funded purchase or documented reimbursement, complete the transfer and consume the input in a report. Treat a subsidy-only path as an unmet requirement unless HCS spending has been confirmed sufficient.

   Severity: High  
   Blocks: yes

8. **The schedule places launch prerequisites after launch.** The linked `docs/diagrams/timeline.mmd` schedules A7–A11—HCS, ledger, signer, input and limits—through Dec 5 01:00, nine hours after M2’s public paid-report deadline. Board/pages/hosting work runs eight hours past M2. It also overlaps four hours of implementation work for each owner. Separately, ARCHITECTURE §13 requires restart checks before the first outside customer, while PLAN places completed recovery and refunds at M3, after Q1.

   **Fix:** rewrite the schedule around one deployable slice. Put signing, payment recovery, limits and reconciliation before outside payments; defer board expansion and lookup work. Remove overlapping allocations and budget explicit sleep, integration and outreach time.

   Severity: High  
   Blocks: no

9. **The repeat-order shortcut discloses private reports.** ARCHITECTURE §7 promises third-party reports remain private to their purchaser, but also returns an existing report for any repeat order on the subject before taking payment. After one buyer commissions a private report, another caller can request that subject and receive it through this shortcut. An unguessable report URL would not prevent that disclosure.

   **Fix:** distinguish reusable public evidence from purchaser-specific reports. Require purchaser authorization for private status and report access. Include network, window, versions and visibility in cache decisions; never return a private report merely because the subject matches.

   Severity: High  
   Blocks: no

10. **Allowance spending can authorize permanent publication without consent.** ARCHITECTURE §8 correctly denies profile claims for executor payments, but §7 still publishes the report whenever the debited account equals the subject. An allowance-based purchase can therefore trigger a public HCS record about the subject without the explicit authorization required for even a display-name claim. This defeats the stated protection against third-party publication.

   **Fix:** require an explicit, order-bound authorization from the subject for public publication, covering the report window and publication policy. Keep the report private when that authorization is absent, regardless of which account supplied payment funds.

   Severity: High  
   Blocks: no

11. **Creating six accounts disables the sibling-account rule.** ARCHITECTURE §6 automatically treats any creator with more than five observed creations as an intermediary. An attacker can create a seller and its paying siblings under one account, expose six creations to the indexer, and disable R1b. R0, R1a and R1c need not apply because the common parent is neither seller nor purchaser. Additional observed creations can also change earlier classifications.

   **Fix:** treat creation count as an indicator, not an automatic intermediary exemption. Require documented intermediary evidence, and pin the intermediary classification and evidence snapshot used by each report.

   Severity: Medium  
   Blocks: no

Recommendation: revise the critical service path before implementation because the event-based watermark can prevent every recent paid report from completing even when indexing is fully caught up.
VERDICT: FINDINGS
