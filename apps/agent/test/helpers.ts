import { encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import { HACK_START } from "@fortune402/books";
import type { MirrorTransaction } from "@fortune402/books";
import { advanceScannedThrough, ensureFacilitator, upsertProvenance, upsertRecords } from "@fortune402/indexer";
import { HBAR } from "@fortune402/shared";
import type { Network } from "@fortune402/shared";
import { createApp } from "../src/app";
import type { AgentConfig } from "../src/config";
import { Cpa, Crash } from "../src/cpa";
import type { Deps, FaultPoint } from "../src/cpa";
import { openDb } from "../src/db";
import type { OpenDb } from "../src/db";
import type { BalanceAt, MirrorReader } from "../src/mirror";
import { requirementsFor, toMirrorTxId } from "../src/payment";
import type { InspectedPayment, Requirements } from "../src/payment";
import { PaymentUndecodable } from "../src/settler";
import type { SettleOutcome, Settler } from "../src/settler";
import { SignerError } from "../src/signer-client";
import type {
  PublishRequest,
  PublishResult,
  RefundPrepared,
  RefundRequest,
  RefundSubmitted,
  SignerClient,
} from "../src/signer-client";

export const NET: Network = "testnet";
export const FEE_PAYER = "0.0.7162784";
export const CPA = "0.0.11500001";
export const SUBJECT = "0.0.11500010";
export const STRANGER = "0.0.11500020";
export const PAYER_A = "0.0.11500030";
export const PAYER_B = "0.0.11500031";
export const WATERMARK = "1796400000.000000000";
export const PRICE = "200000000";
export const LOOKUP_PRICE = "10000000";
export const START_MS = 1796400600_000;
export const ORIGIN = "https://cpa.example";

export function testConfig(over: Partial<AgentConfig> = {}): AgentConfig {
  return {
    port: 0,
    publicUrl: ORIGIN,
    signerUrl: "http://signer.invalid",
    signerToken: "test",
    networks: {
      testnet: {
        network: NET,
        payTo: CPA,
        asset: HBAR,
        priceRaw: PRICE,
        lookupPriceRaw: LOOKUP_PRICE,
        facilitatorUrl: "http://facilitator.invalid",
        feePayer: FEE_PAYER,
        capitalAccounts: [],
        ownerAccounts: [],
        relatedAccounts: [],
      },
    },
    orderTtlMs: 15 * 60_000,
    jobDeadlineMs: 10 * 60_000,
    maxUnpaidOrders: 20,
    maxQueuedJobs: 10,
    jobConcurrency: 2,
    transactionCap: 2000,
    leaseMs: 120_000,
    maxJobAttempts: 8,
    confirmAttempts: 2,
    confirmDelayMs: 1,
    noteApiKey: null,
    ledgerReconcileMs: 180_000,
    ...over,
  };
}

/** What a test payment says it does. The fake settler reads it back instead of decoding real bytes. */
export interface FakeTransfer {
  txId: string;
  from: string;
  to: string;
  amount: string;
  asset: string;
  /** How the ledger will show it once the facilitator submits it. */
  shape?: "direct" | "executor" | "ambiguous" | "failed";
}

export function feeLegs(fee = 383141) {
  return [
    { account: "0.0.802", amount: fee, is_approval: false },
    { account: FEE_PAYER, amount: -fee, is_approval: false },
  ];
}

/** Mirror-node records for a settled transfer, shaped like the live ones. */
export function recordsFor(t: FakeTransfer): MirrorTransaction[] {
  const m = /^(\d+\.\d+\.\d+)-(\d+)-(\d+)$/.exec(t.txId)!;
  const second = Number(m[2]) + 8;
  const amount = Number(t.amount);
  // Each transaction gets its own consensus time; child records follow one nanosecond apart.
  const nanos = Number(m[3]);
  const at = (offset: number) => `${second}.${String(nanos + offset).padStart(9, "0")}`;
  const base = (over: Partial<MirrorTransaction>): MirrorTransaction => ({
    consensus_timestamp: at(0),
    transaction_id: t.txId,
    name: "CRYPTOTRANSFER",
    result: "SUCCESS",
    nonce: 0,
    parent_consensus_timestamp: null,
    entity_id: null,
    charged_tx_fee: 383141,
    transfers: [],
    token_transfers: [],
    nft_transfers: [],
    ...over,
  });
  const money = (approval: boolean) =>
    t.asset === HBAR
      ? {
          transfers: [
            { account: t.to, amount, is_approval: false },
            { account: t.from, amount: -amount, is_approval: approval },
          ],
        }
      : {
          token_transfers: [
            { token_id: t.asset, account: t.to, amount, is_approval: false },
            { token_id: t.asset, account: t.from, amount: -amount, is_approval: approval },
          ],
        };
  switch (t.shape ?? "direct") {
    case "direct": {
      const m2 = money(false);
      return [base({ ...m2, transfers: [...feeLegs(), ...(m2.transfers ?? [])] })];
    }
    case "failed":
      return [base({ result: "INVALID_SIGNATURE", transfers: feeLegs() })];
    case "ambiguous":
      // Two accounts are debited: it cannot be read as one payment.
      return [
        base({
          transfers: [
            ...feeLegs(),
            { account: t.to, amount, is_approval: false },
            { account: t.from, amount: -amount / 2, is_approval: false },
            { account: "0.0.11599999", amount: -amount / 2, is_approval: false },
          ],
        }),
      ];
    case "executor": {
      // A CONTRACTCALL parent with fee legs only, and child records; one moves the money as an approved spender.
      const parentTs = at(0);
      return [
        base({ name: "CONTRACTCALL", entity_id: "0.0.7300001", transfers: feeLegs() }),
        base({
          consensus_timestamp: at(1),
          nonce: 1,
          parent_consensus_timestamp: parentTs,
          charged_tx_fee: 0,
          ...money(true),
        }),
        base({
          consensus_timestamp: at(2),
          name: "CONTRACTCALL",
          nonce: 2,
          parent_consensus_timestamp: parentTs,
          charged_tx_fee: 0,
        }),
      ];
    }
  }
}

const nanos = (ts: string) => BigInt(ts.replace(".", ""));

/** The first UTC hour boundary of the test world, and the hours after it. */
export const HOUR = 3600;
export const H1 = 1796400000;
/** A consensus timestamp `seconds` after `H1`, `n` nanoseconds in. */
export const at = (seconds: number, n = 0) => `${H1 + seconds}.${String(n).padStart(9, "0")}`;

export class FakeMirror implements MirrorReader {
  byTxId = new Map<string, MirrorTransaction[]>();
  /** False: the mirror node has not caught up, lookups find nothing. */
  visible = true;
  down = false;
  lookups = 0;
  accountRecordsCalls = 0;
  /** When the CPA account was created; null: the mirror node does not know it. */
  createdTs: string | null = null;
  /** Records on the ledger that no test payment made: the seed, fees, transfers in and out. */
  chain: MirrorTransaction[] = [];
  /** Consensus timestamps the account listing leaves out, although they moved the balance. */
  hidden = new Set<string>();
  /** The mirror node takes a balance snapshot every fifteen minutes, seven minutes past the hour first. */
  snapshotEvery = 900;
  snapshotOffset = 420;
  pageSize = 100;
  listings = 0;
  balanceCalls = 0;

  constructor(private readonly clock: { now: number } = { now: 0 }) {}

  /** Everything on the ledger, oldest first. */
  all(): MirrorTransaction[] {
    const byTs = new Map<string, MirrorTransaction>();
    for (const r of [...[...this.byTxId.values()].flat(), ...this.chain]) byTs.set(r.consensus_timestamp, r);
    return [...byTs.values()].sort((a, b) => (nanos(a.consensus_timestamp) < nanos(b.consensus_timestamp) ? -1 : 1));
  }

  async getTransactionsById(mirrorTxId: string): Promise<MirrorTransaction[]> {
    this.lookups += 1;
    if (this.down) throw new Error("mirror node is down");
    if (!this.visible) return [];
    return [...(this.byTxId.get(mirrorTxId) ?? []), ...this.chain.filter((r) => r.transaction_id === mirrorTxId)];
  }

  async accountRecords(): Promise<{ records: MirrorTransaction[]; partial: boolean }> {
    this.accountRecordsCalls += 1;
    if (this.down) throw new Error("mirror node is down");
    return { records: [], partial: false };
  }

  async getAccount(): Promise<{ createdTs: string | null } | null> {
    if (this.down) throw new Error("mirror node is down");
    return this.createdTs ? { createdTs: this.createdTs } : null;
  }

  async latestConsensusTs(): Promise<string | null> {
    if (this.down) throw new Error("mirror node is down");
    return `${Math.floor(this.clock.now / 1000)}.000000000`;
  }

  async accountTransactions(account: string, after: string, through: string, maxPages: number) {
    this.listings += 1;
    if (this.down) throw new Error("mirror node is down");
    const mine = this.all().filter(
      (r) =>
        !this.hidden.has(r.consensus_timestamp) &&
        nanos(r.consensus_timestamp) > nanos(after) &&
        nanos(r.consensus_timestamp) <= nanos(through) &&
        (r.transaction_id.startsWith(`${account}-`) ||
          (r.transfers ?? []).some((t) => t.account === account) ||
          (r.token_transfers ?? []).some((t) => t.account === account)),
    );
    const cap = maxPages * this.pageSize;
    if (mine.length <= cap) return { records: mine, through };
    const records = mine.slice(0, cap);
    return { records, through: records.at(-1)!.consensus_timestamp };
  }

  async balanceAt(account: string, ts: string): Promise<BalanceAt | null> {
    this.balanceCalls += 1;
    if (this.down) throw new Error("mirror node is down");
    const second = Number(ts.split(".")[0]);
    const snapshot = Math.floor((second - this.snapshotOffset) / this.snapshotEvery) * this.snapshotEvery + this.snapshotOffset;
    const snapshotTs = `${snapshot}.000000000`;
    if (!this.createdTs || nanos(snapshotTs) < nanos(this.createdTs)) return null;
    // The balance is what the ledger did, whether or not the listing shows it.
    const balances: Record<string, bigint> = { [HBAR]: 0n };
    for (const r of this.all()) {
      if (nanos(r.consensus_timestamp) > nanos(snapshotTs)) continue;
      for (const t of r.transfers ?? []) if (t.account === account) balances[HBAR]! += BigInt(t.amount);
      for (const t of r.token_transfers ?? []) {
        if (t.account === account) balances[t.token_id] = (balances[t.token_id] ?? 0n) + BigInt(t.amount);
      }
    }
    return { ts: snapshotTs, balances: Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, v.toString()])) };
  }
}

/** The world's mirror node with some of its answers replaced. */
export function mirrorWith(mirror: FakeMirror, over: Partial<MirrorReader>): MirrorReader {
  return {
    getTransactionsById: (id) => mirror.getTransactionsById(id),
    accountRecords: () => mirror.accountRecords(),
    getAccount: () => mirror.getAccount(),
    latestConsensusTs: () => mirror.latestConsensusTs(),
    accountTransactions: (account, after, through, maxPages) => mirror.accountTransactions(account, after, through, maxPages),
    balanceAt: (account, ts) => mirror.balanceAt(account, ts),
    ...over,
  };
}

const chainRecord = (over: Partial<MirrorTransaction>): MirrorTransaction => ({
  consensus_timestamp: at(0),
  transaction_id: `${CPA}-${H1}-000000000`,
  name: "CRYPTOTRANSFER",
  result: "SUCCESS",
  nonce: 0,
  parent_consensus_timestamp: null,
  entity_id: null,
  charged_tx_fee: 0,
  memo_base64: "",
  transfers: [],
  token_transfers: [],
  nft_transfers: [],
  ...over,
});
const idBefore = (payer: string, ts: string) => `${payer}-${Number(ts.split(".")[0]) - 8}-${ts.split(".")[1]}`;

/** The account is created by a transfer of ten HBAR: the creation record, then the transfer one nanosecond later. */
export const SEED = "1000000000";
export const FUNDER = "0.0.2";
export function seedAccount(mirror: FakeMirror, createdTs = at(-3000)): string {
  const fundedTs = `${createdTs.split(".")[0]}.${String(Number(createdTs.split(".")[1]) + 1).padStart(9, "0")}`;
  const txId = idBefore(FUNDER, createdTs);
  mirror.createdTs = createdTs;
  mirror.chain.push(
    chainRecord({ consensus_timestamp: createdTs, transaction_id: txId, name: "CRYPTOCREATEACCOUNT", nonce: 1, entity_id: CPA }),
    chainRecord({
      consensus_timestamp: fundedTs,
      transaction_id: txId,
      transfers: [
        { account: FUNDER, amount: -Number(SEED) },
        { account: CPA, amount: Number(SEED) },
      ],
    }),
  );
  return fundedTs;
}

/** A transaction the CPA account paid for and that moved nothing else: a topic message, a record query. */
export function feeRecord(ts: string, fee: number, nodePayment = 0): MirrorTransaction {
  return chainRecord({
    consensus_timestamp: ts,
    transaction_id: idBefore(CPA, ts),
    name: nodePayment ? "CRYPTOTRANSFER" : "CONSENSUSSUBMITMESSAGE",
    charged_tx_fee: fee,
    transfers: [
      ...(nodePayment ? [{ account: "0.0.5", amount: nodePayment }] : []),
      { account: "0.0.802", amount: fee },
      { account: CPA, amount: -(fee + nodePayment) },
    ],
  });
}

/** Someone sends HBAR to the CPA account in a transaction of their own. */
export function sendIn(ts: string, from: string, amount: number): MirrorTransaction {
  return chainRecord({
    consensus_timestamp: ts,
    transaction_id: idBefore(from, ts),
    charged_tx_fee: 100000,
    transfers: [
      { account: "0.0.802", amount: 100000 },
      { account: from, amount: -(amount + 100000) },
      { account: CPA, amount },
    ],
  });
}

/** A transfer out that the CPA account signed and paid for. */
export function sendOut(ts: string, to: string, amount: number, memo = "", fee = 221052): MirrorTransaction {
  return chainRecord({
    consensus_timestamp: ts,
    transaction_id: idBefore(CPA, ts),
    charged_tx_fee: fee,
    memo_base64: Buffer.from(memo).toString("base64"),
    transfers: [
      { account: "0.0.802", amount: fee },
      { account: CPA, amount: -(amount + fee) },
      { account: to, amount },
    ],
  });
}

export class FakeSettler implements Settler {
  settled: string[] = [];
  /** "refuse": the facilitator rejects at verify, nothing is submitted. "lost": it errors and nothing reaches the ledger. */
  mode: "ok" | "refuse" | "lost" = "ok";

  constructor(private readonly mirror: FakeMirror) {}

  inspect(payload: PaymentPayload): InspectedPayment {
    const t = decodeTransfer(payload);
    if (!t) throw new PaymentUndecodable("the payment carries no signed transfer transaction");
    return {
      transactionId: t.txId,
      txPayer: t.txId.slice(0, t.txId.indexOf("-")),
      onlyTransfers: true,
      transfers: { [t.asset]: { [t.from]: `-${t.amount}`, [t.to]: t.amount } },
    };
  }

  async settle(_network: Network, payload: PaymentPayload, _req: Requirements): Promise<SettleOutcome> {
    const t = decodeTransfer(payload)!;
    if (this.mode === "refuse") {
      return { success: false, transactionId: null, notSubmitted: true, errorReason: "invalid_signature" };
    }
    if (this.mode === "lost") {
      return { success: false, transactionId: null, notSubmitted: false, errorReason: "timeout" };
    }
    this.settled.push(t.txId);
    // A transaction id reaches consensus once: a second submit changes nothing.
    if (!this.mirror.byTxId.has(t.txId)) this.mirror.byTxId.set(t.txId, recordsFor(t));
    return { success: t.shape !== "failed", transactionId: t.txId, notSubmitted: false };
  }
}

function decodeTransfer(payload: PaymentPayload): FakeTransfer | null {
  const raw = (payload.payload as { transaction?: unknown }).transaction;
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as FakeTransfer;
  } catch {
    return null;
  }
}

let txSeq = 0;
/** A fresh transaction id, valid from five seconds before `nowMs`. */
export function newTxId(nowMs: number): string {
  txSeq += 10;
  return `${FEE_PAYER}-${Math.floor(nowMs / 1000) - 5}-${String(txSeq).padStart(9, "0")}`;
}

/** A PAYMENT-SIGNATURE header for the fake settler. */
export function paymentHeader(t: FakeTransfer, accepted?: Partial<Requirements>): string {
  const req = requirementsFor({ network: NET, asset: HBAR, amountRaw: PRICE, payTo: CPA, feePayer: FEE_PAYER });
  return encodePaymentSignatureHeader({
    x402Version: 2,
    accepted: { ...req, ...accepted },
    payload: { transaction: Buffer.from(JSON.stringify(t)).toString("base64") },
  } as PaymentPayload);
}

interface FakeRefund {
  id: string;
  state: "prepared" | "submitted" | "confirmed";
}

export class FakeSigner implements SignerClient {
  /** Every publish request, repeats included. */
  publishCalls: PublishRequest[] = [];
  /** Messages that really went to a topic. */
  published: (PublishRequest & { sequenceNumber: string })[] = [];
  private byKey = new Map<string, PublishResult>();
  refunds = new Map<string, FakeRefund>();
  /** Refund transfers that really left the account, by payment. */
  refundTransfers: string[] = [];
  prepareCalls = 0;
  submitCalls = 0;
  failPublish = false;
  refuseRefund = false;
  /**
   * Set to make what the signer does show on the ledger, at the time of the test clock:
   * a topic message costs its fee, and a refund is a transfer with the signer's memo.
   */
  ledger: { mirror: FakeMirror; clock: { now: number } } | null = null;
  messageFee = 763859;
  private sent = 0;

  /** A consensus timestamp at the test clock, different on every call. */
  private stamp(): string {
    this.sent += 1;
    return `${Math.floor(this.ledger!.clock.now / 1000)}.${String(this.sent).padStart(9, "0")}`;
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    this.publishCalls.push(req);
    if (this.failPublish) throw new SignerError(503, "/ops/publish", '{"error":"down","code":"unavailable"}');
    const known = req.idempotencyKey ? this.byKey.get(req.idempotencyKey) : undefined;
    if (known) return known;
    const sequenceNumber = String(this.published.filter((p) => p.topic === req.topic).length + 1);
    this.published.push({ ...req, sequenceNumber });
    let consensusTimestamp = `1796400701.${String(this.published.length).padStart(9, "0")}`;
    if (this.ledger) {
      consensusTimestamp = this.stamp();
      this.ledger.mirror.chain.push(feeRecord(consensusTimestamp, this.messageFee));
    }
    const result: PublishResult = {
      transactionId: `${CPA}@1796400700.${String(this.published.length).padStart(9, "0")}`,
      topicId: req.topic === "report" ? "0.0.11500002" : "0.0.11500003",
      sequenceNumber,
      consensusTimestamp,
    };
    if (req.idempotencyKey) this.byKey.set(req.idempotencyKey, result);
    return result;
  }

  async refundPrepare(req: RefundRequest): Promise<RefundPrepared> {
    this.prepareCalls += 1;
    if (!/^\d+\.\d{9}$/.test(req.paymentConsensusTs)) {
      throw new SignerError(400, "/ops/refund", '{"error":"bad timestamp","code":"bad_request"}');
    }
    if (this.refuseRefund) {
      throw new SignerError(422, "/ops/refund", '{"error":"not refundable","code":"payment_ambiguous"}');
    }
    let r = this.refunds.get(req.paymentConsensusTs);
    if (!r) {
      r = { id: `${CPA}@1796401300.${String(this.refunds.size + 1).padStart(9, "0")}`, state: "prepared" };
      this.refunds.set(req.paymentConsensusTs, r);
    }
    return { refundTransactionId: r.id, to: SUBJECT, asset: HBAR, amountRaw: PRICE, state: r.state };
  }

  async refundSubmit(req: RefundRequest): Promise<RefundSubmitted> {
    this.submitCalls += 1;
    const r = this.refunds.get(req.paymentConsensusTs);
    if (!r) throw new SignerError(404, "/ops/refund/submit", '{"error":"no refund","code":"refund_not_prepared"}');
    if (r.state === "prepared") {
      r.state = "submitted";
      this.refundTransfers.push(req.paymentConsensusTs);
      if (this.ledger) {
        const record = sendOut(this.stamp(), SUBJECT, Number(PRICE), `f402 refund ${req.paymentConsensusTs}`);
        // The transfer goes out under the id the refund was prepared with.
        record.transaction_id = toMirrorTxId(r.id)!;
        this.ledger.mirror.chain.push(record);
      }
      return { refundTransactionId: r.id, state: "submitted" };
    }
    // Confirmed only on a later call.
    r.state = "confirmed";
    return { refundTransactionId: r.id, state: "confirmed" };
  }

  async payInput(): Promise<{ transactionId: string }> {
    throw new Error("not used");
  }

  async health(): Promise<boolean> {
    return true;
  }
}

export interface World {
  opened: OpenDb;
  mirror: FakeMirror;
  settler: FakeSettler;
  signer: FakeSigner;
  clock: { now: number };
  logs: string[];
  /** A fresh agent on the same database and the same outside world: a restart. */
  boot(over?: Partial<Deps> & { crashAt?: FaultPoint; config?: AgentConfig }): Booted;
  close(): Promise<void>;
}

export interface Booted {
  cpa: Cpa;
  app: ReturnType<typeof createApp>;
  /** JSON request against the app. */
  call(method: string, path: string, init?: { body?: unknown; headers?: Record<string, string> }): Promise<{ status: number; json: any; headers: Headers }>;
}

/** A settled x402 payment of the subject's service, as the indexer would have stored it. */
function indexed(second: number, from: string, to: string, amount: number): MirrorTransaction {
  return recordsFor({
    txId: `${FEE_PAYER}-${second - 8}-000000001`,
    from,
    to,
    amount: String(amount),
    asset: HBAR,
  })[0]!;
}

export async function makeWorld(): Promise<World> {
  const opened = await openDb({});
  const { db } = opened;
  await ensureFacilitator(db, { network: NET, feePayer: FEE_PAYER, name: "Blocky402", indexedSince: HACK_START });
  await advanceScannedThrough(db, NET, FEE_PAYER, WATERMARK);
  await upsertRecords(db, NET, FEE_PAYER, [
    indexed(1796320000, PAYER_A, SUBJECT, 100000),
    indexed(1796320100, PAYER_A, SUBJECT, 150000),
    indexed(1796320200, PAYER_B, SUBJECT, 300000),
    indexed(1796320300, SUBJECT, STRANGER, 40000),
  ]);
  for (const accountId of [SUBJECT, PAYER_A, PAYER_B]) {
    await upsertProvenance(db, {
      network: NET,
      accountId,
      createdTs: "1796000000.000000001",
      creator: "0.0.2",
      initialFunder: "0.0.2",
      confidence: "confirmed",
    });
  }
  const clock = { now: START_MS };
  const mirror = new FakeMirror(clock);
  const settler = new FakeSettler(mirror);
  const signer = new FakeSigner();
  const logs: string[] = [];
  return {
    opened,
    mirror,
    settler,
    signer,
    clock,
    logs,
    boot(over = {}) {
      const { crashAt, config, ...deps } = over;
      const cpa = new Cpa({
        db,
        config: config ?? testConfig(),
        settler,
        signer,
        mirror: () => mirror,
        now: () => clock.now,
        sleep: async () => {},
        log: (m) => logs.push(m),
        fault: crashAt
          ? (point) => {
              if (point === crashAt) throw new Crash(`crash at ${point}`);
            }
          : undefined,
        ...deps,
      });
      const app = createApp(cpa, { max: 1000, windowMs: 60_000, trustProxy: false });
      return {
        cpa,
        app,
        async call(method, path, init = {}) {
          const res = await app.request(path, {
            method,
            headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
            body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
          });
          const text = await res.text();
          let json: unknown = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = text;
          }
          return { status: res.status, json, headers: res.headers };
        },
      };
    },
    close: () => opened.close(),
  };
}

/** Create an order and return its id and secret. */
export async function order(b: Booted, body: Record<string, unknown> = {}) {
  const res = await b.call("POST", "/orders", { body: { network: NET, subject: SUBJECT, visibility: "public", ...body } });
  if (res.status !== 201) throw new Error(`order failed: ${res.status} ${JSON.stringify(res.json)}`);
  return { id: res.json.order_id as string, secret: res.json.order_secret as string, json: res.json };
}

/** A payment of the report price to the CPA account. */
export function transfer(w: World, over: Partial<FakeTransfer> = {}): FakeTransfer {
  return { txId: newTxId(w.clock.now), from: SUBJECT, to: CPA, amount: PRICE, asset: HBAR, ...over };
}

export const mirrorId = toMirrorTxId;
