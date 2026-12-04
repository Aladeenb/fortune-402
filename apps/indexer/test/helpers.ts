import type { MirrorTransaction } from "@fortune402/books";
import { MirrorClient } from "../src/mirror-client";

export const FEE_PAYER = "0.0.7162784";
export const PAYER = "0.0.11339178";
export const PAYEE = "0.0.11334686";

/** A facilitator-paid HBAR settlement at the given second. */
export function settlement(second: number, over: Partial<MirrorTransaction> = {}): MirrorTransaction {
  return {
    consensus_timestamp: `${second}.000000001`,
    transaction_id: `${FEE_PAYER}-${second - 8}-000000001`,
    name: "CRYPTOTRANSFER",
    result: "SUCCESS",
    nonce: 0,
    parent_consensus_timestamp: null,
    entity_id: null,
    charged_tx_fee: 383141,
    transfers: [
      { account: "0.0.802", amount: 383141, is_approval: false },
      { account: FEE_PAYER, amount: -383141, is_approval: false },
      { account: PAYEE, amount: 100000, is_approval: false },
      { account: PAYER, amount: -100000, is_approval: false },
    ],
    token_transfers: [],
    nft_transfers: [],
    ...over,
  };
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/**
 * A fetch that answers from a function of the requested path (without the host).
 * Records every path it was asked for.
 */
export function fakeMirror(handler: (path: string, call: number) => FakeResponse | undefined) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname + url.search;
    calls.push(path);
    const res = handler(path, calls.length) ?? { status: 404, body: { _status: { messages: [{ message: "Not found" }] } } };
    return new Response(JSON.stringify(res.body ?? {}), {
      status: res.status ?? 200,
      headers: { "content-type": "application/json", ...res.headers },
    });
  }) as typeof fetch;
  const sleeps: number[] = [];
  const client = new MirrorClient("testnet", {
    fetch: fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, calls, sleeps };
}

/** Serve a fixed list of pages in order, linking each to the next with a `next` link. */
export function pagedMirror(pages: MirrorTransaction[][]) {
  return fakeMirror((path) => {
    const m = /[?&]page=(\d+)/.exec(path);
    const i = m ? Number(m[1]) : 0;
    const next = i + 1 < pages.length ? `/api/v1/transactions?page=${i + 1}` : null;
    return { body: { transactions: pages[i] ?? [], links: { next } } };
  });
}
