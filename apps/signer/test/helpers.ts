// Fakes for the ledger and the mirror node, plus a small harness. No test touches the
// network, and every key is generated at run time and never written anywhere.
import { PrivateKey } from "@hiero-ledger/sdk";
import type { MirrorTransaction } from "@fortune402/books";
import type { Network } from "@fortune402/shared";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import type { Provider, SignerConfig } from "../src/config";
import { LedgerError, MirrorError, toMirrorTxId, VALID_SECONDS } from "../src/hedera";
import type { Ledger, MintedId, Mirror, TransferRequest } from "../src/hedera";
import { MemoryStore } from "../src/store";
import type { PublishResult, StateStore } from "../src/store";

export const TOKEN = "t".repeat(32);
export const US = "0.0.1234";
export const PAYER = "0.0.5001";
export const FACILITATOR = "0.0.7000";
export const REPORT_TOPIC = "0.0.8001";
export const LEDGER_TOPIC = "0.0.8002";
export const TOKEN_ID = "0.0.429274";
export const START_MS = Date.UTC(2026, 11, 5, 12, 0, 0);

export class Clock {
  ms = START_MS;
  now = () => this.ms;
  advance(ms: number) {
    this.ms += ms;
  }
}

export class FakeLedger implements Ledger {
  messages: { network: Network; topicId: string; message: string; transactionId: string }[] = [];
  transfers: (TransferRequest & { network: Network })[] = [];
  minted: string[] = [];
  /**
   * When set, the next transfer or message throws this status. "TIMEOUT" models an
   * unclear outcome: a message is taken by the network and then the call fails. Any
   * other status is a clear refusal before submission.
   */
  failNext: string | null = null;
  private seenIds = new Set<string>();

  constructor(private readonly clock: Clock) {}

  async submitMessage(network: Network, topicId: string, message: string, transactionId: string): Promise<PublishResult> {
    if (this.failNext) {
      const status = this.failNext;
      this.failNext = null;
      if (status === "TIMEOUT") this.messages.push({ network, topicId, message, transactionId });
      throw new LedgerError(`topic message failed: ${status}`, status !== "TIMEOUT");
    }
    this.messages.push({ network, topicId, message, transactionId });
    const n = this.messages.length;
    return {
      transactionId,
      topicId,
      sequenceNumber: String(n),
      consensusTimestamp: `${Math.floor(this.clock.ms / 1000) + 2}.${String(n).padStart(9, "0")}`,
    };
  }

  newTransactionId(_network: Network): MintedId {
    const n = this.minted.length + 1;
    const transactionId = `${US}@${Math.floor(this.clock.ms / 1000)}.${String(n).padStart(9, "0")}`;
    this.minted.push(transactionId);
    return { transactionId, validUntilMs: this.clock.ms + VALID_SECONDS * 1000 };
  }

  async transfer(network: Network, request: TransferRequest): Promise<"sent" | "duplicate"> {
    if (this.failNext) {
      const status = this.failNext;
      this.failNext = null;
      throw new LedgerError(`transfer failed: ${status}`);
    }
    if (this.seenIds.has(request.transactionId)) return "duplicate";
    this.seenIds.add(request.transactionId);
    this.transfers.push({ network, ...request });
    return "sent";
  }
}

export class FakeMirror implements Mirror {
  byTimestamp = new Map<string, MirrorTransaction[]>();
  byTxId = new Map<string, MirrorTransaction[]>();
  topicMessages = new Map<string, { topicId: string; sequenceNumber: string }>();
  /** Newest consensus timestamp the mirror node has ingested. Null: it cannot say. */
  latest: string | null = null;
  down = false;
  lookups = 0;

  async latestConsensusTs(_network: Network): Promise<string | null> {
    this.lookups += 1;
    if (this.down) throw new MirrorError("mirror node could not be reached");
    return this.latest;
  }

  async getTopicMessage(_network: Network, ts: string) {
    this.lookups += 1;
    if (this.down) throw new MirrorError("mirror node could not be reached");
    return this.topicMessages.get(ts) ?? null;
  }

  /** The mirror node has ingested everything up to the clock's current time. */
  caughtUpTo(clock: Clock) {
    this.latest = `${Math.floor(clock.ms / 1000)}.000000000`;
  }

  async getByTimestamp(_network: Network, ts: string): Promise<MirrorTransaction[]> {
    this.lookups += 1;
    if (this.down) throw new MirrorError("mirror node could not be reached");
    return this.byTimestamp.get(ts) ?? [];
  }

  async getByTransactionId(_network: Network, transactionId: string): Promise<MirrorTransaction[]> {
    this.lookups += 1;
    if (this.down) throw new MirrorError("mirror node could not be reached");
    return this.byTxId.get(toMirrorTxId(transactionId)) ?? [];
  }

  addPayment(record: MirrorTransaction) {
    this.byTimestamp.set(record.consensus_timestamp, [record]);
  }

  /** Make a transaction id visible on the mirror node with the given result. */
  showTransaction(transactionId: string, result = "SUCCESS") {
    const id = toMirrorTxId(transactionId);
    this.byTxId.set(id, [
      { consensus_timestamp: "1796472100.000000001", transaction_id: id, name: "CRYPTOTRANSFER", result, nonce: 0 },
    ]);
  }
}

export const PAYMENT_TS = "1796472000.123456789";

/** A facilitator-settled HBAR payment of 2 HBAR from PAYER to US. */
export function hbarPayment(overrides: Partial<MirrorTransaction> = {}): MirrorTransaction {
  return {
    consensus_timestamp: PAYMENT_TS,
    transaction_id: `${FACILITATOR}-1796471990-000000001`,
    name: "CRYPTOTRANSFER",
    result: "SUCCESS",
    nonce: 0,
    transfers: [
      { account: FACILITATOR, amount: -100_000 },
      { account: "0.0.3", amount: 5_000 },
      { account: "0.0.98", amount: 95_000 },
      { account: PAYER, amount: -200_000_000 },
      { account: US, amount: 200_000_000 },
    ],
    token_transfers: [],
    ...overrides,
  };
}

export const PROVIDERS: Provider[] = [
  { id: "llm", network: "testnet", accountId: "0.0.6001", asset: "0.0.0", maxPerPaymentRaw: 100_000_000n, maxDailyRaw: 250_000_000n },
];

export function testConfig(env: Record<string, string> = {}, extra: Partial<SignerConfig> = {}): SignerConfig {
  const config = loadConfig({
    SIGNER_TOKEN: TOKEN,
    SIGNER_TESTNET_ACCOUNT_ID: US,
    SIGNER_TESTNET_PRIVATE_KEY: PrivateKey.generateECDSA().toStringRaw(),
    SIGNER_TESTNET_SUBMIT_KEY: PrivateKey.generateECDSA().toStringRaw(),
    SIGNER_TESTNET_REPORT_TOPIC_ID: REPORT_TOPIC,
    SIGNER_TESTNET_LEDGER_TOPIC_ID: LEDGER_TOPIC,
    SIGNER_TESTNET_FACILITATORS: FACILITATOR,
    ...env,
  });
  return { ...config, providers: PROVIDERS, ...extra };
}

export interface Harness {
  config: SignerConfig;
  clock: Clock;
  ledger: FakeLedger;
  mirror: FakeMirror;
  store: StateStore;
  post(path: string, body: unknown, token?: string | null): Promise<{ status: number; body: any }>;
}

export function harness(opts: { env?: Record<string, string>; config?: Partial<SignerConfig>; store?: StateStore } = {}): Harness {
  const config = testConfig(opts.env, opts.config);
  const clock = new Clock();
  const ledger = new FakeLedger(clock);
  const mirror = new FakeMirror();
  const store = opts.store ?? new MemoryStore();
  const app = createApp(config, { store, ledger, mirror, now: clock.now });
  return {
    config,
    clock,
    ledger,
    mirror,
    store,
    async post(path, body, token = TOKEN) {
      const res = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
  };
}
