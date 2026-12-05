// Signer configuration. This is the only module in the repo that reads private keys.
// Rules (docs/ARCHITECTURE.md section 11): keys come from the host's secret store through
// the environment, differ per network, and are never logged. No error message built here
// contains a key value.
import { AccountId, PrivateKey } from "@hiero-ledger/sdk";
import type { Network } from "@fortune402/shared";

export interface NetworkKeys {
  network: Network;
  accountId: AccountId;
  /** Signs transfers from the CPA account. ECDSA, per the plan (A2). */
  accountKey: PrivateKey;
  /** Submit key for our HCS topics. Must differ from the account key. Optional until A2 creates the topics. */
  submitKey: PrivateKey | null;
}

export interface SignerConfig {
  host: string;
  port: number;
  /** Bearer token the agent must send. The signer refuses to start without it. */
  token: string;
  /** Stop switch: when true the signer answers /health and refuses every signing request. */
  disabled: boolean;
  networks: Partial<Record<Network, NetworkKeys>>;
}

type Env = Record<string, string | undefined>;

const NETWORKS: Network[] = ["testnet", "mainnet"];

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

function loadNetwork(env: Env, network: Network): NetworkKeys | null {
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
  return { network, accountId, accountKey, submitKey };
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
  };
}

/** What the signer may say about itself. Public keys and account ids only. */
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
        },
      ]),
    ),
  };
}
