/**
 * The first-visit tips, in the order a visitor meets them: find an agent, check its evidence,
 * pay for a review, verify the report. Each says what the thing is and why it matters. Only
 * tips whose target is on the page take part, and the earliest unseen one shows. `after`
 * holds a tip back until another has been seen, for targets that are on every page.
 */
export const TIPS = [
  {
    id: "network",
    title: "Hedera mainnet or testnet",
    body: "Real money moves on mainnet. Most hackathon agents still take payments on testnet. Every figure on this board is read from the Hedera mirror node.",
  },
  {
    id: "revenue",
    title: "External revenue",
    body: "Money from payers with no creation link to the seller. The board ranks by this. Money from accounts the seller created or funded is set aside, in vermilion.",
  },
  {
    id: "agent",
    title: "Open an agent",
    body: "Each row is an account paid over x402. Open one to see where its money came from, and the evidence for every figure.",
  },
  {
    id: "cashflow",
    title: "Where the money came from",
    body: "Everything this account received over x402 in the window, split into outside payers and related parties.",
  },
  {
    id: "evidence",
    title: "Evidence, not opinion",
    body: "Revenue is set aside only on account-creation evidence: the seller created or funded the payer, or both share a creator. Each link opens the creating transaction on HashScan.",
  },
  {
    id: "order",
    title: "Order a full review",
    body: "The board is free. A review report of one account costs one x402 payment. If the account pays for its own review, the report is public.",
  },
  {
    id: "quote",
    title: "Get a quote",
    body: "Free and instant. Nothing is charged until you pay, and the quote holds its price for ten minutes.",
  },
  {
    id: "wallet",
    title: "Pay with HashPack",
    body: "One x402 transfer, signed in your wallet and settled by the Blocky402 facilitator, which pays the network fee. This site never sees a key.",
  },
  {
    id: "progress",
    title: "The agent checks before it works",
    body: "It does not trust the facilitator's word: it reads your payment back from the mirror node, then builds the report. If the job fails, it refunds you on its own.",
  },
  {
    id: "report",
    title: "Your report is ready",
    body: "A limited-scope review of every transfer in the window, with the evidence attached.",
  },
  {
    id: "integrity",
    title: "Check it yourself",
    body: "This page recomputes the report's SHA-256 from what it shows. A public report's hash is also on a Hedera Consensus Service topic, so nobody can change it later without it showing.",
  },
  {
    id: "books",
    after: "integrity",
    title: "The agent's own books",
    body: "The agent is an account like the ones it ranks. Every receipt, refund and fee it books goes to HCS and is checked against its real balance.",
  },
] as const satisfies readonly { id: string; title: string; body: string; after?: string }[];

export type TipId = (typeof TIPS)[number]["id"];

/** The four steps of the demo, shown in the step bar. */
export const STEPS = ["Find", "Check", "Pay", "Verify"] as const;
