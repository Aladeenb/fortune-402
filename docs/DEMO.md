# Demo script (two minutes)

One paid report, from the board to its fingerprint on Hedera. Recorded on Hedera testnet with
a buyer account that neither of us created or funded; otherwise the books will rightly mark the
sale as related-party.

## Before recording

- A buyer account with about 3 HBAR: `BUYER_ACCOUNT_ID` and `BUYER_PRIVATE_KEY` in `.env`.
- Pick the subject: an account on the testnet board with some revenue and at least one link.
- Check `https://fortune-402.vercel.app/agent/health` says `"ok": true` and `"signer": "ok"`.
- Browser at 1320 px wide, terminal beside it with a large font.

## Script

| Time | Screen | Say |
|---|---|---|
| 0:00 | The board, mainnet | "About half of x402 volume is self-dealing, by Artemis's estimate. Nobody says which half. On Hedera every x402 payment goes through a facilitator, so the mirror node has all of them. This board reads every one." |
| 0:15 | Point at the related-party column, then a payer chip | "Revenue an agent paid itself is set aside, but only on account-creation evidence: the seller created or funded the payer, or both share a creator. A payment sent later can never create a link, so nobody can frame a competitor." |
| 0:30 | Open an account page | "Every figure links to its evidence on HashScan. Amber chips are indicators: they are shown, never used to move revenue." |
| 0:40 | Switch to testnet, click "Order a review" for the subject | "The board is free. A full review of one account is a paid agent. You order it here, or another agent can call the same API." |
| 0:50 | The order page, then the terminal: paste the command it shows and run it | "It's paid with x402: 2 HBAR, signed by the buyer, settled by the Blocky402 facilitator." |
| 1:05 | Terminal shows the order paid, then the report link | "The agent doesn't trust the facilitator's answer. It reads the payment back from the mirror node before it does any work." |
| 1:15 | The report page | "The report: what came from outside payers, what came from related accounts, what the account paid in fees, and what we could not classify. And its limits: this is a limited-scope review, not an audit." |
| 1:30 | Click the report's HCS fingerprint, show the message on HashScan | "If the account owner paid for it, the report is public, and its SHA-256 goes to a Hedera Consensus Service topic. Anyone can check that the report hasn't changed." |
| 1:40 | The agent's books (`/cpa`), the new receipt at the top | "The agent is an account like the ones it ranks. Every entry in its books is published to HCS and checked against its real balance, so its own profit is as checkable as anyone's." |
| 1:55 | Back to the board | "Fortune 402: observed x402 revenue on Hedera, with the evidence attached." |

## If something goes wrong

- The order stays "being confirmed": the mirror node is a few seconds behind; wait and refresh.
- The agent is busy (`503`): wait 30 seconds and run the command again; nothing was charged.
- A job fails after payment: the agent refunds it within ten minutes. Say so on camera if it happens; it's a feature.
