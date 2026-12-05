import { FACILITATORS, HBAR } from "@fortune402/shared";
import type { AccountId, AssetId, Network } from "@fortune402/shared";

// Everything the agent reads from the environment. It holds no keys: the only secret
// here is the bearer token for the signer.

export interface NetworkConfig {
  network: Network;
  /** The CPA account that receives payments. The agent never signs for it. */
  payTo: AccountId;
  asset: AssetId;
  /** Price of one report, integer string in the asset's smallest unit. */
  priceRaw: string;
  /** Price of one paid lookup. */
  lookupPriceRaw: string;
  facilitatorUrl: string;
  /** The facilitator's fee payer: it pays the network fee and appears in the transaction id. */
  feePayer: AccountId;
  /**
   * Accounts whose transfers in are capital we put in ourselves, on top of the funding
   * that created the account. Empty by default: we do not top up.
   */
  capitalAccounts: AccountId[];
  /** Accounts of the people who run the CPA. A transfer out to one of them is an owner draw. */
  ownerAccounts: AccountId[];
  /** Our own accounts, such as a test buyer. Revenue from them is shown apart from external revenue. */
  relatedAccounts: AccountId[];
}

export interface AgentConfig {
  port: number;
  /** Base URL clients reach the agent at; used in pay, status and report URLs. */
  publicUrl: string;
  signerUrl: string;
  signerToken: string;
  networks: Partial<Record<Network, NetworkConfig>>;
  orderTtlMs: number;
  /** A job that has not delivered this long after payment is refunded. */
  jobDeadlineMs: number;
  maxUnpaidOrders: number;
  maxQueuedJobs: number;
  /** Jobs run at once, per network. */
  jobConcurrency: number;
  transactionCap: number;
  leaseMs: number;
  maxJobAttempts: number;
  /** How often and how long to look for a settled payment on the mirror node before answering. */
  confirmAttempts: number;
  confirmDelayMs: number;
  /** Set to switch the note writer on. Absent: reports ship without a note. */
  noteApiKey: string | null;
  /** How often the ledger is read back from the mirror node and reconciled. */
  ledgerReconcileMs: number;
}

export const FACILITATOR_URLS: Record<Network, string> = {
  testnet: "https://api.testnet.blocky402.com",
  mainnet: "https://api.blocky402.com",
};

const ID = /^\d+\.\d+\.\d+$/;
const UINT = /^\d+$/;

function intString(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const v = env[name]?.trim() || fallback;
  if (!UINT.test(v)) throw new Error(`${name} must be an integer string in the smallest unit, got "${v}"`);
  return v;
}

function entityId(env: NodeJS.ProcessEnv, name: string, fallback?: string): string | undefined {
  const v = env[name]?.trim() || fallback;
  if (v !== undefined && !ID.test(v)) throw new Error(`${name} must look like 0.0.1234, got "${v}"`);
  return v;
}

function idList(env: NodeJS.ProcessEnv, name: string): string[] {
  const list = (env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const v of list) if (!ID.test(v)) throw new Error(`${name} must be a comma-separated list of ids like 0.0.1234, got "${v}"`);
  return [...new Set(list)];
}

function seconds(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const v = Number(raw);
  if (!Number.isInteger(v) || v < min) throw new Error(`${name} must be a whole number of seconds, at least ${min}, got "${raw}"`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const wanted = (env.HEDERA_NETWORKS ?? "testnet")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is Network => s === "testnet" || s === "mainnet");
  const networks: Partial<Record<Network, NetworkConfig>> = {};
  for (const network of wanted) {
    const NET = network.toUpperCase();
    const payTo = entityId(env, `CPA_${NET}_ACCOUNT_ID`);
    // A network without a CPA account takes no orders; the rest of the agent still runs.
    if (!payTo) continue;
    const blocky = FACILITATORS.find((f) => f.network === network && f.name === "Blocky402");
    const feePayer = entityId(env, `FACILITATOR_${NET}_FEE_PAYER`, blocky?.feePayer);
    if (!feePayer) throw new Error(`FACILITATOR_${NET}_FEE_PAYER is required`);
    networks[network] = {
      network,
      payTo,
      asset: entityId(env, `REPORT_ASSET_${NET}`, HBAR)!,
      priceRaw: intString(env, `REPORT_PRICE_${NET}_RAW`, "200000000"),
      lookupPriceRaw: intString(env, `LOOKUP_PRICE_${NET}_RAW`, "10000000"),
      facilitatorUrl: (env[`FACILITATOR_${NET}_URL`]?.trim() || FACILITATOR_URLS[network]).replace(/\/+$/, ""),
      feePayer,
      capitalAccounts: idList(env, `CPA_${NET}_CAPITAL_ACCOUNTS`),
      ownerAccounts: idList(env, `CPA_${NET}_OWNER_ACCOUNTS`),
      relatedAccounts: idList(env, `CPA_${NET}_RELATED_ACCOUNTS`),
    };
  }
  const port = Number(env.AGENT_PORT ?? 8787);
  return {
    port,
    publicUrl: (env.AGENT_PUBLIC_URL?.trim() || `http://127.0.0.1:${port}`).replace(/\/+$/, ""),
    signerUrl: (env.SIGNER_URL?.trim() || "http://127.0.0.1:8788").replace(/\/+$/, ""),
    signerToken: env.SIGNER_TOKEN ?? "",
    networks,
    orderTtlMs: 15 * 60_000,
    // Ten minutes. The override is for testing the refund path and nothing else.
    jobDeadlineMs: seconds(env, "JOB_DEADLINE_SECONDS", 600, 5) * 1000,
    maxUnpaidOrders: 20,
    maxQueuedJobs: 10,
    jobConcurrency: 2,
    transactionCap: 2000,
    leaseMs: 2 * 60_000,
    maxJobAttempts: 40,
    confirmAttempts: 8,
    confirmDelayMs: 1500,
    noteApiKey: env.NOTE_LLM_API_KEY?.trim() || null,
    ledgerReconcileMs: seconds(env, "LEDGER_RECONCILE_SECONDS", 180, 10) * 1000,
  };
}
