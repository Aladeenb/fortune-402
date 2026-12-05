import { HBAR } from "@fortune402/shared";
import { nanosToTs, tsToNanos } from "@fortune402/books";
import type { MirrorTransaction } from "@fortune402/books";
import { MirrorClient, MirrorHttpError } from "@fortune402/indexer";
import type { AccountId, AssetId, ConsensusTs, Network } from "@fortune402/shared";

/** An account's balance as the mirror node holds it at `ts`. */
export interface BalanceAt {
  /**
   * The consensus time the balance is exact at. The mirror node answers a balance query
   * from balance snapshots it takes about every fifteen minutes, so this is the time of
   * the latest snapshot at or before the time asked for, not the time asked for.
   */
  ts: ConsensusTs;
  /** Per asset, integer strings. HBAR is "0.0.0". */
  balances: Record<AssetId, string>;
}

/** What the agent reads from a mirror node. Tests pass a fake. */
export interface MirrorReader {
  /** Every record under a mirror-form transaction id; empty when there is none (yet). */
  getTransactionsById(mirrorTxId: string): Promise<MirrorTransaction[]>;
  /** The account's own records in (start, end], oldest first, at most `cap`. */
  accountRecords(
    account: AccountId,
    start: ConsensusTs,
    end: ConsensusTs,
    cap: number,
  ): Promise<{ records: MirrorTransaction[]; partial: boolean }>;
  /** When the account was created; null when the mirror node does not know the account. */
  getAccount(account: AccountId): Promise<{ createdTs: ConsensusTs | null } | null>;
  /** Consensus timestamp of the newest transaction the mirror node has ingested, or null when it cannot say. */
  latestConsensusTs(): Promise<ConsensusTs | null>;
  /**
   * The account's own records in (after, through], oldest first, reading at most
   * `maxPages` pages. The answer's `through` says how far the reading got: every record of
   * the account at or before it is in `records`.
   */
  accountTransactions(
    account: AccountId,
    after: ConsensusTs,
    through: ConsensusTs,
    maxPages: number,
  ): Promise<{ records: MirrorTransaction[]; through: ConsensusTs }>;
  /** The balance at the latest snapshot at or before `ts`; null when no snapshot holds the account yet. */
  balanceAt(account: AccountId, ts: ConsensusTs): Promise<BalanceAt | null>;
}

/** Pages to read at most for one report: empty pages with a `next` link are common. */
const MAX_PAGES = 80;

function rawBalance(value: unknown, what: string): string {
  // A JSON number above 2^53 has already lost precision; refuse rather than round.
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`mirror node sent a ${what} balance that is not a safe integer`);
  }
  return String(value);
}

export class HttpMirrorReader implements MirrorReader {
  private readonly client: MirrorClient;

  constructor(network: Network, client?: MirrorClient) {
    // Few attempts: a slow mirror node should leave work for the next tick, not block one.
    this.client = client ?? new MirrorClient(network, { maxAttempts: 3, timeoutMs: 10_000 });
  }

  getTransactionsById(mirrorTxId: string): Promise<MirrorTransaction[]> {
    return this.client.getTransactionsById(mirrorTxId);
  }

  async accountRecords(account: AccountId, start: ConsensusTs, end: ConsensusTs, cap: number) {
    const records: MirrorTransaction[] = [];
    let pages = 0;
    const path =
      `/api/v1/transactions?account.id=${account}&order=asc&limit=100` +
      `&timestamp=gt:${start}&timestamp=lte:${end}`;
    for await (const page of this.client.transactionPages(path)) {
      pages += 1;
      for (const r of page.transactions) {
        if (records.length >= cap) return { records, partial: true };
        records.push(r);
      }
      if (pages >= MAX_PAGES && page.links.next) return { records, partial: true };
    }
    return { records, partial: false };
  }

  async getAccount(account: AccountId): Promise<{ createdTs: ConsensusTs | null } | null> {
    const found = await this.client.getAccount(account);
    return found ? { createdTs: found.created_timestamp ?? null } : null;
  }

  async latestConsensusTs(): Promise<ConsensusTs | null> {
    const page = await this.client.get<{ transactions?: MirrorTransaction[] }>("/api/v1/transactions?order=desc&limit=1");
    const ts = page.transactions?.[0]?.consensus_timestamp;
    return typeof ts === "string" && /^\d+\.\d{9}$/.test(ts) ? ts : null;
  }

  async accountTransactions(account: AccountId, after: ConsensusTs, through: ConsensusTs, maxPages: number) {
    const records: MirrorTransaction[] = [];
    let reached = after;
    let pages = 0;
    const path =
      `/api/v1/transactions?account.id=${account}&order=asc&limit=100` +
      `&timestamp=gt:${after}&timestamp=lte:${through}`;
    for await (const page of this.client.transactionPages(path)) {
      pages += 1;
      records.push(...page.transactions);
      if (!page.links.next) return { records, through };
      const last = page.transactions.at(-1);
      if (last) reached = last.consensus_timestamp;
      else {
        // An empty page still moves forward: its `next` link says where the reading continues.
        const m = /[?&]timestamp=(gte?):(\d+\.\d+)/.exec(decodeURIComponent(page.links.next));
        if (m) {
          const bound = tsToNanos(m[2]!) - (m[1] === "gte" ? 1n : 0n);
          if (bound > tsToNanos(reached)) reached = nanosToTs(bound);
        }
      }
      if (pages >= maxPages) return { records, through: reached };
    }
    return { records, through };
  }

  async balanceAt(account: AccountId, ts: ConsensusTs): Promise<BalanceAt | null> {
    let body: { timestamp?: string | null; balances?: { account?: string; balance?: unknown; tokens?: { token_id?: string; balance?: unknown }[] }[] };
    try {
      body = await this.client.get(`/api/v1/balances?account.id=${account}&timestamp=lte:${ts}&limit=1`);
    } catch (err) {
      if (err instanceof MirrorHttpError && err.status === 404) return null;
      throw err;
    }
    const row = body.balances?.find((b) => b.account === account);
    if (!row || typeof body.timestamp !== "string" || !/^\d+\.\d{9}$/.test(body.timestamp)) return null;
    const balances: Record<AssetId, string> = { [HBAR]: rawBalance(row.balance, "HBAR") };
    for (const t of row.tokens ?? []) {
      if (typeof t.token_id === "string") balances[t.token_id] = rawBalance(t.balance, t.token_id);
    }
    return { ts: body.timestamp, balances };
  }
}
