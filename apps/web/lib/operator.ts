// The CPA agent runs this board and is also a hackathon entry, so it is not ranked
// (docs/PLAN.md section 13, rule 2). Its account is named here so the board can leave it
// out of the ranking and say so. It is an account id, never a key.

import type { AccountId, Network } from "@fortune402/shared";

/** The live deployment's accounts, as in `.env.example`. A network without one has no operator yet. */
const DEPLOYED: Record<Network, AccountId | null> = {
  testnet: "0.0.11741726",
  mainnet: null,
};

/** The operator's account on a network: the agent's own setting when present, else the deployed one. */
export function operatorAccount(network: Network): AccountId | null {
  const fromEnv = network === "testnet" ? process.env.CPA_TESTNET_ACCOUNT_ID : process.env.CPA_MAINNET_ACCOUNT_ID;
  const id = fromEnv?.trim() || DEPLOYED[network];
  return id && /^\d{1,5}\.\d{1,10}\.\d{1,12}$/.test(id) ? id : null;
}
