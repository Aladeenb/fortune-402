import { PrivateKey } from "@hiero-ledger/sdk";
import { describe as group, expect, it } from "vitest";
import { createApp } from "../src/app";
import { ConfigError, describe, loadConfig } from "../src/config";
import { MemoryStore } from "../src/store";
import { Clock, FakeLedger, FakeMirror } from "./helpers";

const fakes = () => ({ store: new MemoryStore(), ledger: new FakeLedger(new Clock()), mirror: new FakeMirror() });

// Keys generated per test run, never written anywhere.
const ecdsa = () => PrivateKey.generateECDSA();
const token = "t".repeat(32);

function env(extra: Record<string, string> = {}) {
  return { SIGNER_TOKEN: token, ...extra };
}

group("loadConfig", () => {
  it("success_starts_with_no_networks", () => {
    const config = loadConfig(env());
    expect(config.networks).toEqual({});
    expect(config.host).toBe("127.0.0.1");
    expect(config.disabled).toBe(false);
  });

  it("success_reads_raw_hex_and_der_keys", () => {
    const account = ecdsa();
    const submit = PrivateKey.generateED25519();
    const config = loadConfig(
      env({
        SIGNER_TESTNET_ACCOUNT_ID: "0.0.1234",
        SIGNER_TESTNET_PRIVATE_KEY: `0x${account.toStringRaw()}`,
        SIGNER_TESTNET_SUBMIT_KEY: submit.toStringDer(),
      }),
    );
    expect(config.networks.testnet?.accountId.toString()).toBe("0.0.1234");
    expect(config.networks.testnet?.accountKey.publicKey.equals(account.publicKey)).toBe(true);
    expect(config.networks.testnet?.submitKey?.publicKey.equals(submit.publicKey)).toBe(true);
  });

  it("fail_without_token", () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it("fail_on_account_without_key", () => {
    expect(() => loadConfig(env({ SIGNER_TESTNET_ACCOUNT_ID: "0.0.1234" }))).toThrow(/must be set together/);
  });

  it("fail_on_ed25519_account_key", () => {
    const key = PrivateKey.generateED25519().toStringDer();
    expect(() =>
      loadConfig(env({ SIGNER_TESTNET_ACCOUNT_ID: "0.0.1", SIGNER_TESTNET_PRIVATE_KEY: key })),
    ).toThrow(/must be an ECDSA key/);
  });

  it("fail_on_submit_key_equal_to_account_key", () => {
    const key = ecdsa().toStringRaw();
    expect(() =>
      loadConfig(
        env({ SIGNER_TESTNET_ACCOUNT_ID: "0.0.1", SIGNER_TESTNET_PRIVATE_KEY: key, SIGNER_TESTNET_SUBMIT_KEY: key }),
      ),
    ).toThrow(/different key/);
  });

  it("fail_on_same_key_for_both_networks", () => {
    const key = ecdsa().toStringRaw();
    expect(() =>
      loadConfig(
        env({
          SIGNER_TESTNET_ACCOUNT_ID: "0.0.1",
          SIGNER_TESTNET_PRIVATE_KEY: key,
          SIGNER_MAINNET_ACCOUNT_ID: "0.0.2",
          SIGNER_MAINNET_PRIVATE_KEY: key,
        }),
      ),
    ).toThrow(/different account keys/);
  });

  it("fail_message_never_contains_the_key", () => {
    const bad = "ab".repeat(20); // hex, wrong length for any key
    try {
      loadConfig(env({ SIGNER_TESTNET_ACCOUNT_ID: "0.0.1", SIGNER_TESTNET_PRIVATE_KEY: bad }));
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).not.toContain(bad);
    }
  });
});

group("signer http", () => {
  const key = ecdsa();
  const config = loadConfig(
    env({ SIGNER_TESTNET_ACCOUNT_ID: "0.0.1234", SIGNER_TESTNET_PRIVATE_KEY: key.toStringRaw() }),
  );

  it("success_health_shows_public_keys_only", async () => {
    const res = await createApp(config, fakes()).request("/health");
    const body = JSON.stringify(await res.json());
    expect(res.status).toBe(200);
    expect(body).toContain(key.publicKey.toStringDer());
    expect(body).not.toContain(key.toStringRaw());
    expect(body).toEqual(JSON.stringify({ ok: true, ...describe(config) }));
  });

  it("fail_ops_without_token", async () => {
    const res = await createApp(config, fakes()).request("/ops/publish", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("fail_ops_when_disabled", async () => {
    const res = await createApp({ ...config, disabled: true }, fakes()).request("/ops/publish", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(503);
  });
});
