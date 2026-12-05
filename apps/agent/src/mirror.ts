import type { MirrorTransaction } from "@fortune402/books";
import { MirrorClient } from "@fortune402/indexer";
import type { AccountId, ConsensusTs, Network } from "@fortune402/shared";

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
}

/** Pages to read at most for one report: empty pages with a `next` link are common. */
const MAX_PAGES = 80;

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
}
