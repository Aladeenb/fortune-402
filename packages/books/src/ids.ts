import type { AccountId, ConsensusTs } from "@fortune402/shared";

/** Entity number of "shard.realm.num". Returns NaN when the id is malformed. */
export function entityNum(id: AccountId): number {
  const m = /^\d+\.\d+\.(\d+)$/.exec(id);
  return m ? Number(m[1]) : Number.NaN;
}

/** Fee, node, staking and treasury accounts all sit below 1000. */
export function isNetworkAccount(id: AccountId): boolean {
  const n = entityNum(id);
  return Number.isNaN(n) || n < 1000;
}

/** The paying account in a transaction id such as "0.0.7162784-1796317376-527191045". */
export function txIdAccount(txId: string): AccountId {
  const i = txId.indexOf("-");
  return i === -1 ? txId : txId.slice(0, i);
}

/** "seconds.nanos" as integer nanoseconds. A bare "seconds" is accepted. */
export function tsToNanos(ts: ConsensusTs): bigint {
  const m = /^(\d+)(?:\.(\d{1,9}))?$/.exec(ts);
  if (!m) throw new Error(`bad consensus timestamp: ${ts}`);
  return BigInt(m[1]!) * 1_000_000_000n + BigInt((m[2] ?? "").padEnd(9, "0"));
}

export function nanosToTs(nanos: bigint): ConsensusTs {
  const s = nanos / 1_000_000_000n;
  const n = nanos % 1_000_000_000n;
  return `${s}.${n.toString().padStart(9, "0")}`;
}

export function compareTs(a: ConsensusTs, b: ConsensusTs): number {
  const x = tsToNanos(a);
  const y = tsToNanos(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
