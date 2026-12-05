import type { AccountId, AssetId, ConsensusTs, Network } from "@fortune402/shared";

// Client for apps/signer, the only process that holds keys. The agent can ask for four
// things and nothing else. Every call that could repeat after a crash carries an
// idempotency key, or is idempotent per payment on the signer's side.

export interface PublishRequest {
  network: Network;
  topic: "report" | "ledger";
  message: string;
  idempotencyKey?: string;
}
export interface PublishResult {
  transactionId: string;
  topicId: string;
  sequenceNumber: string;
  consensusTimestamp: ConsensusTs;
}

export interface RefundRequest {
  network: Network;
  paymentConsensusTs: ConsensusTs;
}
export interface RefundPrepared {
  refundTransactionId: string;
  to: AccountId;
  asset: AssetId;
  amountRaw: string;
  /** The refund record as it stands: a repeat call after a submit says so. */
  state: "prepared" | "submitted" | "confirmed";
}
export interface RefundSubmitted {
  refundTransactionId: string;
  state: "submitted" | "confirmed";
}

export interface PayInputRequest {
  network: Network;
  providerId: string;
  amountRaw: string;
  asset: AssetId;
  memo?: string;
  idempotencyKey: string;
}

export interface SignerClient {
  publish(req: PublishRequest): Promise<PublishResult>;
  /** Builds the refund with a fixed transaction id. Idempotent per payment. Sends nothing. */
  refundPrepare(req: RefundRequest): Promise<RefundPrepared>;
  /** Submits the prepared refund. */
  refundSubmit(req: RefundRequest): Promise<RefundSubmitted>;
  payInput(req: PayInputRequest): Promise<{ transactionId: string; state?: string }>;
  health(): Promise<boolean>;
}

/**
 * The signer answers errors as `{error, code}`. Codes the agent acts on:
 * `awaiting_expiry` (503: an earlier refund transaction may still land; ask again in a
 * minute), `refund_not_prepared` (404), `payment_ambiguous` (422: not a facilitator-paid
 * settlement, never refundable automatically), and 429 for a cap.
 */
export class SignerError extends Error {
  readonly code: string | null;
  constructor(
    readonly status: number,
    readonly path: string,
    readonly body: string,
  ) {
    super(`signer answered ${status} for ${path}: ${body.slice(0, 200)}`);
    this.name = "SignerError";
    let code: string | null = null;
    try {
      const parsed = JSON.parse(body) as { code?: unknown };
      if (typeof parsed.code === "string") code = parsed.code;
    } catch {
      // not JSON: no code
    }
    this.code = code;
  }
}

export interface HttpSignerOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class HttpSignerClient implements SignerClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpSignerOptions) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.options.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.options.token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new SignerError(res.status, path, text);
    return JSON.parse(text) as T;
  }

  publish(req: PublishRequest): Promise<PublishResult> {
    return this.post("/ops/publish", req);
  }

  refundPrepare(req: RefundRequest): Promise<RefundPrepared> {
    return this.post("/ops/refund", req);
  }

  refundSubmit(req: RefundRequest): Promise<RefundSubmitted> {
    return this.post("/ops/refund/submit", req);
  }

  payInput(req: PayInputRequest): Promise<{ transactionId: string; state?: string }> {
    return this.post("/ops/pay-input", req);
  }

  async health(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.options.url}/health`, { signal: AbortSignal.timeout(2000) });
      return res.ok;
    } catch {
      return false;
    }
  }
}
