import type { Network } from "@fortune402/shared";
import type { MirrorTransaction } from "@fortune402/books";

export const MIRROR_BASE: Record<Network, string> = {
  testnet: "https://testnet.mirrornode.hedera.com",
  mainnet: "https://mainnet.mirrornode.hedera.com",
};

export interface TransactionsPage {
  transactions: MirrorTransaction[];
  links: { next: string | null };
}

export interface MirrorAccount {
  account: string;
  created_timestamp: string | null;
  [key: string]: unknown;
}

export class MirrorHttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`mirror node answered ${status} for ${url}`);
    this.name = "MirrorHttpError";
  }
}

export interface MirrorClientOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Attempts per request, including the first. */
  maxAttempts?: number;
  /** First backoff; doubles on every retry, capped at `maxDelayMs`. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Read-only mirror-node client. Retries 429, 5xx and network errors with backoff. */
export class MirrorClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Requests sent, including retries. */
  requests = 0;

  constructor(
    readonly network: Network,
    options: MirrorClientOptions = {},
  ) {
    this.baseUrl = options.baseUrl ?? MIRROR_BASE[network];
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.maxAttempts = options.maxAttempts ?? 7;
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 15_000;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.sleep = options.sleep ?? defaultSleep;
  }

  /** GET a path such as "/api/v1/transactions?..." and parse the JSON body. */
  async get<T>(path: string): Promise<T> {
    const url = path.startsWith("http") ? path : this.baseUrl + path;
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      let retryAfterMs: number | null = null;
      try {
        this.requests += 1;
        const res = await this.fetchImpl(url, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.ok) return (await res.json()) as T;
        lastError = new MirrorHttpError(res.status, url);
        if (res.status !== 429 && res.status < 500) throw lastError;
        const header = Number(res.headers.get("retry-after"));
        if (Number.isFinite(header) && header > 0) retryAfterMs = header * 1000;
      } catch (err) {
        if (err instanceof MirrorHttpError && err.status !== 429 && err.status < 500) throw err;
        lastError = err;
      }
      if (attempt < this.maxAttempts) {
        const backoff = Math.min(this.baseDelayMs * 2 ** (attempt - 1), this.maxDelayMs);
        await this.sleep(Math.min(retryAfterMs ?? backoff, 60_000));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /**
   * Follow `links.next` until it is null. An empty page that still has a `next` link is
   * NOT the end: the mirror node pages by time range and many ranges are empty.
   */
  async *transactionPages(path: string): AsyncGenerator<TransactionsPage> {
    let next: string | null = path;
    while (next) {
      const page: TransactionsPage = await this.get<TransactionsPage>(next);
      yield { transactions: page.transactions ?? [], links: { next: page.links?.next ?? null } };
      next = page.links?.next ?? null;
    }
  }

  async getAccount(accountId: string): Promise<MirrorAccount | null> {
    try {
      return await this.get<MirrorAccount>(`/api/v1/accounts/${accountId}?transactions=false`);
    } catch (err) {
      if (err instanceof MirrorHttpError && err.status === 404) return null;
      throw err;
    }
  }

  /** Every record at exactly this consensus timestamp. */
  async getTransactionsAt(consensusTs: string): Promise<MirrorTransaction[]> {
    const page = await this.get<TransactionsPage>(`/api/v1/transactions?timestamp=${consensusTs}`);
    return page.transactions ?? [];
  }

  /** Every record that shares this transaction id (parent and child records). */
  async getTransactionsById(transactionId: string): Promise<MirrorTransaction[]> {
    try {
      const page = await this.get<TransactionsPage>(`/api/v1/transactions/${transactionId}`);
      return page.transactions ?? [];
    } catch (err) {
      if (err instanceof MirrorHttpError && err.status === 404) return [];
      throw err;
    }
  }
}
