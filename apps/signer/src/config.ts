// Signer configuration. This is the only module in the repo that reads private keys.
// Rules (docs/ARCHITECTURE.md section 11): keys come from the host's secret store through
// the environment, differ per network, and are never logged. No error message built here
// contains a key value.
import { readFileSync } from "node:fs";
import { AccountId, PrivateKey } from "@hiero-ledger/sdk";
import { FACILITATORS, HBAR, USDC } from "@fortune402/shared";
import type { Network } from "@fortune402/shared";

/** Per-network refund caps. Amounts are integers in the asset's smallest unit. */
export interface NetworkLimits {
  /** Largest single HBAR refund, in tinybars. */
  maxRefundTinybar: bigint;
  /** Total HBAR refunded per UTC day, in tinybars. */
  dailyRefundTinybar: bigint;
  /** Largest single USDC refund, in its smallest unit. 0 refuses token refunds. */
  maxRefundTokenRaw: bigint;
  /** Total refunded per UTC day for any one HTS token. */
  dailyRefundTokenRaw: bigint;
}

export interface NetworkKeys {
  network: Network;
  accountId: AccountId;
  /** Signs transfers from the CPA account. ECDSA, per the plan (A2). */
  accountKey: PrivateKey;
  /** Submit key for our HCS topics. Must differ from the account key. Optional until A2 creates the topics. */
  submitKey: PrivateKey | null;
  /** Our two HCS topics (docs/ARCHITECTURE.md section 10). Null until A2 creates them. */
  reportTopicId: string | null;
  ledgerTopicId: string | null;
  limits: NetworkLimits;
  /** Fee-payer accounts of the x402 facilitators. Only payments they settled are refundable. */
  facilitators: string[];
  /** Assets a refund may be paid in: HBAR and the network's USDC. Neither has custom fees. */
  refundableAssets: string[];
}

/** One entry of the hand-maintained provider allowlist (SIGNER_PROVIDERS_FILE). */
export interface Provider {
  id: string;
  network: Network;
  accountId: string;
  /** "0.0.0" for HBAR, otherwise an HTS token id. */
  asset: string;
  maxPerPaymentRaw: bigint;
  /** Total per UTC day to this provider. Defaults to five times maxPerPaymentRaw. */
  maxDailyRaw: bigint;
}

export interface SignerConfig {
  host: string;
  port: number;
  /** Bearer token the agent must send. The signer refuses to start without it. */
  token: string;
  /** Stop switch: when true the signer answers /health and refuses every signing request. */
  disabled: boolean;
  networks: Partial<Record<Network, NetworkKeys>>;
  /** Where the signer keeps its own durable record (caps used, refunds, payments). */
  stateDir: string;
  /** Topic messages per network per UTC day. */
  dailyMessageCap: number;
  /** Input payments per network per UTC day, across all providers. */
  dailyInputPaymentCap: number;
  /** Maximum fee set on every transaction the signer sends, in tinybars. */
  maxFeeTinybar: bigint;
  providers: Provider[];
}

type Env = Record<string, string | undefined>;

const NETWORKS: Network[] = ["testnet", "mainnet"];
const ENTITY_ID = /^\d+\.\d+\.\d+$/;
const UINT = /^\d{1,15}$/; // far below 2^53, so amounts stay exact as JSON numbers too

export class ConfigError extends Error {}

function parsePrivateKey(name: string, value: string, ecdsaOnly: boolean): PrivateKey {
  const hex = value.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]+$/.test(hex)) throw new ConfigError(`${name} is not hex`);
  try {
    // 32 raw bytes: treat as ECDSA, the key type the plan uses. Longer: a DER encoding,
    // which names its own key type.
    if (hex.length === 64) return PrivateKey.fromStringECDSA(hex);
    const key = PrivateKey.fromStringDer(hex);
    if (ecdsaOnly && key.type !== "secp256k1") throw new ConfigError(`${name} must be an ECDSA key`);
    return key;
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    throw new ConfigError(`${name} could not be parsed as a private key`);
  }
}

function uint(env: Env, name: string, fallback: bigint): bigint {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  if (!UINT.test(raw)) throw new ConfigError(`${name} must be a whole number of at most 15 digits`);
  return BigInt(raw);
}

function topicId(env: Env, name: string): string | null {
  const raw = env[name]?.trim();
  if (!raw) return null;
  if (!ENTITY_ID.test(raw)) throw new ConfigError(`${name} is not a topic id like 0.0.1234`);
  return raw;
}

/** Account id, keys, topics and caps for one network, or null when it has no account or key set. */
export function loadNetwork(env: Env, network: Network): NetworkKeys | null {
  const prefix = `SIGNER_${network.toUpperCase()}_`;
  const accountRaw = env[`${prefix}ACCOUNT_ID`]?.trim();
  const keyRaw = env[`${prefix}PRIVATE_KEY`];
  const submitRaw = env[`${prefix}SUBMIT_KEY`];

  if (!accountRaw && !keyRaw && !submitRaw) return null;
  if (!accountRaw || !keyRaw) {
    throw new ConfigError(`${prefix}ACCOUNT_ID and ${prefix}PRIVATE_KEY must be set together`);
  }

  let accountId: AccountId;
  try {
    accountId = AccountId.fromString(accountRaw);
  } catch {
    throw new ConfigError(`${prefix}ACCOUNT_ID is not an account id like 0.0.1234`);
  }

  const accountKey = parsePrivateKey(`${prefix}PRIVATE_KEY`, keyRaw, true);
  const submitKey = submitRaw ? parsePrivateKey(`${prefix}SUBMIT_KEY`, submitRaw, false) : null;
  if (submitKey && submitKey.publicKey.equals(accountKey.publicKey)) {
    throw new ConfigError(`${prefix}SUBMIT_KEY must be a different key from ${prefix}PRIVATE_KEY`);
  }

  const reportTopicId = topicId(env, `${prefix}REPORT_TOPIC_ID`);
  const ledgerTopicId = topicId(env, `${prefix}LEDGER_TOPIC_ID`);
  if (reportTopicId && reportTopicId === ledgerTopicId) {
    throw new ConfigError(`${prefix}REPORT_TOPIC_ID and ${prefix}LEDGER_TOPIC_ID must be different topics`);
  }

  // Small defaults: the operating balance is meant to stay under 100 HBAR.
  const maxRefundTinybar = uint(env, `${prefix}MAX_REFUND_TINYBAR`, 500_000_000n); // 5 HBAR
  const maxRefundTokenRaw = uint(env, `${prefix}MAX_REFUND_TOKEN_RAW`, 1_000_000n); // 1 USDC
  const limits: NetworkLimits = {
    maxRefundTinybar,
    dailyRefundTinybar: uint(env, `${prefix}DAILY_REFUND_TINYBAR`, maxRefundTinybar * 4n),
    maxRefundTokenRaw,
    dailyRefundTokenRaw: uint(env, `${prefix}DAILY_REFUND_TOKEN_RAW`, maxRefundTokenRaw * 4n),
  };

  const facilitatorsRaw = env[`${prefix}FACILITATORS`]?.trim();
  const facilitators = facilitatorsRaw
    ? facilitatorsRaw.split(",").map((s) => s.trim()).filter(Boolean)
    : FACILITATORS.filter((f) => f.network === network).map((f) => f.feePayer);
  if (facilitators.some((id) => !ENTITY_ID.test(id))) {
    throw new ConfigError(`${prefix}FACILITATORS must be a comma-separated list of account ids`);
  }
  if (facilitators.includes(accountId.toString())) {
    throw new ConfigError(`${prefix}FACILITATORS must not contain our own account`);
  }
  return {
    network,
    accountId,
    accountKey,
    submitKey,
    reportTopicId,
    ledgerTopicId,
    limits,
    facilitators,
    refundableAssets: [HBAR, USDC[network]],
  };
}

/** Parse the provider allowlist. Errors name the entry and never echo the file. */
export function parseProviders(json: string, source = "SIGNER_PROVIDERS_FILE"): Provider[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new ConfigError(`${source} is not valid JSON`);
  }
  if (!Array.isArray(data)) throw new ConfigError(`${source} must be a JSON array of providers`);
  const seen = new Set<string>();
  return data.map((entry, i) => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const where = `${source} entry ${i}`;
    const str = (k: string) => (typeof e[k] === "string" ? (e[k] as string).trim() : "");
    const amount = (k: string): bigint | null => {
      if (e[k] === undefined) return null;
      if (typeof e[k] !== "string" || !UINT.test(e[k] as string)) {
        throw new ConfigError(`${where}: ${k} must be an integer string`);
      }
      return BigInt(e[k] as string);
    };

    const id = str("id");
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) {
      throw new ConfigError(`${where}: id must be 1 to 64 letters, digits, ".", "_" or "-"`);
    }
    const network = str("network");
    if (network !== "testnet" && network !== "mainnet") {
      throw new ConfigError(`${where}: network must be testnet or mainnet`);
    }
    if (seen.has(`${network}:${id}`)) throw new ConfigError(`${where}: duplicate provider id for ${network}`);
    seen.add(`${network}:${id}`);
    if (!ENTITY_ID.test(str("accountId"))) throw new ConfigError(`${where}: accountId is not like 0.0.1234`);
    if (!ENTITY_ID.test(str("asset"))) throw new ConfigError(`${where}: asset must be 0.0.0 (HBAR) or a token id`);
    const maxPerPaymentRaw = amount("maxPerPaymentRaw");
    if (maxPerPaymentRaw === null || maxPerPaymentRaw <= 0n) {
      throw new ConfigError(`${where}: maxPerPaymentRaw is required and must be above zero`);
    }
    const maxDailyRaw = amount("maxDailyRaw") ?? maxPerPaymentRaw * 5n;
    return { id, network, accountId: str("accountId"), asset: str("asset"), maxPerPaymentRaw, maxDailyRaw };
  });
}

function loadProviders(env: Env): Provider[] {
  const file = env.SIGNER_PROVIDERS_FILE?.trim();
  if (!file) return [];
  let json: string;
  try {
    json = readFileSync(file, "utf8");
  } catch {
    throw new ConfigError("SIGNER_PROVIDERS_FILE cannot be read");
  }
  return parseProviders(json);
}

export function loadConfig(env: Env = process.env): SignerConfig {
  const token = env.SIGNER_TOKEN?.trim() ?? "";
  if (token.length < 32) throw new ConfigError("SIGNER_TOKEN must be set to at least 32 characters");

  const port = Number(env.SIGNER_PORT ?? 8788);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new ConfigError("SIGNER_PORT is not a port number");

  const networks: SignerConfig["networks"] = {};
  for (const network of NETWORKS) {
    const keys = loadNetwork(env, network);
    if (keys) networks[network] = keys;
  }

  const testnet = networks.testnet;
  const mainnet = networks.mainnet;
  if (testnet && mainnet && testnet.accountKey.publicKey.equals(mainnet.accountKey.publicKey)) {
    throw new ConfigError("testnet and mainnet must use different account keys");
  }

  return {
    // Loopback by default: the signer must not be reachable from the internet.
    host: env.SIGNER_HOST?.trim() || "127.0.0.1",
    port,
    token,
    disabled: env.SIGNER_DISABLED === "1" || env.SIGNER_DISABLED === "true",
    networks,
    stateDir: env.SIGNER_STATE_DIR?.trim() || "./.signer-state",
    dailyMessageCap: Number(uint(env, "SIGNER_DAILY_MESSAGE_CAP", 500n)),
    dailyInputPaymentCap: Number(uint(env, "SIGNER_DAILY_INPUT_PAYMENT_CAP", 20n)),
    maxFeeTinybar: uint(env, "SIGNER_MAX_FEE_TINYBAR", 50_000_000n), // 0.5 HBAR
    providers: loadProviders(env),
  };
}

/** What the signer may say about itself. Public keys, account ids and topic ids only. */
export function describe(config: SignerConfig) {
  return {
    disabled: config.disabled,
    networks: Object.fromEntries(
      Object.values(config.networks).map((k) => [
        k.network,
        {
          accountId: k.accountId.toString(),
          accountPublicKey: k.accountKey.publicKey.toStringDer(),
          submitPublicKey: k.submitKey?.publicKey.toStringDer() ?? null,
          reportTopicId: k.reportTopicId,
          ledgerTopicId: k.ledgerTopicId,
        },
      ]),
    ),
  };
}
