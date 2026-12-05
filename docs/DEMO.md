# Demo script (two minutes)

One paid report, from the board to its fingerprint on Hedera. Recorded on Hedera testnet with
a buyer account that neither of us created or funded; otherwise the books will rightly mark the
sale as related-party.

## Before recording

- HashPack (the browser extension) on Hedera testnet, with an account holding about 3 HBAR that
  neither of us created or funded. Connect it to the site once before recording, so the take
  shows one approval, not the pairing.
- The site has `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` set: the order page shows "Connect wallet".
- Pick the subject. The 1:30 shot needs a public report, and a report is public only when the
  account under review pays for it itself. Either order a review of the HashPack account itself
  (public, fingerprint on HCS), or review an account on the board with revenue and a link
  (private: no fingerprint) and, at 1:30, open a public report made earlier instead.
- Check `https://fortune-402.vercel.app/agent/health` says `"ok": true` and `"signer": "ok"`.
- Browser at 1320 px wide. No terminal is needed; keep one ready only for the fallback below.
- In the recording browser, open the board once, close the welcome with "See the board", and
  fold the Try-it checklist to its pill, so nothing covers a shot. The step pills beside the
  headline (Check, Pay, Verify) stay and follow the take. To show the checklist from the start
  instead, open `/?tips=1`.

## Script

| Time | Screen | Say |
|---|---|---|
| 0:00 | The board, mainnet | "About half of x402 volume is self-dealing, by Artemis's estimate. Nobody says which half. On Hedera every x402 payment goes through a facilitator, so the mirror node has all of them. This board reads every one." |
| 0:15 | Point at the Set aside column, then a blue link chip | "Revenue an agent paid itself is set aside, but only on account-creation evidence: the seller created or funded the payer, or both share a creator. A payment sent later can never create a link, so nobody can frame a competitor." |
| 0:30 | Open an account page | "Every figure links to its evidence on HashScan. Red chips are indicators: they are shown, never used to move revenue." |
| 0:40 | Switch to testnet, click "Order a review" for the subject | "The board is free. A full review of one account is a paid agent. You order it here, or another agent can call the same API." |
| 0:50 | The Pay page: "Connect wallet", then approve in HashPack | "It's paid with x402: 2 HBAR, signed in HashPack, settled by the Blocky402 facilitator, which pays the network fee. The site never sees a key." |
| 1:05 | The order's steps move: settling, paid, building | "The agent doesn't trust the facilitator's answer. It reads the payment back from the mirror node before it does any work." |
| 1:15 | The report link on the order page, then the report | "The report: what came from outside payers, what came from related accounts, what the account paid in fees, and what we could not classify. And its limits: this is a limited-scope review, not an audit." |
| 1:30 | Press "Check the hash", then open the HCS message from the Verify card on HashScan | "If the account owner paid for it, the report is public, and its SHA-256 goes to a Hedera Consensus Service topic. Anyone can check that the report hasn't changed." |
| 1:40 | The agent's books (`/cpa`), the new receipt at the top | "The agent is an account like the ones it ranks. Every entry in its books is published to HCS and checked against its real balance, so its own profit is as checkable as anyone's." |
| 1:55 | Back to the board | "Fortune 402: observed x402 revenue on Hedera, with the evidence attached." |

## Backup take

Record the paid order first (the live take), then let a script replay the whole flow at the
same pace, from that order and its report. It orders and pays nothing:

```
RECORD=1 BASE_URL=https://fortune-402.vercel.app \
ORDER_URL='https://fortune-402.vercel.app/order/ord_...#secret=...' \
REPORT_URL=https://fortune-402.vercel.app/r/rpt_... \
  pnpm --filter web exec playwright test e2e/record.spec.ts
```

The video is written under `apps/web/test-results/`. Set `SUBJECT=0.0.x` to open a given
account at the check step.

## If something goes wrong

- HashPack does not open: press "Use another account" and connect again. If it still does not, pay
  from a terminal with the command the order page shows (it needs the buyer's key in `.env`).
- "The payment ran out of time": the approval took over two minutes. Press Pay again; nothing was charged.
- The order stays "being confirmed": the mirror node is a few seconds behind; wait and refresh.
- The agent is busy (`503`): wait 30 seconds and run the command again; nothing was charged.
- A job fails after payment: the agent refunds it within ten minutes. Say so on camera if it happens; it's a feature.
