// Everything that touches the Hedera network sits behind two small interfaces, so the
// operations can be tested with fakes: `Ledger` sends transactions, `Mirror` reads the
// public mirror node. Errors raised here carry a status name only, never a key.
import {
  Client,
  Hbar,
  PrecheckStatusError,
  PublicKey,
  ReceiptStatusError,
  Status,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  TransactionId,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import type { MirrorTransaction } from "@fortune402/books";
import { HBAR } from "@fortune402/shared";
import type { Network } from "@fortune402/shared";
import type { NetworkKeys } from "./config";
import type { PublishResult } from "./store";

/** How long a transaction id stays valid after its start time. The network allows up to 180 s. */
export const VALID_SECONDS = 120;

export interface MintedId {
  /** SDK form, "0.0.X@seconds.nanos". */
  transactionId: string;
  validUntilMs: number;
}

export interface TransferRequest {
  /** The transfer is sent under exactly this id, so sending it twice cannot pay twice. */
  transactionId: string;
  to: string;
  /** "0.0.0" for HBAR, otherwise an HTS token id. */
  asset: string;
  amountRaw: string;
  memo: string;
}

export interface Ledger {
  /**
   * Submit one HCS message under a fixed transaction id, signed with the submit key and
   * paid for by the CPA account. Throws LedgerError; its `rejectedBeforeSubmission` says
   * whether the network clearly refused the transaction before taking it.
   */
  submitMessage(network: Network, topicId: string, message: string, transactionId: string): Promise<PublishResult>;
  /** A fresh transaction id paid for by the CPA account. Nothing is sent. */
  newTransactionId(network: Network): MintedId;
  /**
   * Send a transfer from the CPA account under a fixed id. "sent": the network accepted it
   * and it reached SUCCESS. "duplicate": the network had already seen this id. Anything
   * else throws LedgerError.
   */
  transfer(network: Network, request: TransferRequest): Promise<"sent" | "duplicate">;
}

export interface Mirror {
  /** Records at exactly this consensus timestamp ("seconds.nanos"). Empty when there are none. */
  getByTimestamp(network: Network, consensusTs: string): Promise<MirrorTransaction[]>;
  /** Records under a transaction id (SDK or mirror form). Empty when the mirror node has none. */
  getByTransactionId(network: Network, transactionId: string): Promise<MirrorTransaction[]>;
  /**
   * Consensus timestamp of the newest transaction the mirror node has ingested, or null
   * when it cannot say. An empty answer for a transaction id proves nothing unless this
   * is already past the id's validity window.
   */
  latestConsensusTs(network: Network): Promise<string | null>;
  /** The topic message at a consensus timestamp, or null when there is none. */
  getTopicMessage(network: Network, consensusTs: string): Promise<{ topicId: string; sequenceNumber: string } | null>;
}

export class LedgerError extends Error {
  constructor(
    message: string,
    /** True only when a node refused the transaction at precheck, so it cannot reach consensus from that attempt. */
    readonly rejectedBeforeSubmission = false,
  ) {
    super(message);
  }
}
export class MirrorError extends Error {}

/** "0.0.X@seconds.nanos" (SDK) to "0.0.X-seconds-nanos" (mirror node). */
export function toMirrorTxId(transactionId: string): string {
  const m = /^(\d+\.\d+\.\d+)[@-](\d+)[.-](\d+)$/.exec(transactionId);
  if (!m) throw new MirrorError("not a transaction id");
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export const MIRROR_URLS: Record<Network, string> = {
  testnet: "https://testnet.mirrornode.hedera.com",
  mainnet: "https://mainnet-public.mirrornode.hedera.com",
};

export function hashscanUrl(network: Network, kind: "topic" | "transaction" | "account", id: string): string {
  return `https://hashscan.io/${network}/${kind}/${id}`;
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/** Reads the public mirror node. No key, no account: anyone can make these calls. */
export class HttpMirror implements Mirror {
  constructor(
    private readonly fetchFn: FetchLike = fetch,
    private readonly urls: Record<Network, string> = MIRROR_URLS,
    private readonly timeoutMs = 10_000,
  ) {}

  private async get(network: Network, path: string): Promise<MirrorTransaction[]> {
    const body = await this.getJson(network, path);
    if (body === null) return [];
    const list = (body as { transactions?: unknown }).transactions;
    if (!Array.isArray(list)) throw new MirrorError("mirror node answer has no transactions list");
    return list as MirrorTransaction[];
  }

  /** The parsed body, or null on 404. */
  private async getJson(network: Network, path: string): Promise<object | null> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.urls[network]}${path}`, { signal: AbortSignal.timeout(this.timeoutMs) });
    } catch {
      throw new MirrorError("mirror node could not be reached");
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new MirrorError(`mirror node answered ${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new MirrorError("mirror node sent a body that is not JSON");
    }
    if (typeof body !== "object" || body === null) throw new MirrorError("mirror node sent an unexpected body");
    return body;
  }

  async latestConsensusTs(network: Network): Promise<string | null> {
    const list = await this.get(network, "/api/v1/transactions?order=desc&limit=1");
    const ts = list[0]?.consensus_timestamp;
    return typeof ts === "string" && /^\d+\.\d{9}$/.test(ts) ? ts : null;
  }

  async getTopicMessage(network: Network, consensusTs: string): Promise<{ topicId: string; sequenceNumber: string } | null> {
    if (!/^\d+\.\d{9}$/.test(consensusTs)) throw new MirrorError("not a consensus timestamp");
    const body = (await this.getJson(network, `/api/v1/topics/messages/${consensusTs}`)) as
      | { topic_id?: unknown; sequence_number?: unknown }
      | null;
    if (!body) return null;
    if (typeof body.topic_id !== "string" || typeof body.sequence_number !== "number") {
      throw new MirrorError("mirror node topic message has no sequence number");
    }
    return { topicId: body.topic_id, sequenceNumber: String(body.sequence_number) };
  }

  getByTimestamp(network: Network, consensusTs: string): Promise<MirrorTransaction[]> {
    if (!/^\d+\.\d{9}$/.test(consensusTs)) throw new MirrorError("not a consensus timestamp");
    return this.get(network, `/api/v1/transactions?timestamp=${consensusTs}`);
  }

  getByTransactionId(network: Network, transactionId: string): Promise<MirrorTransaction[]> {
    return this.get(network, `/api/v1/transactions/${toMirrorTxId(transactionId)}`);
  }
}

function statusName(err: unknown): string {
  if (err instanceof PrecheckStatusError || err instanceof ReceiptStatusError) return err.status.toString();
  // Other SDK errors (timeouts, no healthy node) are reported by class name only.
  return err instanceof Error ? err.name : "unknown error";
}

function isDuplicate(err: unknown): boolean {
  return (
    (err instanceof PrecheckStatusError || err instanceof ReceiptStatusError) &&
    err.status === Status.DuplicateTransaction
  );
}

/** Sends real transactions with `@hiero-ledger/sdk`. Every transaction sets a maximum fee. */
export class SdkLedger implements Ledger {
  private readonly clients = new Map<Network, Client>();

  constructor(
    private readonly networks: Partial<Record<Network, NetworkKeys>>,
    private readonly maxFeeTinybar: bigint,
  ) {}

  private keys(network: Network): NetworkKeys {
    const keys = this.networks[network];
    if (!keys) throw new LedgerError(`${network} is not configured`);
    return keys;
  }

  private client(network: Network): Client {
    let client = this.clients.get(network);
    if (!client) {
      const keys = this.keys(network);
      client = (network === "mainnet" ? Client.forMainnet() : Client.forTestnet()).setOperator(
        keys.accountId,
        keys.accountKey,
      );
      this.clients.set(network, client);
    }
    return client;
  }

  private maxFee(): Hbar {
    return Hbar.fromTinybars(this.maxFeeTinybar.toString());
  }

  async submitMessage(network: Network, topicId: string, message: string, transactionId: string): Promise<PublishResult> {
    const keys = this.keys(network);
    if (!keys.submitKey) throw new LedgerError(`${network} has no submit key`, true);
    const client = this.client(network);
    let taken = false;
    try {
      const tx = await new TopicMessageSubmitTransaction()
        .setTransactionId(TransactionId.fromString(transactionId))
        .setTransactionValidDuration(VALID_SECONDS)
        .setTopicId(topicId)
        .setMessage(message)
        .setMaxTransactionFee(this.maxFee())
        .freezeWith(client)
        .sign(keys.submitKey);
      const response = await tx.execute(client);
      taken = true;
      const record = await response.getRecord(client);
      const ts = record.consensusTimestamp;
      return {
        transactionId: response.transactionId.toString(),
        topicId,
        sequenceNumber: record.receipt.topicSequenceNumber?.toString() ?? "0",
        consensusTimestamp: `${ts.seconds.toString()}.${ts.nanos.toString().padStart(9, "0")}`,
      };
    } catch (err) {
      // Only a precheck refusal of the transaction itself is a clear "not sent". A failure
      // while fetching the record, or a duplicate id, leaves the outcome open.
      const refused = !taken && err instanceof PrecheckStatusError && !isDuplicate(err);
      throw new LedgerError(`topic message failed: ${statusName(err)}`, refused);
    }
  }

  newTransactionId(network: Network): MintedId {
    const id = TransactionId.generate(this.keys(network).accountId);
    const start = id.validStart;
    if (!start) throw new LedgerError("generated transaction id has no start time");
    const startMs = start.seconds.toNumber() * 1000 + Math.floor(start.nanos.toNumber() / 1e6);
    return { transactionId: id.toString(), validUntilMs: startMs + VALID_SECONDS * 1000 };
  }

  async transfer(network: Network, request: TransferRequest): Promise<"sent" | "duplicate"> {
    const from = this.keys(network).accountId;
    const client = this.client(network);
    const tx = new TransferTransaction()
      .setTransactionId(TransactionId.fromString(request.transactionId))
      .setTransactionValidDuration(VALID_SECONDS)
      .setMaxTransactionFee(this.maxFee())
      .setTransactionMemo(request.memo);
    if (request.asset === HBAR) {
      tx.addHbarTransfer(from, Hbar.fromTinybars(`-${request.amountRaw}`));
      tx.addHbarTransfer(request.to, Hbar.fromTinybars(request.amountRaw));
    } else {
      // Amounts are validated to at most 15 digits before they get here, so Number is exact.
      const amount = Number(request.amountRaw);
      if (!Number.isSafeInteger(amount)) throw new LedgerError("amount is too large");
      tx.addTokenTransfer(request.asset, from, -amount);
      tx.addTokenTransfer(request.asset, request.to, amount);
    }
    try {
      const response = await tx.execute(client);
      await response.getReceipt(client);
      return "sent";
    } catch (err) {
      if (isDuplicate(err)) return "duplicate";
      throw new LedgerError(`transfer failed: ${statusName(err)}`);
    }
  }

  /** Used by the setup CLI (task A2). Creates a topic only this submit key can write to. */
  async createTopic(network: Network, memo: string, submitKey: PublicKey, maxFeeTinybar: bigint): Promise<string> {
    const client = this.client(network);
    try {
      const response = await new TopicCreateTransaction()
        .setTopicMemo(memo)
        .setSubmitKey(submitKey)
        .setMaxTransactionFee(Hbar.fromTinybars(maxFeeTinybar.toString()))
        .execute(client);
      const receipt = await response.getReceipt(client);
      if (!receipt.topicId) throw new LedgerError("topic creation returned no topic id");
      return receipt.topicId.toString();
    } catch (err) {
      if (err instanceof LedgerError) throw err;
      throw new LedgerError(`topic creation failed: ${statusName(err)}`);
    }
  }

  close(): void {
    for (const client of this.clients.values()) client.close();
    this.clients.clear();
  }
}
