// The three things the signer will do for the agent (docs/ARCHITECTURE.md section 11):
// publish a topic message, refund a payment, pay an allowlisted provider. Each one is
// bounded by caps the signer records itself, and every transfer goes out under a
// transaction id that was stored before anything was sent, so a crash or a repeated
// request cannot move money twice.
import { matchSettlement, txIdAccount } from "@fortune402/books";
import { HBAR } from "@fortune402/shared";
import type { Network } from "@fortune402/shared";
import type { NetworkKeys, Provider, SignerConfig } from "./config";
import { LedgerError, MirrorError } from "./hedera";
import type { Ledger, Mirror } from "./hedera";
import { dayUsage, utcDay } from "./store";
import type { InputRecord, PendingPublish, PendingTransfer, PublishResult, RefundRecord, StateStore, TransferState } from "./store";

export interface OpsDeps {
  config: SignerConfig;
  store: StateStore;
  ledger: Ledger;
  mirror: Mirror;
  /** Milliseconds since the epoch. Tests move this clock. */
  now?: () => number;
}

/** A refusal with the HTTP status the caller should see. The message never contains a key. */
export class OpError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 413 | 422 | 429 | 502 | 503,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_MESSAGE_BYTES = 1024;
const MAX_MEMO_BYTES = 100;
/**
 * A stored transaction id counts as never used only when the mirror node's newest
 * ingested transaction is at least this far past the id's validity window.
 */
export const MIRROR_PAST_MARGIN_MS = 10_000;

const CONSENSUS_TS = /^\d{1,12}\.\d{9}$/;
const ENTITY_ID = /^\d+\.\d+\.\d+$/;
const AMOUNT = /^[1-9]\d{0,14}$/;
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,128}$/;

export interface PublishInput {
  network: unknown;
  topic: unknown;
  message: unknown;
  idempotencyKey?: unknown;
}
export interface RefundInput {
  network: unknown;
  paymentConsensusTs: unknown;
}
export interface PayInputInput {
  network: unknown;
  providerId: unknown;
  amountRaw: unknown;
  asset: unknown;
  memo?: unknown;
  idempotencyKey: unknown;
}

export interface RefundView {
  refundTransactionId: string;
  to: string;
  asset: string;
  amountRaw: string;
  state: TransferState;
}

export type Ops = ReturnType<typeof createOps>;

export function createOps(deps: OpsDeps) {
  const { config, store, ledger, mirror } = deps;
  const now = deps.now ?? Date.now;

  // One request at a time per payment or idempotency key, so two identical requests that
  // arrive together cannot both decide to send.
  const locks = new Map<string, Promise<unknown>>();
  function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => undefined);
    locks.set(key, tail);
    void tail.then(() => {
      if (locks.get(key) === tail) locks.delete(key);
    });
    return run;
  }

  function networkOf(value: unknown): NetworkKeys {
    if (value !== "testnet" && value !== "mainnet") {
      throw new OpError(400, "bad_network", 'network must be "testnet" or "mainnet"');
    }
    const keys = config.networks[value];
    if (!keys) throw new OpError(400, "network_not_configured", `${value} is not configured on this signer`);
    return keys;
  }

  function idempotencyKeyOf(value: unknown, required: boolean): string | null {
    if (value === undefined || value === null) {
      if (required) throw new OpError(400, "idempotency_key_required", "idempotencyKey is required");
      return null;
    }
    if (typeof value !== "string" || !IDEMPOTENCY_KEY.test(value)) {
      throw new OpError(400, "bad_idempotency_key", "idempotencyKey must be 1 to 128 printable characters without spaces");
    }
    return value;
  }

  async function fromMirror<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      const why = err instanceof MirrorError ? err.message : "mirror node lookup failed";
      throw new OpError(502, "mirror_unavailable", why);
    }
  }

  /**
   * True only when the mirror node itself has ingested transactions clearly later than
   * `validUntilMs`. Our own clock is not evidence: a mirror node that is behind or
   * partly unavailable answers "not found" for transactions that did happen.
   */
  async function mirrorIsPast(network: Network, validUntilMs: number): Promise<boolean> {
    const latest = await fromMirror(() => mirror.latestConsensusTs(network));
    if (!latest) return false;
    return Number(latest.split(".")[0]) * 1000 > validUntilMs + MIRROR_PAST_MARGIN_MS;
  }

  // --- publish ---------------------------------------------------------------------

  /**
   * Resolve a publish whose id was stored but whose outcome is unknown. Returns the
   * result when the message is on the ledger, null when it provably never happened
   * (the caller may send again), and throws while the answer is still open.
   */
  async function settlePending(network: Network, storeKey: string, pending: PendingPublish): Promise<PublishResult | null> {
    // Read the mirror node's high-water mark first, then look the id up: if the mark is
    // already past the window and the id is still absent, it can never appear.
    const past = now() > pending.validUntilMs && (await mirrorIsPast(network, pending.validUntilMs));
    const seen = await fromMirror(() => mirror.getByTransactionId(network, pending.transactionId));
    const ok = seen.find((r) => r.result === "SUCCESS");
    if (ok) {
      const found = await fromMirror(() => mirror.getTopicMessage(network, ok.consensus_timestamp));
      if (!found) throw new OpError(503, "publish_pending", "the message is on the ledger but not yet readable; retry shortly");
      const result: PublishResult = {
        transactionId: pending.transactionId,
        topicId: found.topicId,
        sequenceNumber: found.sequenceNumber,
        consensusTimestamp: ok.consensus_timestamp,
      };
      store.update((s) => {
        s.publishes[storeKey] = result;
        delete s.pendingPublishes[storeKey];
      });
      return result;
    }
    if (seen.length > 0 || past) return null;
    throw new OpError(503, "publish_pending", "an earlier publish with this idempotencyKey has no known outcome yet; retry shortly");
  }

  async function publish(input: PublishInput): Promise<PublishResult> {
    const keys = networkOf(input.network);
    const network = keys.network;
    if (input.topic !== "report" && input.topic !== "ledger") {
      throw new OpError(400, "unknown_topic", 'topic must be "report" or "ledger"');
    }
    const topicId = input.topic === "report" ? keys.reportTopicId : keys.ledgerTopicId;
    if (typeof input.message !== "string") throw new OpError(400, "bad_message", "message must be a string");
    const message = input.message;
    if (Buffer.byteLength(message, "utf8") > MAX_MESSAGE_BYTES) {
      throw new OpError(413, "message_too_large", `message is larger than ${MAX_MESSAGE_BYTES} bytes`);
    }
    try {
      JSON.parse(message);
    } catch {
      throw new OpError(400, "message_not_json", "message must be JSON");
    }
    const key = idempotencyKeyOf(input.idempotencyKey, false);
    if (!topicId || !keys.submitKey) {
      throw new OpError(503, "topic_not_configured", `the ${input.topic} topic or the submit key is not configured for ${network}`);
    }

    const send = async (): Promise<PublishResult> => {
      const storeKey = key === null ? null : `${network}:${key}`;
      let reuseSlot: string | null = null;
      if (storeKey) {
        const state = store.read();
        const done = state.publishes[storeKey];
        if (done) return done;
        const pending = state.pendingPublishes[storeKey];
        if (pending) {
          // An earlier attempt stored this id and we never learned how it ended. Ask the
          // mirror node; do not send again while the answer is open.
          const settled = await settlePending(network, storeKey, pending);
          if (settled) return settled;
          reuseSlot = pending.day; // that attempt provably never happened; its cap slot carries over
        }
      }

      const day = reuseSlot ?? utcDay(now());
      // Count the message and store its transaction id before sending. After a crash the
      // id tells us whether the message went out.
      const minted = store.update((s) => {
        if (!reuseSlot) {
          const usage = dayUsage(s, day, network);
          if (usage.messages >= config.dailyMessageCap) {
            throw new OpError(429, "daily_message_cap", `daily message cap of ${config.dailyMessageCap} reached for ${network}`);
          }
          usage.messages += 1;
        }
        const id = ledger.newTransactionId(network);
        if (storeKey) s.pendingPublishes[storeKey] = { ...id, topicId, day };
        return id;
      });

      let result: PublishResult;
      try {
        result = await ledger.submitMessage(network, topicId, message, minted.transactionId);
      } catch (err) {
        // The slot comes back only when the network clearly refused the transaction before
        // taking it. Anything less certain keeps the slot and the pending id.
        if (err instanceof LedgerError && err.rejectedBeforeSubmission) {
          store.update((s) => {
            const usage = dayUsage(s, day, network);
            usage.messages = Math.max(0, usage.messages - 1);
            if (storeKey) delete s.pendingPublishes[storeKey];
          });
        }
        throw new OpError(502, "ledger_error", err instanceof LedgerError ? err.message : "topic message failed");
      }
      if (storeKey) {
        store.update((s) => {
          s.publishes[storeKey] = result;
          delete s.pendingPublishes[storeKey];
        });
      }
      return result;
    };
    return key === null ? send() : withLock(`publish:${network}:${key}`, send);
  }

  // --- transfers under a stored id ---------------------------------------------------

  /**
   * Bring one stored transfer as far forward as it can safely go and return its state.
   *
   * - On the mirror node as SUCCESS (under its current id or a retired one): confirmed,
   *   nothing is sent.
   * - Not there and the id is still valid: send under the same id. The network rejects a
   *   second use of an id, so a repeat cannot pay twice.
   * - Sent and acknowledged by the network, but not on the mirror node yet: wait. Never
   *   a new id.
   * - There with a failure result, or never acknowledged and the mirror node has itself
   *   moved past the id's validity window without it: that id can never move money.
   *   Store a new id first, then send under it.
   */
  async function drive<R extends PendingTransfer>(
    network: Network,
    record: R,
    transfer: { to: string; asset: string; amountRaw: string; memo: string },
    save: (change: (r: PendingTransfer) => void) => R,
  ): Promise<R> {
    if (record.state === "confirmed") return record;

    for (const retired of record.retiredIds) {
      const seen = await fromMirror(() => mirror.getByTransactionId(network, retired));
      if (seen.some((r) => r.result === "SUCCESS")) {
        return save((r) => {
          r.retiredIds = r.retiredIds.filter((id) => id !== retired).concat(r.transactionId);
          r.transactionId = retired;
          r.state = "confirmed";
        });
      }
    }

    // Read the mirror node's high-water mark before looking the id up (see mirrorIsPast).
    // Only a transfer the network never acknowledged can be declared expired this way.
    const expired = now() > record.validUntilMs;
    const provablyExpired =
      record.state === "prepared" && expired && (await mirrorIsPast(network, record.validUntilMs));

    const seen = await fromMirror(() => mirror.getByTransactionId(network, record.transactionId));
    if (seen.some((r) => r.result === "SUCCESS")) return save((r) => void (r.state = "confirmed"));

    let current = record;
    const failedOnLedger = seen.length > 0; // the mirror node shows the id with a failure result
    if (failedOnLedger || provablyExpired) {
      const minted = ledger.newTransactionId(network);
      current = save((r) => {
        r.retiredIds.push(r.transactionId);
        r.transactionId = minted.transactionId;
        r.validUntilMs = minted.validUntilMs;
        r.state = "prepared";
      });
    } else if (record.state === "submitted") {
      // The network took this transfer. Absence from the mirror node is not evidence of
      // failure, so wait for it to appear, however long that takes. Never a new id.
      return record;
    } else if (expired) {
      throw new OpError(503, "awaiting_expiry", "the stored transaction id expired; waiting for the mirror node to pass its validity window before replacing it");
    }

    try {
      await ledger.transfer(network, { transactionId: current.transactionId, ...transfer });
    } catch (err) {
      throw new OpError(502, "ledger_error", err instanceof LedgerError ? err.message : "transfer failed");
    }
    return save((r) => void (r.state = "submitted"));
  }

  // --- refund ----------------------------------------------------------------------

  function refundView(r: RefundRecord): RefundView {
    return { refundTransactionId: r.transactionId, to: r.to, asset: r.asset, amountRaw: r.amountRaw, state: r.state };
  }

  function refundKeyOf(input: RefundInput): { keys: NetworkKeys; ts: string; storeKey: string } {
    const keys = networkOf(input.network);
    const ts = input.paymentConsensusTs;
    // Exactly nine nano digits, as the mirror node prints it: one spelling per payment,
    // so the same payment cannot be refunded under two keys.
    if (typeof ts !== "string" || !CONSENSUS_TS.test(ts)) {
      throw new OpError(400, "bad_consensus_ts", 'paymentConsensusTs must look like "1764892800.123456789"');
    }
    return { keys, ts, storeKey: `${keys.network}:${ts}` };
  }

  async function prepareRefund(input: RefundInput): Promise<RefundView> {
    const { keys, ts, storeKey } = refundKeyOf(input);
    const network = keys.network;
    const us = keys.accountId.toString();

    return withLock(`refund:${storeKey}`, async () => {
      const existing = store.read().refunds[storeKey];
      if (existing) return refundView(existing);

      // The signer reads the payment itself. Nothing the agent says about payer or amount is used.
      const records = (await fromMirror(() => mirror.getByTimestamp(network, ts))).filter(
        (r) => r.consensus_timestamp === ts,
      );
      const record = records[0];
      if (!record) throw new OpError(422, "payment_not_found", "the mirror node has no transaction at that timestamp");
      if (records.length > 1) throw new OpError(422, "payment_ambiguous", "more than one record at that timestamp");

      // Only a payment settled by a known x402 facilitator is refundable. Anyone can send
      // us money in a transaction of their own making; that is not an order payment.
      const feePayer = txIdAccount(record.transaction_id);
      if (!keys.facilitators.includes(feePayer)) {
        throw new OpError(422, "payment_not_from_facilitator", "that transaction was not paid for by a configured facilitator");
      }
      const match = matchSettlement(record, feePayer, network);
      if (!match.ok) {
        if (match.reason === "not_success") throw new OpError(422, "payment_not_success", `payment ${match.detail}`);
        throw new OpError(422, "payment_ambiguous", `payment is not one clean debit and credit: ${match.detail}`);
      }
      const payment = match.payment;
      if (payment.payee !== us) throw new OpError(422, "payment_not_to_us", `that payment did not credit ${us}`);
      if (payment.payer === us || !ENTITY_ID.test(payment.payer)) {
        throw new OpError(422, "payment_ambiguous", "the paying account could not be determined");
      }

      // HBAR and the network's USDC only. An arbitrary token could carry custom fees that
      // make a refund cost more than its face amount.
      if (!keys.refundableAssets.includes(payment.asset)) {
        throw new OpError(422, "asset_not_refundable", `asset ${payment.asset} is not on the refundable list for ${network}`);
      }

      const amount = BigInt(payment.amountRaw);
      const isHbar = payment.asset === HBAR;
      const maxEach = isHbar ? keys.limits.maxRefundTinybar : keys.limits.maxRefundTokenRaw;
      const maxDaily = isHbar ? keys.limits.dailyRefundTinybar : keys.limits.dailyRefundTokenRaw;
      if (amount > maxEach) {
        throw new OpError(422, "over_refund_cap", `payment of ${amount} is above the per-refund cap of ${maxEach} for ${payment.asset}`);
      }

      const created = store.update((s) => {
        const usage = dayUsage(s, utcDay(now()), network);
        const used = BigInt(usage.refundRaw[payment.asset] ?? "0");
        if (used + amount > maxDaily) {
          throw new OpError(429, "daily_refund_cap", `daily refund cap of ${maxDaily} reached for ${payment.asset} on ${network}`);
        }
        usage.refundRaw[payment.asset] = (used + amount).toString();
        const minted = ledger.newTransactionId(network);
        const rec: RefundRecord = {
          network,
          paymentConsensusTs: ts,
          paymentTransactionId: payment.txId,
          to: payment.payer,
          asset: payment.asset,
          amountRaw: payment.amountRaw,
          transactionId: minted.transactionId,
          validUntilMs: minted.validUntilMs,
          state: "prepared",
          retiredIds: [],
          createdAt: new Date(now()).toISOString(),
        };
        s.refunds[storeKey] = rec;
        return rec;
      });
      return refundView(created);
    });
  }

  async function submitRefund(input: RefundInput): Promise<{ refundTransactionId: string; state: TransferState }> {
    const { keys, ts, storeKey } = refundKeyOf(input);
    return withLock(`refund:${storeKey}`, async () => {
      const record = store.read().refunds[storeKey];
      if (!record) throw new OpError(404, "refund_not_prepared", "call /ops/refund for this payment first");
      const after = await drive(
        keys.network,
        record,
        { to: record.to, asset: record.asset, amountRaw: record.amountRaw, memo: `f402 refund ${ts}` },
        (change) =>
          store.update((s) => {
            const r = s.refunds[storeKey]!;
            change(r);
            return r;
          }),
      );
      return { refundTransactionId: after.transactionId, state: after.state };
    });
  }

  // --- pay-input -------------------------------------------------------------------

  async function payInput(input: PayInputInput): Promise<{ transactionId: string; state: TransferState }> {
    const keys = networkOf(input.network);
    const network = keys.network;
    const key = idempotencyKeyOf(input.idempotencyKey, true)!;
    if (typeof input.providerId !== "string") throw new OpError(400, "bad_provider", "providerId must be a string");
    const provider: Provider | undefined = config.providers.find(
      (p) => p.network === network && p.id === input.providerId,
    );
    if (!provider) throw new OpError(422, "provider_not_allowed", "providerId is not on the allowlist for this network");
    if (input.asset !== provider.asset) {
      throw new OpError(422, "asset_not_allowed", `this provider is paid in ${provider.asset}`);
    }
    if (typeof input.amountRaw !== "string" || !AMOUNT.test(input.amountRaw)) {
      throw new OpError(400, "bad_amount", "amountRaw must be a positive integer string of at most 15 digits");
    }
    const amountRaw = input.amountRaw;
    const amount = BigInt(amountRaw);
    if (amount > provider.maxPerPaymentRaw) {
      throw new OpError(422, "over_payment_cap", `amount is above this provider's cap of ${provider.maxPerPaymentRaw} per payment`);
    }
    if (input.memo !== undefined && typeof input.memo !== "string") throw new OpError(400, "bad_memo", "memo must be a string");
    const memo = input.memo ?? `f402 input ${provider.id}`;
    if (Buffer.byteLength(memo, "utf8") > MAX_MEMO_BYTES) {
      throw new OpError(400, "bad_memo", `memo is larger than ${MAX_MEMO_BYTES} bytes`);
    }
    const storeKey = `${network}:${key}`;

    return withLock(`input:${storeKey}`, async () => {
      const record = store.update((s) => {
        const existing = s.inputs[storeKey];
        if (existing) {
          if (existing.providerId !== provider.id || existing.amountRaw !== amountRaw || existing.asset !== provider.asset || existing.memo !== memo) {
            throw new OpError(409, "idempotency_key_reused", "idempotencyKey was already used for a different payment");
          }
          return existing;
        }
        const usage = dayUsage(s, utcDay(now()), network);
        if (usage.inputCount >= config.dailyInputPaymentCap) {
          throw new OpError(429, "daily_input_cap", `daily cap of ${config.dailyInputPaymentCap} input payments reached for ${network}`);
        }
        const used = BigInt(usage.inputRaw[provider.id] ?? "0");
        if (used + amount > provider.maxDailyRaw) {
          throw new OpError(429, "daily_input_cap", `daily cap of ${provider.maxDailyRaw} reached for this provider`);
        }
        usage.inputCount += 1;
        usage.inputRaw[provider.id] = (used + amount).toString();
        const minted = ledger.newTransactionId(network);
        const rec: InputRecord = {
          network,
          idempotencyKey: key,
          providerId: provider.id,
          // The destination is fixed when the payment is first recorded.
          to: provider.accountId,
          asset: provider.asset,
          amountRaw,
          memo,
          transactionId: minted.transactionId,
          validUntilMs: minted.validUntilMs,
          state: "prepared",
          retiredIds: [],
          createdAt: new Date(now()).toISOString(),
        };
        s.inputs[storeKey] = rec;
        return rec;
      });
      const after = await drive(
        network,
        record,
        { to: record.to, asset: record.asset, amountRaw: record.amountRaw, memo: record.memo },
        (change) =>
          store.update((s) => {
            const r = s.inputs[storeKey]!;
            change(r);
            return r;
          }),
      );
      return { transactionId: after.transactionId, state: after.state };
    });
  }

  return { publish, prepareRefund, submitRefund, payInput };
}
