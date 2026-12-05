import { randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import {
  HACK_START,
  buildEvidence,
  canonicalHash,
  canonicalJson,
  ledgerMessage,
  nanosToTs,
  reconcile,
  reportId,
  reportMessage,
  sealReport,
  sha256Hex,
  tsToNanos,
} from "@fortune402/books";
import type { Reconciliation } from "@fortune402/books";
import { listFacilitators, listProvenance, watermark } from "@fortune402/indexer";
import { RULE_VERSION } from "@fortune402/shared";
import type { AccountId, LedgerKind, Network, OrderState, Payment, Report, Visibility } from "@fortune402/shared";
import type { AgentConfig, NetworkConfig } from "./config";
import { num, rows } from "./db";
import type { Db } from "./db";
import { Crash } from "./faults";
import type { FaultPoint } from "./faults";
import { OwnLedger, bookEntry } from "./ledger";
import type { MirrorReader } from "./mirror";
import { checkedNote } from "./note";
import type { NoteWriter } from "./note";
import {
  MAX_VALID_MS,
  checkInspected,
  effectiveVisibility,
  requirementsFor,
  toMirrorTxId,
  txValidUntilMs,
  verifyPayment,
} from "./payment";
import type { Expected, Requirements, Verification } from "./payment";
import { PaymentUndecodable } from "./settler";
import type { Settler } from "./settler";
import { SignerError } from "./signer-client";
import type { SignerClient } from "./signer-client";

// Orders, payment, jobs, reports, refunds and the ledger (docs/ARCHITECTURE.md sections 7
// to 10). No HTTP here: `app.ts` maps these methods onto routes.
//
// The crash rule behind every outside call: write down what is about to happen, make the
// call, write down what happened. After a crash the written state says which call to
// repeat, and each repeat is safe: a settlement is looked up by the stored transaction
// id, an HCS message carries an idempotency key, a refund is one record per payment on
// the signer.

export { Crash };
export type { FaultPoint };

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface Deps {
  db: Db;
  config: AgentConfig;
  settler: Settler;
  signer: SignerClient;
  mirror: (network: Network) => MirrorReader;
  writeNote?: NoteWriter;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  fault?: (point: FaultPoint, ref: string) => void | Promise<void>;
  log?: (message: string) => void;
}

interface OrderRow {
  id: string;
  network: Network;
  subject: string;
  window_start: string;
  window_end: string;
  rule_version: string;
  visibility_requested: Visibility;
  visibility: Visibility | null;
  secret_hash: string;
  asset: string;
  price_raw: string;
  pay_to: string;
  fee_payer: string;
  state: OrderState;
  created_ms: unknown;
  expires_ms: unknown;
  payment_tx_id: string | null;
  payment_valid_until_ms: unknown;
  paid_consensus_ts: string | null;
  purchaser: string | null;
  is_approval: boolean | null;
  paid_ms: unknown;
  report_id: string | null;
  refund_tx_id: string | null;
  refund_amount_raw: string | null;
  refund_prepared_ms: unknown;
  refund_submitted_ms: unknown;
  flag: string | null;
  error: string | null;
}

interface ReportRow {
  id: string;
  order_id: string;
  network: Network;
  subject: string;
  visibility: Visibility;
  body: string;
  sha256: string;
  window_start: string;
  window_end: string;
  rule_version: string;
  hcs_topic_id: string | null;
  hcs_sequence: string | null;
  hcs_consensus_ts: string | null;
  hcs_tx_id: string | null;
}

interface LedgerRow {
  network: Network;
  n: number;
  kind: LedgerKind;
  asset: string;
  amount_raw: string;
  usd: string | null;
  ts: string;
  counterparty: string | null;
  order_id: string | null;
  hcs_topic_id: string | null;
  hcs_sequence: string | null;
  hcs_consensus_ts: string | null;
  hcs_tx_id: string | null;
  event_ts: string | null;
  since_ts: string | null;
  tx_id: string | null;
}

interface LookupRow {
  id: string;
  network: Network;
  account: string;
  asset: string;
  price_raw: string;
  pay_to: string;
  fee_payer: string;
  payment_tx_id: string;
  state: "PAYING" | "PAID" | "FAILED";
  paid_consensus_ts: string | null;
  created_ms: unknown;
}

export type PayResult =
  | { kind: "payment_required"; requirements: Requirements; resource: string; error?: string }
  | { kind: "accepted"; body: Record<string, unknown>; settled: { transaction: string; network: string } | null };

export type LookupResult =
  | { kind: "payment_required"; requirements: Requirements; resource: string; error?: string }
  | { kind: "ok"; body: Record<string, unknown>; settled: { transaction: string; network: string } };

const ID = /^\d+\.\d+\.\d+$/;
const ORDER_ID = /^ord_[0-9a-f]{32}$/;
/** After a transaction's validity ends, wait this long for a slow mirror node before giving up on it. */
const NOT_FOUND_GRACE_MS = 60_000;
const JOB_RETRY_MS = 5_000;
const JOB_RETRY_MAX_MS = 30_000;
const REFUND_POLL_MS = 10_000;
const REFUND_AWAIT_EXPIRY_MS = 60_000;
/** A paid lookup can be fetched again with the same payment for this long. */
const LOOKUP_REPLAY_MS = 10 * 60_000;

const hashscanTx = (network: Network, id: string) => `https://hashscan.io/${network}/transaction/${id}`;
const hashscanTopic = (network: Network, id: string) => `https://hashscan.io/${network}/topic/${id}`;
const hashscanAccount = (network: Network, id: string) => `https://hashscan.io/${network}/account/${id}`;

function normaliseTs(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^\d{1,12}(\.\d{1,9})?$/.test(value)) {
    throw new HttpError(400, "bad_window", `${name} must be a consensus timestamp such as "1796317200.000000000"`);
  }
  return nanosToTs(tsToNanos(value));
}

export class Cpa {
  readonly owner = `w_${randomBytes(6).toString("hex")}`;
  private readonly d: Deps;
  private readonly writeNote: NoteWriter;
  /** The books as read back from the mirror node: capital, fees, everything unasked for, and the reconciliation. */
  private readonly books: OwnLedger;

  constructor(deps: Deps) {
    this.d = deps;
    this.writeNote = deps.writeNote ?? (async () => null);
    this.books = new OwnLedger({
      db: deps.db,
      config: deps.config,
      mirror: deps.mirror,
      now: () => this.now(),
      log: (message) => this.log(message),
      fault: deps.fault,
      owner: this.owner,
    });
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }
  private sleep(ms: number): Promise<void> {
    return (this.d.sleep ?? ((t) => new Promise<void>((r) => setTimeout(r, t))))(ms);
  }
  private log(message: string): void {
    (this.d.log ?? (() => {}))(message);
  }
  private async fault(point: FaultPoint, ref: string): Promise<void> {
    await this.d.fault?.(point, ref);
  }

  networkConfig(network: unknown): NetworkConfig {
    const cfg = network === "testnet" || network === "mainnet" ? this.d.config.networks[network] : undefined;
    if (!cfg) throw new HttpError(400, "bad_network", "network must be one this agent serves");
    return cfg;
  }

  private expectedOf(o: Pick<OrderRow, "network" | "asset" | "price_raw" | "pay_to" | "fee_payer">): Expected {
    return { network: o.network, asset: o.asset, amountRaw: o.price_raw, payTo: o.pay_to, feePayer: o.fee_payer };
  }

  private async loadOrder(db: Db, id: string, forUpdate = false): Promise<OrderRow | null> {
    if (!ORDER_ID.test(id)) return null;
    const lock = forUpdate ? sql` FOR UPDATE` : sql``;
    const r = await rows<OrderRow>(db, sql`SELECT * FROM orders WHERE id = ${id}${lock}`);
    return r[0] ?? null;
  }

  private secretOk(order: OrderRow, secret: string | undefined): boolean {
    if (!secret) return false;
    const given = Buffer.from(sha256Hex(secret));
    const expected = Buffer.from(order.secret_hash);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private reportUrl(id: string): string {
    return `${this.d.config.publicUrl}/reports/${id}`;
  }

  // --- orders ---------------------------------------------------------------------------

  async createOrder(input: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const cfg = this.networkConfig(body.network);
    const network = cfg.network;
    const subject = body.subject;
    if (typeof subject !== "string" || !ID.test(subject)) {
      throw new HttpError(400, "bad_subject", 'subject must be an account id such as "0.0.1234"');
    }
    const visibility = body.visibility ?? "private";
    if (visibility !== "public" && visibility !== "private") {
      throw new HttpError(400, "bad_visibility", 'visibility must be "public" or "private"');
    }
    const { db } = this.d;
    const mark = await watermark(db, network);
    if (!mark) throw new HttpError(503, "not_indexed", `nothing is indexed on ${network} yet`);

    const w = (body.window && typeof body.window === "object" ? body.window : {}) as Record<string, unknown>;
    const end = w.end === undefined || w.end === null ? mark : normaliseTs(w.end, "window.end");
    const start = w.start === undefined || w.start === null ? HACK_START : normaliseTs(w.start, "window.start");
    if (tsToNanos(end) > tsToNanos(mark)) {
      throw new HttpError(400, "window_past_watermark", `the window must end at or before the watermark ${mark}`, {
        watermark: mark,
      });
    }
    if (tsToNanos(start) >= tsToNanos(end)) {
      throw new HttpError(400, "bad_window", "the window must start before it ends");
    }

    // A public report for the same subject, window and rules already exists: it is free.
    const existing = await rows<{ id: string }>(
      db,
      sql`SELECT id FROM reports WHERE network = ${network} AND subject = ${subject}
          AND window_start = ${start} AND window_end = ${end} AND rule_version = ${RULE_VERSION}
          AND visibility = 'public' ORDER BY created_ms DESC LIMIT 1`,
    );
    if (existing[0]) {
      return {
        status: 200,
        body: { free: true, report_id: existing[0].id, report_url: this.reportUrl(existing[0].id) },
      };
    }

    const now = this.now();
    const [counts] = await rows<{ unpaid: unknown; queued: unknown }>(
      db,
      sql`SELECT
        (SELECT count(*) FROM orders WHERE network = ${network}
          AND ((state = 'QUOTED' AND expires_ms > ${now}) OR state = 'PAYING')) AS unpaid,
        (SELECT count(*) FROM jobs WHERE network = ${network} AND state = 'queued') AS queued`,
    );
    if (Number(counts?.unpaid ?? 0) >= this.d.config.maxUnpaidOrders) {
      throw new HttpError(429, "too_many_unpaid_orders", "too many unpaid orders are open; try again in a few minutes");
    }
    if (Number(counts?.queued ?? 0) >= this.d.config.maxQueuedJobs) {
      throw new HttpError(503, "queue_full", "the report queue is full; try again in a few minutes");
    }

    const id = `ord_${randomBytes(16).toString("hex")}`;
    const secret = randomBytes(32).toString("hex");
    const expires = now + this.d.config.orderTtlMs;
    const bodyHash = canonicalHash({ network, subject, window: { start, end }, visibility });
    await db.execute(sql`INSERT INTO orders
      (id, network, subject, window_start, window_end, rule_version, visibility_requested, secret_hash, body_hash,
       asset, price_raw, pay_to, fee_payer, state, created_ms, expires_ms, updated_ms)
      VALUES (${id}, ${network}, ${subject}, ${start}, ${end}, ${RULE_VERSION}, ${visibility}, ${sha256Hex(secret)},
       ${bodyHash}, ${cfg.asset}, ${cfg.priceRaw}, ${cfg.payTo}, ${cfg.feePayer}, 'QUOTED', ${now}, ${expires}, ${now})`);
    return {
      status: 201,
      body: {
        order_id: id,
        order_secret: secret,
        network,
        subject,
        window: { start, end },
        visibility_requested: visibility,
        asset: cfg.asset,
        price_raw: cfg.priceRaw,
        pay_to: cfg.payTo,
        expires_at: new Date(expires).toISOString(),
        pay_url: `${this.d.config.publicUrl}/orders/${id}/pay`,
        status_url: `${this.d.config.publicUrl}/orders/${id}`,
      },
    };
  }

  /** The order as its purchaser sees it. Needs the order secret. */
  async getOrder(id: string, secret: string | undefined): Promise<Record<string, unknown>> {
    const order = await this.loadOrder(this.d.db, id);
    // The same answer for an unknown order and a wrong secret.
    if (!order || !this.secretOk(order, secret)) throw new HttpError(404, "not_found", "no such order");
    const report = order.report_id
      ? (await rows<ReportRow>(this.d.db, sql`SELECT * FROM reports WHERE id = ${order.report_id}`))[0]
      : undefined;
    const n = order.network;
    return {
      order_id: order.id,
      network: n,
      subject: order.subject,
      window: { start: order.window_start, end: order.window_end },
      rule_version: order.rule_version,
      state: order.state,
      visibility_requested: order.visibility_requested,
      visibility: order.visibility,
      asset: order.asset,
      price_raw: order.price_raw,
      pay_to: order.pay_to,
      expires_at: new Date(Number(order.expires_ms)).toISOString(),
      needs_review: order.flag,
      payment: order.payment_tx_id
        ? {
            transaction_id: order.payment_tx_id,
            consensus_ts: order.paid_consensus_ts,
            purchaser: order.purchaser,
            direct_transfer: order.is_approval === null ? null : !order.is_approval,
            hashscan: hashscanTx(n, order.paid_consensus_ts ?? order.payment_tx_id),
          }
        : null,
      report:
        order.state === "DELIVERED" && report
          ? {
              report_id: report.id,
              url: this.reportUrl(report.id),
              sha256: report.sha256,
              visibility: report.visibility,
              hcs: report.hcs_sequence
                ? {
                    topic_id: report.hcs_topic_id,
                    sequence_number: report.hcs_sequence,
                    consensus_ts: report.hcs_consensus_ts,
                    hashscan_topic: hashscanTopic(n, report.hcs_topic_id!),
                    hashscan_message: report.hcs_consensus_ts ? hashscanTx(n, report.hcs_consensus_ts) : null,
                  }
                : null,
            }
          : null,
      refund: order.refund_tx_id
        ? {
            transaction_id: order.refund_tx_id,
            amount_raw: order.refund_amount_raw,
            hashscan: hashscanTx(n, toMirrorTxId(order.refund_tx_id) ?? order.refund_tx_id),
          }
        : null,
    };
  }

  private payBody(order: OrderRow): Record<string, unknown> {
    return {
      order_id: order.id,
      state: order.state,
      status_url: `${this.d.config.publicUrl}/orders/${order.id}`,
      // The report URL of a private report is given on the status URL, which needs the secret.
      report_url:
        order.state === "DELIVERED" && order.visibility === "public" && order.report_id
          ? this.reportUrl(order.report_id)
          : null,
    };
  }

  private decodeHeader(header: string, expected: Expected): PaymentPayload | string {
    let payload: PaymentPayload;
    try {
      payload = decodePaymentSignatureHeader(header);
    } catch {
      return "the payment header cannot be decoded";
    }
    const req = requirementsFor(expected);
    const a = payload?.accepted;
    if (
      !a ||
      a.scheme !== req.scheme ||
      a.network !== req.network ||
      a.asset !== req.asset ||
      String(a.amount) !== req.amount ||
      a.payTo !== req.payTo
    ) {
      return "the payment was made for different requirements than this quote";
    }
    return payload;
  }

  /**
   * `POST /orders/{id}/pay`. Without a payment header: the x402 quote. With one: decode
   * and check it, store its transaction id as PAYING, and only then ask the facilitator
   * to settle. The same header sent twice makes one settlement and one job.
   */
  async pay(id: string, header: string | undefined): Promise<PayResult> {
    const { db } = this.d;
    let order = await this.loadOrder(db, id);
    if (!order) throw new HttpError(404, "not_found", "no such order");
    const resource = `${this.d.config.publicUrl}/orders/${order.id}/pay`;
    if (order.state !== "QUOTED" && order.state !== "PAYING" && order.state !== "EXPIRED") {
      // Already paid: the status, and no new charge.
      return { kind: "accepted", body: this.payBody(order), settled: null };
    }
    const expired = () => new HttpError(410, "order_expired", "this quote has expired; create a new order");
    if (order.state === "EXPIRED" || (order.state === "QUOTED" && Number(order.expires_ms) <= this.now())) throw expired();

    const expected = this.expectedOf(order);
    const requirements = requirementsFor(expected);
    if (!header) return { kind: "payment_required", requirements, resource };

    const payload = this.decodeHeader(header, expected);
    if (typeof payload === "string") return { kind: "payment_required", requirements, resource, error: payload };
    let inspected;
    try {
      inspected = this.d.settler.inspect(payload);
    } catch (err) {
      if (!(err instanceof PaymentUndecodable)) throw err;
      return { kind: "payment_required", requirements, resource, error: err.message };
    }
    const pre = checkInspected(inspected, expected);
    if (!pre.ok) return { kind: "payment_required", requirements, resource, error: `${pre.code}: ${pre.detail}` };
    const txId = inspected.transactionId;
    const validUntil = txValidUntilMs(txId);
    if (validUntil <= this.now()) {
      return { kind: "payment_required", requirements, resource, error: "the signed transaction has expired" };
    }

    // Claim the order for this transaction id, under a row lock.
    let claim: "claimed" | "in_flight" | "already";
    try {
      claim = await db.transaction(async (tx) => {
        const t = tx as unknown as Db;
        const o = await this.loadOrder(t, id, true);
        if (!o) throw new HttpError(404, "not_found", "no such order");
        if (o.state === "PAYING") {
          if (o.payment_tx_id === txId) return "in_flight";
          throw new HttpError(409, "payment_in_flight", "another payment for this order is being settled");
        }
        if (o.state !== "QUOTED") return o.state === "EXPIRED" ? Promise.reject(expired()) : "already";
        if (Number(o.expires_ms) <= this.now()) throw expired();
        const used = await rows<{ x: number }>(
          t,
          sql`SELECT 1 AS x FROM orders WHERE network = ${o.network} AND payment_tx_id = ${txId} AND id <> ${id}
              UNION ALL SELECT 1 FROM used_payments WHERE network = ${o.network} AND tx_id = ${txId}
              UNION ALL SELECT 1 FROM lookups WHERE network = ${o.network} AND payment_tx_id = ${txId}`,
        );
        if (used.length > 0) throw new HttpError(409, "payment_reused", "this payment was already used");
        const [q] = await rows<{ queued: unknown }>(
          t,
          sql`SELECT count(*) AS queued FROM jobs WHERE network = ${o.network} AND state = 'queued'`,
        );
        if (Number(q?.queued ?? 0) >= this.d.config.maxQueuedJobs) {
          throw new HttpError(503, "queue_full", "the report queue is full; nothing was charged, try again shortly");
        }
        await t.execute(sql`UPDATE orders SET state = 'PAYING', payment_tx_id = ${txId},
          payment_valid_until_ms = ${validUntil}, error = NULL, updated_ms = ${this.now()} WHERE id = ${id}`);
        return "claimed";
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // The unique index on (network, payment_tx_id) is the backstop for two orders racing.
      if (/orders_payment_tx_id_uq|duplicate key/i.test(String((err as Error).message))) {
        throw new HttpError(409, "payment_reused", "this payment was already used");
      }
      throw err;
    }

    let settled: { transaction: string; network: string } | null = null;
    if (claim === "claimed") {
      await this.fault("before_settle", id);
      const outcome = await this.d.settler.settle(order.network, payload, requirements);
      await this.fault("after_settle", id);
      if (outcome.success) {
        settled = { transaction: txId, network: requirements.network };
        if (outcome.transactionId && outcome.transactionId !== txId) {
          this.log(`order ${id}: facilitator named ${outcome.transactionId}, the signed transfer is ${txId}`);
        }
        await this.confirmOrder(id, this.d.config.confirmAttempts);
      } else if (outcome.notSubmitted) {
        // Refused before anything was sent: the quote is open again at once.
        await db.execute(sql`UPDATE orders SET state = 'QUOTED', payment_tx_id = NULL, payment_valid_until_ms = NULL,
          error = ${outcome.errorReason ?? "refused"}, updated_ms = ${this.now()}
          WHERE id = ${id} AND state = 'PAYING' AND payment_tx_id = ${txId}`);
        return {
          kind: "payment_required",
          requirements,
          resource,
          error: `the facilitator refused the payment: ${outcome.errorReason ?? "no reason given"}`,
        };
      } else {
        // It may or may not have been submitted. The mirror node decides; the reconciler keeps looking.
        await this.confirmOrder(id, 2);
      }
    } else if (claim === "in_flight") {
      await this.confirmOrder(id, 1);
    }

    order = (await this.loadOrder(db, id))!;
    if (order.state === "QUOTED") {
      return {
        kind: "payment_required",
        requirements,
        resource,
        error: order.error ? `the payment did not go through: ${order.error}` : "the payment did not go through",
      };
    }
    return { kind: "accepted", body: this.payBody(order), settled };
  }

  /**
   * Look the stored transaction id of a PAYING order up on the mirror node and act on
   * what is there. Safe to call any number of times, from the pay request, at start-up
   * and from the reconciler.
   */
  async confirmOrder(id: string, attempts: number): Promise<void> {
    const { db } = this.d;
    const order = await this.loadOrder(db, id);
    if (!order || order.state !== "PAYING" || order.flag || !order.payment_tx_id) return;
    const expected = this.expectedOf(order);
    const mirror = this.d.mirror(order.network);
    let v: Verification = { ok: false, kind: "not_found", detail: "not looked up" };
    for (let i = 0; i < attempts; i += 1) {
      if (i > 0) await this.sleep(this.d.config.confirmDelayMs);
      let records;
      try {
        records = await mirror.getTransactionsById(order.payment_tx_id);
      } catch (err) {
        // A slow or failing mirror node leaves the order in PAYING; it never fails it.
        this.log(`order ${id}: mirror node lookup failed: ${(err as Error).message}`);
        return;
      }
      v = verifyPayment(records, expected);
      if (v.ok || v.kind !== "not_found") break;
    }
    const txId = order.payment_tx_id;
    const now = this.now();

    if (v.ok) {
      const paid = v;
      await db.transaction(async (tx) => {
        const t = tx as unknown as Db;
        const o = await this.loadOrder(t, id, true);
        if (!o || o.state !== "PAYING" || o.payment_tx_id !== txId) return;
        const fresh = await rows<{ ref: string }>(
          t,
          sql`INSERT INTO used_payments (network, consensus_ts, tx_id, purpose, ref)
              VALUES (${o.network}, ${paid.consensusTs}, ${txId}, 'order', ${id})
              ON CONFLICT (network, consensus_ts) DO NOTHING RETURNING ref`,
        );
        if (fresh.length === 0) {
          await t.execute(sql`UPDATE orders SET flag = 'payment_reused',
            error = 'this settlement already paid for something else', updated_ms = ${now} WHERE id = ${id}`);
          return;
        }
        const visibility = effectiveVisibility(o.visibility_requested, o.subject, paid.purchaser, paid.isApproval);
        // Paid, capacity reserved and receipt booked in one transaction.
        await t.execute(sql`UPDATE orders SET state = 'PAID', paid_consensus_ts = ${paid.consensusTs},
          purchaser = ${paid.purchaser}, is_approval = ${paid.isApproval}, visibility = ${visibility},
          paid_ms = ${now}, error = NULL, updated_ms = ${now} WHERE id = ${id}`);
        await t.execute(sql`INSERT INTO jobs (order_id, network, state, created_ms, updated_ms)
          VALUES (${id}, ${o.network}, 'queued', ${now}, ${now}) ON CONFLICT (order_id) DO NOTHING`);
        await this.book(t, {
          network: o.network,
          kind: "receipt",
          asset: o.asset,
          amountRaw: o.price_raw,
          ts: paid.consensusTs,
          counterparty: paid.purchaser,
          orderId: id,
          idemKey: `receipt:${o.network}:${paid.consensusTs}`,
          eventTs: paid.consensusTs,
          txId,
        });
      });
      return;
    }

    if (v.kind === "ambiguous" || v.kind === "mismatch") {
      // Not accepted automatically. A person looks at it; the order stays where it is.
      await db.execute(sql`UPDATE orders SET flag = ${v.kind}, error = ${v.detail}, updated_ms = ${now}
        WHERE id = ${id} AND state = 'PAYING' AND payment_tx_id = ${txId}`);
      this.log(`order ${id}: payment ${txId} needs review (${v.kind}): ${v.detail}`);
      return;
    }
    const gone = v.kind === "failed" || now > Number(order.payment_valid_until_ms) + NOT_FOUND_GRACE_MS;
    if (gone) {
      const next = Number(order.expires_ms) > now ? "QUOTED" : "EXPIRED";
      const why = v.kind === "failed" ? v.detail : "the transaction never appeared";
      await db.execute(sql`UPDATE orders SET state = ${next}, payment_tx_id = NULL, payment_valid_until_ms = NULL,
        error = ${why}, updated_ms = ${now} WHERE id = ${id} AND state = 'PAYING' AND payment_tx_id = ${txId}`);
    }
  }

  // --- ledger ---------------------------------------------------------------------------

  /** Add one entry to the CPA's own books. Idempotent on `idemKey`. Call inside a transaction. */
  private async book(
    t: Db,
    e: {
      network: Network;
      kind: LedgerKind;
      asset: string;
      amountRaw: string;
      ts: string;
      counterparty: AccountId | null;
      orderId: string | null;
      idemKey: string;
      /** When the account's balance moved. A refund's is filled in when its transfer is read on the mirror node. */
      eventTs?: string | null;
      txId?: string | null;
    },
  ): Promise<void> {
    await bookEntry(t, this.now(), e);
  }

  /**
   * Read the account's own records back from the mirror node and complete the books:
   * capital, hourly fees, unsolicited transfers, and the balance at a cutoff to compare
   * with (ledger.ts). One bounded pass.
   */
  async reconcileLedger(network: Network): Promise<void> {
    await this.books.pass(network);
  }

  /** Publish every unpublished ledger entry to the ledger topic, in order. Stops at the first failure. */
  async publishLedger(network: Network): Promise<number> {
    const { db } = this.d;
    const pending = await rows<LedgerRow>(
      db,
      sql`SELECT * FROM ledger_entries WHERE network = ${network} AND hcs_sequence IS NULL ORDER BY n`,
    );
    let published = 0;
    for (const e of pending) {
      const message = ledgerMessage({
        n: Number(e.n),
        kind: e.kind,
        asset: e.asset,
        amountRaw: e.amount_raw,
        usd: e.usd,
        ts: e.ts,
        counterparty: e.counterparty,
        orderId: e.order_id,
        since: e.since_ts,
      });
      const ref = `ledger:${network}:${e.n}`;
      try {
        await this.fault("before_publish", ref);
        const res = await this.d.signer.publish({ network, topic: "ledger", message, idempotencyKey: ref });
        await this.fault("after_publish", ref);
        await db.execute(sql`UPDATE ledger_entries SET hcs_topic_id = ${res.topicId},
          hcs_sequence = ${String(res.sequenceNumber)}, hcs_consensus_ts = ${res.consensusTimestamp},
          hcs_tx_id = ${res.transactionId} WHERE network = ${network} AND n = ${e.n}`);
        published += 1;
      } catch (err) {
        if (err instanceof Crash) throw err;
        this.log(`ledger ${ref}: publish failed: ${(err as Error).message}`);
        break;
      }
    }
    return published;
  }

  /** The CPA's own books for one network, with the per-asset sums. Public. */
  async ledger(network: Network): Promise<Record<string, unknown>> {
    const cfg = this.networkConfig(network);
    const entries = await rows<LedgerRow>(
      this.d.db,
      sql`SELECT * FROM ledger_entries WHERE network = ${network} ORDER BY n`,
    );
    // Every entry, signed. The comparison with the account's balance is at a cutoff: `reconciliation`.
    const booked: Reconciliation[] = reconcile(
      entries.map((e) => ({ kind: e.kind, asset: e.asset, amountRaw: e.amount_raw })),
      {},
    );
    const view = await this.books.view(
      cfg,
      entries.map((e) => ({ ...e, n: Number(e.n) })),
    );
    const related = new Set(cfg.relatedAccounts);
    return {
      network,
      account: cfg.payTo,
      account_hashscan: hashscanAccount(network, cfg.payTo),
      entries: entries.map((e) => ({
        n: Number(e.n),
        kind: e.kind,
        asset: e.asset,
        amount_raw: e.amount_raw,
        usd: e.usd,
        ts: e.ts,
        counterparty: e.counterparty,
        order: e.order_id,
        hcs: e.hcs_sequence
          ? { topic_id: e.hcs_topic_id, sequence_number: e.hcs_sequence, consensus_ts: e.hcs_consensus_ts }
          : null,
        // One of our own accounts is on the other side: counted, and kept out of external revenue.
        related_party: e.counterparty !== null && related.has(e.counterparty),
        // When the account's balance moved. For a fees entry: the cutoff, and `since` is where its span starts.
        event_ts: e.event_ts,
        since: e.since_ts,
        transaction_id: e.tx_id,
        hashscan: e.event_ts && e.kind !== "fees" ? hashscanTx(network, e.event_ts) : null,
      })),
      totals: booked.map((r) => ({ asset: r.asset, booked_raw: r.booked })),
      unpublished: entries.filter((e) => !e.hcs_sequence).length,
      reconciliation: view.reconciliation,
      summary: view.summary,
    };
  }

  // --- reports --------------------------------------------------------------------------

  private async evidenceFor(args: {
    reportId: string;
    network: Network;
    subject: string;
    purchaser: string | null;
    start: string;
    end: string;
    accountRecords: boolean;
  }) {
    const { db } = this.d;
    const { network, subject, start, end } = args;
    const cap = this.d.config.transactionCap;
    const pays = await rows<{
      consensus_ts: string;
      leg: number;
      tx_id: string;
      fee_payer: string;
      payer: string;
      payee: string;
      asset: string;
      amount_raw: string;
      is_approval: boolean;
    }>(
      db,
      sql`SELECT consensus_ts, leg, tx_id, fee_payer, payer, payee, asset, amount_raw, is_approval FROM payments
          WHERE network = ${network} AND (payee = ${subject} OR payer = ${subject})
            AND consensus_ts > ${start} AND consensus_ts <= ${end}
          ORDER BY consensus_ts, leg LIMIT ${cap + 1}`,
    );
    const payments: Payment[] = pays.map((p) => ({
      network,
      consensusTs: p.consensus_ts,
      leg: Number(p.leg),
      txId: p.tx_id,
      feePayer: p.fee_payer,
      payer: p.payer,
      payee: p.payee,
      asset: p.asset,
      amountRaw: p.amount_raw,
      isApproval: p.is_approval,
    }));
    const provenance = await listProvenance(db, network);
    const facilitators = await listFacilitators(db, network);
    const mark = (await watermark(db, network)) ?? end;

    let accountRecords = null;
    let accountRecordsPartial = false;
    if (args.accountRecords) {
      try {
        const got = await this.d.mirror(network).accountRecords(subject, start, end, cap);
        accountRecords = got.records;
        accountRecordsPartial = got.partial;
      } catch (err) {
        // The report still ships, and says it covers facilitator settlements only.
        this.log(`report ${args.reportId}: account records unavailable: ${(err as Error).message}`);
      }
    }
    return buildEvidence({
      reportId: args.reportId,
      network,
      subject,
      purchaser: args.purchaser,
      window: { start, end },
      watermark: mark,
      payments,
      provenance,
      facilitators,
      accountRecords,
      accountRecordsPartial,
      transactionCap: cap,
    });
  }

  /** `GET /reports/{id}`. A private report needs the secret of the order that bought it. */
  async getReport(id: string, secret: string | undefined): Promise<{ row: ReportRow; report: Report }> {
    const notFound = new HttpError(404, "not_found", "no such report");
    if (!/^rpt_[0-9a-f]{32}$/.test(id)) throw notFound;
    const [row] = await rows<ReportRow>(this.d.db, sql`SELECT * FROM reports WHERE id = ${id}`);
    if (!row) throw notFound;
    if (row.visibility !== "public") {
      const order = await this.loadOrder(this.d.db, row.order_id);
      // Unlisted: without the secret it does not exist.
      if (!order || !this.secretOk(order, secret)) throw notFound;
    }
    return { row, report: JSON.parse(row.body) as Report };
  }

  hcsOf(row: ReportRow): Record<string, unknown> | null {
    if (!row.hcs_sequence || !row.hcs_topic_id) return null;
    return {
      topic_id: row.hcs_topic_id,
      sequence_number: row.hcs_sequence,
      consensus_ts: row.hcs_consensus_ts,
      transaction_id: row.hcs_tx_id,
      hashscan_topic: hashscanTopic(row.network, row.hcs_topic_id),
    };
  }

  // --- jobs -----------------------------------------------------------------------------

  private async claimJob(network: Network): Promise<string | null> {
    const now = this.now();
    const got = await rows<{ order_id: string }>(
      this.d.db,
      sql`UPDATE jobs SET lease_owner = ${this.owner}, lease_until_ms = ${now + this.d.config.leaseMs},
            attempts = attempts + 1, updated_ms = ${now}
          WHERE order_id = (
            SELECT order_id FROM jobs WHERE network = ${network} AND state = 'queued'
              AND (lease_until_ms IS NULL OR lease_until_ms < ${now})
            ORDER BY created_ms, order_id LIMIT 1 FOR UPDATE SKIP LOCKED)
          RETURNING order_id`,
    );
    return got[0]?.order_id ?? null;
  }

  /** Run queued jobs for one network, at most `jobConcurrency` at a time, until none can be claimed. */
  async runJobs(network: Network): Promise<number> {
    let ran = 0;
    for (;;) {
      const batch: string[] = [];
      while (batch.length < this.d.config.jobConcurrency) {
        const id = await this.claimJob(network);
        if (!id) break;
        batch.push(id);
      }
      if (batch.length === 0) return ran;
      const results = await Promise.allSettled(batch.map((id) => this.runJob(id)));
      ran += batch.length;
      const crash = results.find((r) => r.status === "rejected");
      if (crash && crash.status === "rejected") throw crash.reason;
    }
  }

  private async refundDue(id: string, why: string): Promise<void> {
    const now = this.now();
    await this.d.db.transaction(async (tx) => {
      const t = tx as unknown as Db;
      const o = await this.loadOrder(t, id, true);
      if (!o || !["PAID", "BUILDING", "PUBLISHING"].includes(o.state)) return;
      await t.execute(sql`UPDATE orders SET state = 'REFUND_DUE', error = ${why}, updated_ms = ${now} WHERE id = ${id}`);
      await t.execute(sql`UPDATE jobs SET state = 'failed', lease_owner = NULL, lease_until_ms = NULL,
        last_error = ${why}, updated_ms = ${now} WHERE order_id = ${id}`);
    });
    this.log(`order ${id}: refund due: ${why}`);
  }

  /** One job: build the report, store it with its hash, publish its hash when it is public, deliver. */
  async runJob(id: string): Promise<void> {
    const { db } = this.d;
    try {
      let order = await this.loadOrder(db, id);
      if (!order) return;
      if (!["PAID", "BUILDING", "PUBLISHING"].includes(order.state)) {
        await db.execute(sql`UPDATE jobs SET state = 'done', lease_owner = NULL, lease_until_ms = NULL,
          updated_ms = ${this.now()} WHERE order_id = ${id} AND state = 'queued'`);
        return;
      }
      const [job] = await rows<{ attempts: unknown }>(db, sql`SELECT attempts FROM jobs WHERE order_id = ${id}`);
      const late = this.now() > Number(order.paid_ms) + this.d.config.jobDeadlineMs;
      if (late || Number(job?.attempts ?? 0) > this.d.config.maxJobAttempts) {
        await this.refundDue(id, late ? "the report was not delivered within the time limit" : "the job kept failing");
        return;
      }

      if (order.state === "PAID") {
        await db.execute(sql`UPDATE orders SET state = 'BUILDING', updated_ms = ${this.now()}
          WHERE id = ${id} AND state = 'PAID'`);
        order = (await this.loadOrder(db, id))!;
      }

      const rid = reportId(order.network, order.id);
      if (order.state === "BUILDING") {
        const visibility: Visibility = order.visibility ?? "private";
        const evidence = await this.evidenceFor({
          reportId: rid,
          network: order.network,
          subject: order.subject,
          purchaser: order.purchaser,
          start: order.window_start,
          end: order.window_end,
          accountRecords: true,
        });
        evidence.note = await checkedNote(this.writeNote, evidence);
        const report = sealReport(evidence);
        const now = this.now();
        await db.transaction(async (tx) => {
          const t = tx as unknown as Db;
          await t.execute(sql`INSERT INTO reports
            (id, order_id, network, subject, purchaser, window_start, window_end, rule_version, visibility, body,
             sha256, created_ms)
            VALUES (${rid}, ${id}, ${order!.network}, ${order!.subject}, ${order!.purchaser}, ${order!.window_start},
             ${order!.window_end}, ${report.rule_version}, ${visibility}, ${canonicalJson(report)}, ${report.sha256},
             ${now})
            ON CONFLICT (id) DO NOTHING`);
          await t.execute(sql`UPDATE orders SET state = 'PUBLISHING', report_id = ${rid}, updated_ms = ${now}
            WHERE id = ${id} AND state = 'BUILDING'`);
        });
        order = (await this.loadOrder(db, id))!;
      }

      if (order.state === "PUBLISHING") {
        const [report] = await rows<ReportRow>(db, sql`SELECT * FROM reports WHERE id = ${rid}`);
        if (!report) throw new Error(`report ${rid} is missing`);
        if (report.visibility === "public" && !report.hcs_sequence) {
          const url = this.reportUrl(rid);
          const message = reportMessage(
            {
              id: rid,
              network: report.network,
              subject: report.subject,
              window: { start: report.window_start, end: report.window_end },
              ruleVersion: report.rule_version,
              sha256: report.sha256,
              url,
            },
            this.d.config.publicUrl,
          );
          const ref = `report:${rid}`;
          await this.fault("before_publish", ref);
          // The same key on every retry: a crash after the submit cannot publish twice.
          const res = await this.d.signer.publish({
            network: report.network,
            topic: "report",
            message,
            idempotencyKey: ref,
          });
          await this.fault("after_publish", ref);
          await db.execute(sql`UPDATE reports SET hcs_topic_id = ${res.topicId},
            hcs_sequence = ${String(res.sequenceNumber)}, hcs_consensus_ts = ${res.consensusTimestamp},
            hcs_tx_id = ${res.transactionId} WHERE id = ${rid}`);
        }
        const now = this.now();
        await db.transaction(async (tx) => {
          const t = tx as unknown as Db;
          await t.execute(sql`UPDATE orders SET state = 'DELIVERED', error = NULL, updated_ms = ${now}
            WHERE id = ${id} AND state = 'PUBLISHING'`);
          await t.execute(sql`UPDATE jobs SET state = 'done', lease_owner = NULL, lease_until_ms = NULL,
            updated_ms = ${now} WHERE order_id = ${id}`);
        });
      }
    } catch (err) {
      if (err instanceof Crash) throw err;
      const message = (err as Error).message ?? String(err);
      this.log(`job ${id}: ${message}`);
      const now = this.now();
      // Retry with the same idempotency key, a little later each time. A signer that answers
      // 503 `publish_pending` is waiting on its own earlier submit; the deadline decides when to stop.
      const [j] = await rows<{ attempts: unknown }>(db, sql`SELECT attempts FROM jobs WHERE order_id = ${id}`);
      const wait = Math.min(JOB_RETRY_MS * Math.max(1, Number(j?.attempts ?? 1)), JOB_RETRY_MAX_MS);
      await db.execute(sql`UPDATE jobs SET lease_owner = NULL, lease_until_ms = ${now + wait},
        last_error = ${message.slice(0, 500)}, updated_ms = ${now} WHERE order_id = ${id} AND state = 'queued'`);
    }
  }

  // --- refunds --------------------------------------------------------------------------

  /**
   * REFUND_DUE: the signer prepares the refund with a fixed transaction id, the id is
   * stored and the order becomes REFUNDING; only then is it submitted. REFUNDING: ask the
   * signer until it says confirmed. The signer keeps one refund record per payment and
   * checks the payment on the mirror node itself, so a repeat can never pay twice.
   */
  async processRefunds(network: Network): Promise<void> {
    const { db } = this.d;
    const due = await rows<OrderRow>(
      db,
      sql`SELECT * FROM orders WHERE network = ${network} AND state = 'REFUND_DUE' AND flag IS NULL ORDER BY paid_ms`,
    );
    for (const o of due) {
      if (!o.paid_consensus_ts) continue;
      try {
        await this.prepareRefund(o);
      } catch (err) {
        if (err instanceof Crash) throw err;
        await this.refundRefused(o.id, err);
        this.log(`order ${o.id}: refund not prepared: ${(err as Error).message}`);
      }
    }

    const refunding = await rows<OrderRow>(
      db,
      sql`SELECT * FROM orders WHERE network = ${network} AND state = 'REFUNDING' AND flag IS NULL ORDER BY paid_ms`,
    );
    for (const o of refunding) {
      const last = num(o.refund_submitted_ms);
      if (last !== null && this.now() < last) continue;
      const req = { network, paymentConsensusTs: o.paid_consensus_ts! };
      try {
        await this.fault("before_refund_submit", o.id);
        const res = await this.d.signer.refundSubmit(req);
        await this.fault("after_refund_submit", o.id);
        if (res.state === "confirmed") await this.refunded(o.id, res.refundTransactionId);
        else {
          await db.execute(sql`UPDATE orders SET refund_tx_id = ${res.refundTransactionId},
            refund_submitted_ms = ${this.now() + REFUND_POLL_MS}, updated_ms = ${this.now()}
            WHERE id = ${o.id} AND state = 'REFUNDING'`);
        }
      } catch (err) {
        if (err instanceof Crash) throw err;
        if (err instanceof SignerError && err.code === "refund_not_prepared") {
          // The signer has no record (it lost it, or never stored it): prepare again. This
          // is the only path back to prepare; a refund that stays "submitted" is only polled.
          try {
            await this.prepareRefund(o);
          } catch (e) {
            if (e instanceof Crash) throw e;
            await this.refundRefused(o.id, e);
          }
        } else if (err instanceof SignerError && (err.code === "awaiting_expiry" || err.status === 429)) {
          await db.execute(sql`UPDATE orders SET refund_submitted_ms = ${this.now() + REFUND_AWAIT_EXPIRY_MS}
            WHERE id = ${o.id} AND state = 'REFUNDING'`);
        }
        this.log(`order ${o.id}: refund not submitted: ${(err as Error).message}`);
      }
    }
  }

  /**
   * A 422 from the signer (`payment_ambiguous`, `payment_not_from_facilitator`,
   * `asset_not_refundable`) means it will never refund this payment by itself. Flag the
   * order for a person and stop asking.
   */
  private async refundRefused(id: string, err: unknown): Promise<void> {
    if (!(err instanceof SignerError) || err.status !== 422) return;
    await this.d.db.execute(sql`UPDATE orders SET flag = 'refund_refused',
      error = ${`${err.code ?? "refused"}: ${err.message}`.slice(0, 500)}, updated_ms = ${this.now()} WHERE id = ${id}`);
  }

  private async prepareRefund(o: OrderRow): Promise<void> {
    await this.fault("before_refund_prepare", o.id);
    const prepared = await this.d.signer.refundPrepare({ network: o.network, paymentConsensusTs: o.paid_consensus_ts! });
    await this.fault("after_refund_prepare", o.id);
    const now = this.now();
    await this.d.db.execute(sql`UPDATE orders SET state = 'REFUNDING', refund_tx_id = ${prepared.refundTransactionId},
      refund_amount_raw = ${prepared.amountRaw}, refund_prepared_ms = ${now}, refund_submitted_ms = NULL,
      updated_ms = ${now} WHERE id = ${o.id} AND state IN ('REFUND_DUE', 'REFUNDING')`);
    if (prepared.state === "confirmed") await this.refunded(o.id, prepared.refundTransactionId);
  }

  private async refunded(id: string, refundTxId: string): Promise<void> {
    const now = this.now();
    await this.d.db.transaction(async (tx) => {
      const t = tx as unknown as Db;
      const o = await this.loadOrder(t, id, true);
      if (!o || o.state !== "REFUNDING") return;
      await t.execute(sql`UPDATE orders SET state = 'REFUNDED', refund_tx_id = ${refundTxId}, updated_ms = ${now}
        WHERE id = ${id}`);
      // Its own kind, so it is never read as revenue returning. Keyed on the payment: one refund per payment.
      await this.book(t, {
        network: o.network,
        kind: "refund",
        asset: o.asset,
        amountRaw: o.refund_amount_raw ?? o.price_raw,
        ts: o.paid_consensus_ts!,
        counterparty: o.purchaser,
        orderId: id,
        idemKey: `refund:${o.network}:${o.paid_consensus_ts}`,
      });
    });
  }

  // --- loops ----------------------------------------------------------------------------

  /** Expire stale quotes, settle every PAYING order against the mirror node, and catch jobs past their deadline. */
  async reconcile(network: Network): Promise<void> {
    const { db } = this.d;
    const now = this.now();
    await db.execute(sql`UPDATE orders SET state = 'EXPIRED', updated_ms = ${now}
      WHERE network = ${network} AND state = 'QUOTED' AND expires_ms <= ${now}`);
    const paying = await rows<{ id: string }>(
      db,
      sql`SELECT id FROM orders WHERE network = ${network} AND state = 'PAYING' AND flag IS NULL ORDER BY updated_ms`,
    );
    for (const { id } of paying) await this.confirmOrder(id, 1);
    const late = await rows<{ id: string }>(
      db,
      sql`SELECT id FROM orders WHERE network = ${network} AND state IN ('PAID', 'BUILDING', 'PUBLISHING')
          AND paid_ms < ${now - this.d.config.jobDeadlineMs}`,
    );
    for (const { id } of late) await this.refundDue(id, "the report was not delivered within the time limit");
  }

  /** One pass of everything for one network. The production loops and the tests both call this. */
  async tickNetwork(network: Network): Promise<void> {
    await this.reconcile(network);
    await this.runJobs(network);
    await this.processRefunds(network);
    await this.publishLedger(network);
  }

  async tick(): Promise<void> {
    for (const cfg of Object.values(this.d.config.networks)) if (cfg) await this.tickNetwork(cfg.network);
  }

  /**
   * At start-up: drop every lease (their owners are gone), then one pass. Orders in PAID,
   * BUILDING and PUBLISHING resume from where they stopped; PAYING orders are looked up.
   */
  async recover(): Promise<void> {
    await this.d.db.execute(sql`UPDATE jobs SET lease_owner = NULL, lease_until_ms = NULL WHERE state = 'queued'`);
    await this.tick();
  }

  /**
   * Start one loop per network, so that free testnet traffic cannot hold up mainnet.
   * Returns a function that stops them.
   */
  start(intervalMs = 2000): () => void {
    let running = true;
    for (const cfg of Object.values(this.d.config.networks)) {
      if (!cfg) continue;
      void (async () => {
        while (running) {
          try {
            await this.tickNetwork(cfg.network);
          } catch (err) {
            this.log(`${cfg.network} loop: ${(err as Error).message}`);
          }
          await this.sleep(intervalMs);
        }
      })();
      // The books are read back from the mirror node on their own, slower loop: once at
      // start, then every few minutes. A slow mirror node holds up no order.
      void (async () => {
        while (running) {
          try {
            await this.reconcileLedger(cfg.network);
          } catch (err) {
            this.log(`${cfg.network} ledger: ${(err as Error).message}`);
          }
          await this.sleep(this.d.config.ledgerReconcileMs);
        }
      })();
    }
    return () => {
      running = false;
    };
  }

  // --- paid lookup ----------------------------------------------------------------------

  /**
   * `GET /lookup/{account}`: one account's observed cash flow and links, paid per call.
   * No job, no note, no HCS message. The data is served once the payment is found on the
   * mirror node; the same payment header can fetch the same account again for ten minutes.
   */
  async lookup(networkInput: unknown, account: string, header: string | undefined): Promise<LookupResult> {
    const cfg = this.networkConfig(networkInput);
    const network = cfg.network;
    if (!ID.test(account)) throw new HttpError(400, "bad_account", 'account must be an id such as "0.0.1234"');
    const { db } = this.d;
    const mark = await watermark(db, network);
    if (!mark) throw new HttpError(503, "not_indexed", `nothing is indexed on ${network} yet`);
    const expected: Expected = {
      network,
      asset: cfg.asset,
      amountRaw: cfg.lookupPriceRaw,
      payTo: cfg.payTo,
      feePayer: cfg.feePayer,
    };
    const requirements = requirementsFor(expected);
    const resource = `${this.d.config.publicUrl}/lookup/${account}?network=${network}`;
    const required = (error?: string): LookupResult => ({ kind: "payment_required", requirements, resource, error });
    if (!header) return required();
    const payload = this.decodeHeader(header, expected);
    if (typeof payload === "string") return required(payload);
    let inspected;
    try {
      inspected = this.d.settler.inspect(payload);
    } catch (err) {
      if (!(err instanceof PaymentUndecodable)) throw err;
      return required(err.message);
    }
    const pre = checkInspected(inspected, expected);
    if (!pre.ok) return required(`${pre.code}: ${pre.detail}`);
    const txId = inspected.transactionId;
    const now = this.now();

    const usedElsewhere = await rows<{ x: number }>(
      db,
      sql`SELECT 1 AS x FROM orders WHERE network = ${network} AND payment_tx_id = ${txId}`,
    );
    if (usedElsewhere.length > 0) throw new HttpError(409, "payment_reused", "this payment was already used");
    const id = `lk_${randomBytes(12).toString("hex")}`;
    const inserted = await rows<{ id: string }>(
      db,
      sql`INSERT INTO lookups (id, network, account, asset, price_raw, pay_to, fee_payer, payment_tx_id,
            payment_valid_until_ms, state, created_ms)
          VALUES (${id}, ${network}, ${account}, ${cfg.asset}, ${cfg.lookupPriceRaw}, ${cfg.payTo}, ${cfg.feePayer},
            ${txId}, ${txValidUntilMs(txId)}, 'PAYING', ${now})
          ON CONFLICT (network, payment_tx_id) DO NOTHING RETURNING id`,
    );
    const [row] = await rows<LookupRow>(
      db,
      sql`SELECT * FROM lookups WHERE network = ${network} AND payment_tx_id = ${txId}`,
    );
    if (!row) throw new Error("lookup row vanished");
    if (inserted.length === 0) {
      // A replay. Only the same account, only for a while, and never a second settlement.
      if (row.account !== account || now > Number(row.created_ms) + LOOKUP_REPLAY_MS || row.state === "FAILED") {
        throw new HttpError(409, "payment_reused", "this payment was already used");
      }
    } else {
      if (txValidUntilMs(txId) <= now) {
        await db.execute(sql`UPDATE lookups SET state = 'FAILED', error = 'expired' WHERE id = ${row.id}`);
        return required("the signed transaction has expired");
      }
      await this.fault("before_settle", row.id);
      const outcome = await this.d.settler.settle(network, payload, requirements);
      await this.fault("after_settle", row.id);
      if (!outcome.success && outcome.notSubmitted) {
        await db.execute(sql`DELETE FROM lookups WHERE id = ${row.id}`);
        return required(`the facilitator refused the payment: ${outcome.errorReason ?? "no reason given"}`);
      }
    }

    if (row.state !== "PAID") {
      const mirror = this.d.mirror(network);
      let v: Verification = { ok: false, kind: "not_found", detail: "not looked up" };
      for (let i = 0; i < this.d.config.confirmAttempts; i += 1) {
        if (i > 0) await this.sleep(this.d.config.confirmDelayMs);
        v = verifyPayment(await mirror.getTransactionsById(txId), expected);
        if (v.ok || v.kind !== "not_found") break;
      }
      if (!v.ok) {
        if (v.kind === "not_found") {
          throw new HttpError(504, "payment_unconfirmed", "the payment is not on the mirror node yet; send the same request again", {
            retry_after_seconds: 5,
          });
        }
        await db.execute(sql`UPDATE lookups SET state = 'FAILED', error = ${v.detail} WHERE id = ${row.id}`);
        throw new HttpError(402, "payment_not_accepted", `the payment was not accepted: ${v.kind}`);
      }
      const paid = v;
      const fresh = await db.transaction(async (tx) => {
        const t = tx as unknown as Db;
        const ins = await rows<{ ref: string }>(
          t,
          sql`INSERT INTO used_payments (network, consensus_ts, tx_id, purpose, ref)
              VALUES (${network}, ${paid.consensusTs}, ${txId}, 'lookup', ${row.id})
              ON CONFLICT (network, consensus_ts) DO NOTHING RETURNING ref`,
        );
        if (ins.length === 0) return false;
        await t.execute(sql`UPDATE lookups SET state = 'PAID', paid_consensus_ts = ${paid.consensusTs},
          payer = ${paid.purchaser} WHERE id = ${row.id}`);
        await this.book(t, {
          network,
          kind: "receipt",
          asset: cfg.asset,
          amountRaw: cfg.lookupPriceRaw,
          ts: paid.consensusTs,
          counterparty: paid.purchaser,
          orderId: row.id,
          idemKey: `receipt:${network}:${paid.consensusTs}`,
          eventTs: paid.consensusTs,
          txId,
        });
        return true;
      });
      if (!fresh) {
        const [again] = await rows<LookupRow>(db, sql`SELECT * FROM lookups WHERE id = ${row.id}`);
        if (again?.state !== "PAID") throw new HttpError(409, "payment_reused", "this payment was already used");
      }
    }

    const evidence = await this.evidenceFor({
      reportId: row.id,
      network,
      subject: account,
      purchaser: null,
      start: HACK_START,
      end: mark,
      accountRecords: false,
    });
    const { report_id: _r, purchaser: _p, note: _n, ...books } = evidence;
    return {
      kind: "ok",
      body: { ...books, account, kind: "lookup", scope: "facilitator settlements only" },
      settled: { transaction: txId, network: requirements.network },
    };
  }

  // --- health ---------------------------------------------------------------------------

  private async ledgerHealth(cfg: NetworkConfig): Promise<Record<string, unknown>> {
    const ledger = await this.ledger(cfg.network);
    const r = ledger.reconciliation as { status: string; cutoff: string | null; unexplained: unknown[] };
    return { reconciliation: r.status, cutoff: r.cutoff, unexplained: r.unexplained.length, unpublished: ledger.unpublished };
  }

  async health(): Promise<Record<string, unknown>> {
    const networks: Record<string, unknown> = {};
    for (const cfg of Object.values(this.d.config.networks)) {
      if (!cfg) continue;
      const [c] = await rows<{ unpaid: unknown; queued: unknown; refunds: unknown; review: unknown }>(
        this.d.db,
        sql`SELECT
          (SELECT count(*) FROM orders WHERE network = ${cfg.network} AND state IN ('QUOTED', 'PAYING')
            AND (state = 'PAYING' OR expires_ms > ${this.now()})) AS unpaid,
          (SELECT count(*) FROM jobs WHERE network = ${cfg.network} AND state = 'queued') AS queued,
          (SELECT count(*) FROM orders WHERE network = ${cfg.network} AND state IN ('REFUND_DUE', 'REFUNDING')) AS refunds,
          (SELECT count(*) FROM orders WHERE network = ${cfg.network} AND flag IS NOT NULL) AS review`,
      );
      networks[cfg.network] = {
        account: cfg.payTo,
        asset: cfg.asset,
        price_raw: cfg.priceRaw,
        lookup_price_raw: cfg.lookupPriceRaw,
        watermark: await watermark(this.d.db, cfg.network),
        unpaid_orders: Number(c?.unpaid ?? 0),
        queued_jobs: Number(c?.queued ?? 0),
        refunds_in_progress: Number(c?.refunds ?? 0),
        needs_review: Number(c?.review ?? 0),
        ledger: await this.ledgerHealth(cfg),
      };
    }
    return { ok: true, rule_version: RULE_VERSION, signer: (await this.d.signer.health()) ? "ok" : "unreachable", networks };
  }
}

export { MAX_VALID_MS };
