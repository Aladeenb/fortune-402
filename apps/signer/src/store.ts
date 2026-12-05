// The signer's own durable record: caps used per UTC day, publish results by idempotency
// key, refunds and input payments. It does not rely on the agent's database for any of
// this (docs/ARCHITECTURE.md section 11). No key material is ever stored here.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Network } from "@fortune402/shared";

export interface PublishResult {
  transactionId: string;
  topicId: string;
  sequenceNumber: string;
  consensusTimestamp: string;
}

/** A publish whose transaction id was stored before sending and whose outcome is not yet known. */
export interface PendingPublish {
  transactionId: string;
  validUntilMs: number;
  topicId: string;
  /** UTC day whose message cap this publish counted against. */
  day: string;
}

export type TransferState ="prepared" | "submitted" | "confirmed";

/** A transfer we intend to make under one fixed transaction id. */
export interface PendingTransfer {
  /** SDK form, "0.0.X@seconds.nanos". Fixed before anything is sent. */
  transactionId: string;
  /** Milliseconds since the epoch after which the network no longer accepts this id. */
  validUntilMs: number;
  state: TransferState;
  /** Ids that expired or failed without moving money, oldest first. */
  retiredIds: string[];
}

export interface RefundRecord extends PendingTransfer {
  network: Network;
  paymentConsensusTs: string;
  paymentTransactionId: string;
  to: string;
  asset: string;
  amountRaw: string;
  createdAt: string;
}

export interface InputRecord extends PendingTransfer {
  network: Network;
  idempotencyKey: string;
  providerId: string;
  to: string;
  asset: string;
  amountRaw: string;
  memo: string;
  createdAt: string;
}

/** Totals for one network on one UTC day. Amounts are integer strings. */
export interface DayUsage {
  messages: number;
  /** Refunded (reserved at prepare time), per asset. */
  refundRaw: Record<string, string>;
  /** Paid to providers (reserved before sending), per provider id. */
  inputRaw: Record<string, string>;
  inputCount: number;
}

export interface SignerState {
  version: 1;
  /** Keyed by UTC day "YYYY-MM-DD", then network. */
  days: Record<string, Partial<Record<Network, DayUsage>>>;
  /** Keyed by `${network}:${idempotencyKey}`. */
  publishes: Record<string, PublishResult>;
  /** Same key. Written before the message is sent, removed once the outcome is known. */
  pendingPublishes: Record<string, PendingPublish>;
  /** Keyed by `${network}:${paymentConsensusTs}`. One record per payment, ever. */
  refunds: Record<string, RefundRecord>;
  /** Keyed by `${network}:${idempotencyKey}`. */
  inputs: Record<string, InputRecord>;
}

export interface StateStore {
  /** A snapshot. Changing it does not change the store. */
  read(): SignerState;
  /**
   * Change the state and persist it before returning. `fn` runs synchronously, so a
   * check and the write that depends on it cannot be interleaved with another request.
   * If `fn` throws, nothing is written.
   */
  update<T>(fn: (state: SignerState) => T): T;
}

export function emptyState(): SignerState {
  return { version: 1, days: {}, publishes: {}, pendingPublishes: {}, refunds: {}, inputs: {} };
}

export function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** The usage row for a network and day, created when missing. Call inside `update`. */
export function dayUsage(state: SignerState, day: string, network: Network): DayUsage {
  const byNetwork = (state.days[day] ??= {});
  return (byNetwork[network] ??= { messages: 0, refundRaw: {}, inputRaw: {}, inputCount: 0 });
}

/** Day rows older than this are dropped on write; the caps only ever look at today. */
const KEEP_DAYS = 14;

function pruneDays(state: SignerState): void {
  const days = Object.keys(state.days).sort();
  for (const day of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete state.days[day];
}

export class StateError extends Error {}

/** One JSON file, replaced atomically (write a temp file, then rename over the old one). */
export class JsonFileStore implements StateStore {
  private readonly file: string;
  private state: SignerState;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = join(dir, "state.json");
    this.state = this.load();
  }

  private load(): SignerState {
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
      throw new StateError(`cannot read ${this.file}`);
    }
    // A state file we cannot read must stop the signer: starting empty would forget
    // which payments were already refunded.
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new StateError(`${this.file} is not valid JSON; refusing to start with empty state`);
    }
    const s = parsed as Partial<SignerState> | null;
    if (!s || s.version !== 1 || !s.days || !s.publishes || !s.refunds || !s.inputs) {
      throw new StateError(`${this.file} is not a signer state file (version 1)`);
    }
    s.pendingPublishes ??= {};
    return s as SignerState;
  }

  read(): SignerState {
    return structuredClone(this.state);
  }

  update<T>(fn: (state: SignerState) => T): T {
    const next = structuredClone(this.state);
    const result = fn(next);
    pruneDays(next);
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 1), { mode: 0o600 });
    renameSync(tmp, this.file);
    this.state = next;
    return result;
  }
}

/** For tests and dry runs. */
export class MemoryStore implements StateStore {
  private state = emptyState();
  read(): SignerState {
    return structuredClone(this.state);
  }
  update<T>(fn: (state: SignerState) => T): T {
    const next = structuredClone(this.state);
    const result = fn(next);
    this.state = next;
    return result;
  }
}
