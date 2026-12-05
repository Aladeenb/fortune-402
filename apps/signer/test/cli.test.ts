import { PrivateKey } from "@hiero-ledger/sdk";
import type { PublicKey } from "@hiero-ledger/sdk";
import { describe, expect, it } from "vitest";
import { keygen, setup, UsageError } from "../src/cli";
import { ConfigError, parseProviders } from "../src/config";
import { HttpMirror, toMirrorTxId } from "../src/hedera";
import { harness, LEDGER_TOPIC, REPORT_TOPIC } from "./helpers";

function fakeCreator() {
  const created: { memo: string; submitKey: PublicKey }[] = [];
  return {
    created,
    make: () => ({
      async createTopic(_network: string, memo: string, submitKey: PublicKey) {
        created.push({ memo, submitKey });
        return `0.0.${9000 + created.length}`;
      },
    }),
  };
}

const baseEnv = () => ({
  SIGNER_TESTNET_ACCOUNT_ID: "0.0.1234",
  SIGNER_TESTNET_PRIVATE_KEY: PrivateKey.generateECDSA().toStringRaw(),
});

describe("setup cli", () => {
  it("success_keygen_prints_a_usable_ecdsa_key", () => {
    const lines: string[] = [];
    keygen((l) => lines.push(l));
    const raw = /PRIVATE_KEY=([0-9a-f]{64})/.exec(lines.join("\n"))?.[1];
    expect(raw).toBeDefined();
    const key = PrivateKey.fromStringECDSA(raw!);
    expect(lines.join("\n")).toContain(key.publicKey.toStringDer());
    expect(lines.join("\n")).toContain("secret store");
  });

  it("success_setup_generates_a_submit_key_and_creates_both_topics", async () => {
    const lines: string[] = [];
    const creator = fakeCreator();
    await setup(["--network", "testnet"], baseEnv(), (l) => lines.push(l), creator.make);
    const out = lines.join("\n");
    const raw = /SIGNER_TESTNET_SUBMIT_KEY=([0-9a-f]{64})/.exec(out)?.[1];
    expect(raw).toBeDefined();
    const submit = PrivateKey.fromStringECDSA(raw!);
    expect(creator.created.map((c) => c.memo)).toEqual([
      "fortune-402 report topic (testnet)",
      "fortune-402 ledger topic (testnet)",
    ]);
    for (const c of creator.created) expect(c.submitKey.equals(submit.publicKey)).toBe(true);
    expect(out).toContain("SIGNER_TESTNET_REPORT_TOPIC_ID=0.0.9001");
    expect(out).toContain("SIGNER_TESTNET_LEDGER_TOPIC_ID=0.0.9002");
    expect(out).toContain("https://hashscan.io/testnet/topic/0.0.9001");
    expect(out).toContain("secret store");
  });

  it("success_setup_uses_the_existing_submit_key_and_never_prints_a_key", async () => {
    const submit = PrivateKey.generateECDSA();
    const env = { ...baseEnv(), SIGNER_TESTNET_SUBMIT_KEY: submit.toStringRaw(), SIGNER_TESTNET_REPORT_TOPIC_ID: "0.0.8001" };
    const lines: string[] = [];
    const creator = fakeCreator();
    await setup(["--network", "testnet"], env, (l) => lines.push(l), creator.make);
    const out = lines.join("\n");
    expect(creator.created).toHaveLength(1); // the report topic already exists
    expect(creator.created[0]?.submitKey.equals(submit.publicKey)).toBe(true);
    expect(out).not.toContain(submit.toStringRaw());
    expect(out).not.toContain(env.SIGNER_TESTNET_PRIVATE_KEY);
    expect(out).toContain("SIGNER_TESTNET_LEDGER_TOPIC_ID=0.0.9001");
  });

  it("fail_setup_without_network_or_account", async () => {
    await expect(setup([], baseEnv(), () => {}, fakeCreator().make)).rejects.toThrow(UsageError);
    await expect(setup(["--network", "testnet"], {}, () => {}, fakeCreator().make)).rejects.toThrow(UsageError);
  });
});

describe("config additions", () => {
  it("success_health_reports_topic_ids_and_no_private_key", async () => {
    const h = harness();
    const res = await (await import("../src/app")).createApp(h.config, h).request("/health");
    const body = await res.json();
    expect(body.networks.testnet).toMatchObject({ reportTopicId: REPORT_TOPIC, ledgerTopicId: LEDGER_TOPIC });
    const keys = h.config.networks.testnet!;
    expect(JSON.stringify(body)).not.toContain(keys.accountKey.toStringRaw());
    expect(JSON.stringify(body)).not.toContain(keys.submitKey!.toStringRaw());
  });

  it("success_providers_file_is_parsed_with_a_default_daily_cap", () => {
    const list = parseProviders(
      JSON.stringify([{ id: "llm", network: "testnet", accountId: "0.0.6001", asset: "0.0.0", maxPerPaymentRaw: "100" }]),
    );
    expect(list).toEqual([
      { id: "llm", network: "testnet", accountId: "0.0.6001", asset: "0.0.0", maxPerPaymentRaw: 100n, maxDailyRaw: 500n },
    ]);
  });

  it("fail_providers_file_with_bad_entries", () => {
    const entry = { id: "llm", network: "testnet", accountId: "0.0.6001", asset: "0.0.0", maxPerPaymentRaw: "100" };
    for (const bad of [
      "{",
      "{}",
      JSON.stringify([{ ...entry, accountId: "6001" }]),
      JSON.stringify([{ ...entry, maxPerPaymentRaw: 100 }]),
      JSON.stringify([{ ...entry, network: "previewnet" }]),
      JSON.stringify([entry, entry]),
    ]) {
      expect(() => parseProviders(bad)).toThrow(ConfigError);
    }
  });
});

describe("mirror client", () => {
  it("success_converts_transaction_ids_and_reads_the_public_urls", async () => {
    expect(toMirrorTxId("0.0.1234@1796472000.000000123")).toBe("0.0.1234-1796472000-000000123");
    const urls: string[] = [];
    const mirror = new HttpMirror(async (url) => {
      urls.push(url);
      return url.includes("/transactions/")
        ? new Response("{}", { status: 404 })
        : new Response(JSON.stringify({ transactions: [{ consensus_timestamp: "1.000000001" }] }));
    });
    expect(await mirror.getByTransactionId("mainnet", "0.0.1234@1796472000.000000123")).toEqual([]);
    expect(await mirror.getByTimestamp("testnet", "1.000000001")).toHaveLength(1);
    expect(urls).toEqual([
      "https://mainnet-public.mirrornode.hedera.com/api/v1/transactions/0.0.1234-1796472000-000000123",
      "https://testnet.mirrornode.hedera.com/api/v1/transactions?timestamp=1.000000001",
    ]);
  });

  it("success_reads_the_latest_timestamp_and_a_topic_message", async () => {
    const urls: string[] = [];
    const mirror = new HttpMirror(async (url) => {
      urls.push(url);
      if (url.includes("/topics/messages/")) {
        return new Response(JSON.stringify({ topic_id: "0.0.8002", sequence_number: 3, consensus_timestamp: "5.000000001" }));
      }
      return new Response(JSON.stringify({ transactions: [{ consensus_timestamp: "9.000000002" }] }));
    });
    expect(await mirror.latestConsensusTs("testnet")).toBe("9.000000002");
    expect(await mirror.getTopicMessage("testnet", "5.000000001")).toEqual({ topicId: "0.0.8002", sequenceNumber: "3" });
    expect(urls).toEqual([
      "https://testnet.mirrornode.hedera.com/api/v1/transactions?order=desc&limit=1",
      "https://testnet.mirrornode.hedera.com/api/v1/topics/messages/5.000000001",
    ]);
    const empty = new HttpMirror(async () => new Response(JSON.stringify({ transactions: [] })));
    expect(await empty.latestConsensusTs("testnet")).toBeNull();
  });

  it("fail_mirror_error_is_not_read_as_not_found", async () => {
    const mirror = new HttpMirror(async () => new Response("busy", { status: 503 }));
    await expect(mirror.getByTransactionId("testnet", "0.0.1@1.000000002")).rejects.toThrow(/503/);
  });
});
