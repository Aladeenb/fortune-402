import { describe, expect, it } from "vitest";
import { clientKey, createApp } from "../src/app";
import type { Cpa } from "../src/cpa";

// One caller must not be able to fill the global unpaid-order cap with quotes it never pays.
function appWith(limit: { max: number; windowMs: number; trustProxy: boolean; proxySecret?: string; now?: () => number }) {
  let created = 0;
  const cpa = {
    createOrder: async () => ({ status: 200, body: { order_id: `ord_${++created}` } }),
  } as unknown as Cpa;
  return { app: createApp(cpa, limit), created: () => created };
}

function order(app: ReturnType<typeof createApp>, forwardedFor?: string) {
  return app.request("/orders", {
    method: "POST",
    headers: { "content-type": "application/json", ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}) },
    body: "{}",
  });
}

describe("per-client quote limit", () => {
  it("refuses the quote after the limit and never reaches the order code", async () => {
    const { app, created } = appWith({ max: 2, windowMs: 60_000, trustProxy: true });
    expect((await order(app, "198.51.100.7")).status).toBe(200);
    expect((await order(app, "198.51.100.7")).status).toBe(200);
    const third = await order(app, "198.51.100.7");
    expect(third.status).toBe(429);
    expect((await third.json()).code).toBe("too_many_quotes");
    expect(created()).toBe(2);
  });

  it("counts each client on its own", async () => {
    const { app } = appWith({ max: 1, windowMs: 60_000, trustProxy: true });
    expect((await order(app, "198.51.100.7")).status).toBe(200);
    expect((await order(app, "198.51.100.8")).status).toBe(200);
  });

  it("uses the address our proxy appended, not one the caller typed", async () => {
    const { app } = appWith({ max: 1, windowMs: 60_000, trustProxy: true });
    expect((await order(app, "203.0.113.1, 198.51.100.7")).status).toBe(200);
    expect((await order(app, "203.0.113.2, 198.51.100.7")).status).toBe(429);
  });

  it("ignores the header when no proxy is trusted", async () => {
    const { app } = appWith({ max: 1, windowMs: 60_000, trustProxy: false });
    expect((await order(app, "198.51.100.7")).status).toBe(200);
    expect((await order(app, "198.51.100.8")).status).toBe(429);
  });

  it("frees the slot when the window has passed", async () => {
    let t = 1_000_000;
    const { app } = appWith({ max: 1, windowMs: 60_000, trustProxy: true, now: () => t });
    expect((await order(app, "198.51.100.7")).status).toBe(200);
    expect((await order(app, "198.51.100.7")).status).toBe(429);
    t += 60_001;
    expect((await order(app, "198.51.100.7")).status).toBe(200);
  });

  it("treats one IPv6 /64 as one caller", async () => {
    const { app } = appWith({ max: 1, windowMs: 60_000, trustProxy: true });
    expect((await order(app, "2001:db8:1:2::1")).status).toBe(200);
    expect((await order(app, "2001:db8:1:2:aaaa:bbbb:cccc:dddd")).status).toBe(429);
    expect((await order(app, "2001:db8:1:3::1")).status).toBe(200);
  });

  it("reads an IPv4-mapped address as IPv4", () => {
    expect(clientKey("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(clientKey("2001:0db8:0001:0002:0000:0000:0000:0001")).toBe(clientKey("2001:db8:1:2::1"));
  });

  it("believes the caller our website names only with the shared secret", async () => {
    const secret = "s".repeat(40);
    const { app } = appWith({ max: 1, windowMs: 60_000, trustProxy: true, proxySecret: secret });
    const via = (client: string, given: string) =>
      app.request("/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.9",
          "x-f402-client": client,
          "x-f402-proxy-secret": given,
        },
        body: "{}",
      });
    // With the secret, two callers behind the same proxy address are counted apart.
    expect((await via("198.51.100.7", secret)).status).toBe(200);
    expect((await via("198.51.100.8", secret)).status).toBe(200);
    expect((await via("198.51.100.7", secret)).status).toBe(429);
    // Without it the header is ignored and the proxy address is the caller.
    expect((await via("198.51.100.50", "wrong")).status).toBe(200);
    expect((await via("198.51.100.51", "wrong")).status).toBe(429);
  });
});
