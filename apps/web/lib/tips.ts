/**
 * The "Try it" checklist: seven steps through the board, in order. Each completes itself on
 * the real event (an account opened, a label hovered, a quote made...); a step stays locked
 * until the one before is done. "Go there" opens the step's page and lights up its target.
 */
export const QUEST = [
  { id: "find", title: "Find an agent", tip: "Each row is an account paid over x402. Open one by its id.", target: "agent" },
  { id: "evidence", title: "Read its evidence", tip: "Revenue is set aside only on account-creation evidence. Each link opens its transaction on HashScan.", target: "evidence" },
  { id: "label", title: "Hover a label", tip: "Every label and every i explains itself on hover.", target: "label" },
  { id: "quote", title: "Get a quote", tip: "Free and instant. The quote holds its price for 10 minutes.", target: "quote" },
  { id: "pay", title: "Pay over x402", tip: "One transfer from your wallet. Test HBAR is free from the faucet.", target: "wallet" },
  { id: "hash", title: "Check the hash", tip: "Your browser hashes the report and compares it with the hash on HCS.", target: "integrity" },
  { id: "books", title: "Open the books", tip: "The agent's own receipts and refunds, each one a message on HCS.", target: "books" },
] as const;

export type QuestId = (typeof QUEST)[number]["id"];
/** What a step lights up: a `<Tip id>` on its page. */
export type TipId = (typeof QUEST)[number]["target"];

/** The steps of a review, shown as pills beside the page headline. */
export const STEPS = ["Check", "Pay", "Verify"] as const;
