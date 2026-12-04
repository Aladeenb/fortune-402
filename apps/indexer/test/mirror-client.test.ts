import { describe, expect, it } from "vitest";
import { MirrorHttpError } from "../src/mirror-client";
import { fakeMirror, pagedMirror, settlement } from "./helpers";

describe("MirrorClient", () => {
  it("keeps going through forty empty pages that carry a next link, then returns the data", async () => {
    const pages = [...Array.from({ length: 40 }, () => []), [settlement(1796320000), settlement(1796320001)]];
    const { client, calls } = pagedMirror(pages);
    const seen = [];
    for await (const page of client.transactionPages("/api/v1/transactions?account.id=0.0.1")) seen.push(page);
    expect(seen).toHaveLength(41);
    expect(seen.flatMap((p) => p.transactions)).toHaveLength(2);
    expect(calls).toHaveLength(41);
    expect(seen.at(-1)!.links.next).toBeNull();
  });

  it("retries 429 and 5xx with growing waits, honouring Retry-After", async () => {
    const { client, calls, sleeps } = fakeMirror((_path, call) => {
      if (call === 1) return { status: 429, headers: { "retry-after": "2" } };
      if (call === 2) return { status: 503 };
      if (call === 3) return { status: 500 };
      return { body: { transactions: [], links: { next: null } } };
    });
    await expect(client.get("/api/v1/transactions")).resolves.toEqual({ transactions: [], links: { next: null } });
    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([2000, 1000, 2000]);
  });

  it("gives up after the configured attempts and throws the last error", async () => {
    const { client, calls } = fakeMirror(() => ({ status: 503 }));
    await expect(client.get("/api/v1/transactions")).rejects.toBeInstanceOf(MirrorHttpError);
    expect(calls).toHaveLength(7);
  });

  it("does not retry a 400 or a 404", async () => {
    const { client, calls } = fakeMirror(() => ({ status: 400 }));
    await expect(client.get("/api/v1/transactions?bad")).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);
    const missing = fakeMirror(() => undefined);
    await expect(missing.client.getAccount("0.0.999999999")).resolves.toBeNull();
    expect(missing.calls).toHaveLength(1);
  });

  it("retries a network error", async () => {
    let n = 0;
    const { client } = fakeMirror(() => {
      n += 1;
      if (n === 1) throw new TypeError("fetch failed");
      return { body: { ok: true } };
    });
    await expect(client.get("/x")).resolves.toEqual({ ok: true });
  });
});
