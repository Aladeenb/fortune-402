// One-off helper for a person setting the signer up (task A2). Run it by hand:
//
//   pnpm --filter @fortune402/signer run keygen
//   pnpm --filter @fortune402/signer run setup -- --network testnet
//
// Keys are printed to the terminal only. Nothing here writes a key to a file, and
// nothing here is reachable from the HTTP server.
import { pathToFileURL } from "node:url";
import { PrivateKey } from "@hiero-ledger/sdk";
import type { PublicKey } from "@hiero-ledger/sdk";
import type { Network } from "@fortune402/shared";
import { ConfigError, loadNetwork } from "./config";
import type { NetworkKeys } from "./config";
import { hashscanUrl, LedgerError, SdkLedger } from "./hedera";

/** Creating a topic cost 0.45 HBAR on testnet on Dec 5, 2026; this leaves room for a lower HBAR price. */
const TOPIC_CREATE_MAX_FEE_TINYBAR = 500_000_000n; // 5 HBAR

type Env = Record<string, string | undefined>;
type Print = (line: string) => void;

export interface TopicCreator {
  createTopic(network: Network, memo: string, submitKey: PublicKey, maxFeeTinybar: bigint): Promise<string>;
  close?(): void;
}

export class UsageError extends Error {}

const USAGE = `usage:
  keygen                      print a fresh ECDSA key pair
  setup --network <testnet|mainnet>
                              create the report and ledger topics for that network`;

function printKey(print: Print, label: string, envName: string, key: PrivateKey): void {
  print(`${label} (ECDSA). Store this in your secret store now. It is shown once and saved nowhere.`);
  print(`  ${envName}=${key.toStringRaw()}`);
  print(`  public key (safe to share): ${key.publicKey.toStringDer()}`);
}

export function keygen(print: Print): void {
  printKey(print, "New private key", "PRIVATE_KEY", PrivateKey.generateECDSA());
  print("Never paste it into a file in this repo, a chat or an issue.");
}

function networkArg(args: string[]): Network {
  const i = args.indexOf("--network");
  const value = i === -1 ? undefined : args[i + 1];
  if (value !== "testnet" && value !== "mainnet") throw new UsageError("setup needs --network testnet or --network mainnet");
  return value;
}

export async function setup(
  args: string[],
  env: Env,
  print: Print,
  makeCreator: (keys: NetworkKeys) => TopicCreator = (keys) =>
    new SdkLedger({ [keys.network]: keys }, TOPIC_CREATE_MAX_FEE_TINYBAR),
): Promise<void> {
  const network = networkArg(args);
  const prefix = `SIGNER_${network.toUpperCase()}_`;
  const keys = loadNetwork(env, network);
  if (!keys) throw new UsageError(`set ${prefix}ACCOUNT_ID and ${prefix}PRIVATE_KEY in the environment first`);

  let submitKey = keys.submitKey;
  if (!submitKey) {
    submitKey = PrivateKey.generateECDSA();
    printKey(print, `No ${prefix}SUBMIT_KEY in the environment, so a new submit key was generated`, `${prefix}SUBMIT_KEY`, submitKey);
    print("");
  }

  const creator = makeCreator(keys);
  const lines: string[] = [];
  try {
    for (const kind of ["report", "ledger"] as const) {
      const envName = `${prefix}${kind.toUpperCase()}_TOPIC_ID`;
      const existing = kind === "report" ? keys.reportTopicId : keys.ledgerTopicId;
      if (existing) {
        print(`${kind} topic: ${envName} is already set to ${existing}, not creating another`);
        continue;
      }
      const topicId = await creator.createTopic(
        network,
        `fortune-402 ${kind} topic (${network})`,
        submitKey.publicKey,
        TOPIC_CREATE_MAX_FEE_TINYBAR,
      );
      print(`${kind} topic created: ${topicId}  ${hashscanUrl(network, "topic", topicId)}`);
      lines.push(`${envName}=${topicId}`);
    }
  } finally {
    creator.close?.();
  }

  if (lines.length > 0) {
    print("");
    print("Add these lines to the signer's environment (topic ids are public):");
    for (const line of lines) print(line);
  }
  print(`CPA account: ${hashscanUrl(network, "account", keys.accountId.toString())}`);
  print("The topics have no admin key: they cannot be changed or deleted, and only the submit key can write to them.");
}

export async function main(argv: string[], env: Env = process.env, print: Print = console.log): Promise<number> {
  // pnpm may pass the "--" separator through.
  const args = argv.filter((a) => a !== "--");
  try {
    if (args[0] === "keygen") keygen(print);
    else if (args[0] === "setup") await setup(args.slice(1), env, print);
    else throw new UsageError(USAGE);
    return 0;
  } catch (err) {
    const known = err instanceof UsageError || err instanceof ConfigError || err instanceof LedgerError;
    console.error(`signer: ${known ? err.message : "failed"}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.argv.slice(2)));
}
