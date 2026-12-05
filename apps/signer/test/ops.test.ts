import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { VALID_SECONDS } from "../src/hedera";
import { MIRROR_PAST_MARGIN_MS } from "../src/ops";
import { JsonFileStore, StateError } from "../src/store";
import {
  FACILITATOR,
  harness,
  hbarPayment,
  LEDGER_TOPIC,
  PAYER,
  PAYMENT_TS,
  REPORT_TOPIC,
  START_MS,
  TOKEN_ID,
  US,
} from "./helpers";

const msg = JSON.stringify({ t: "f402.report", v: 1, id: "r1" });
const publish = (extra: object = {}) => ({ network: "testnet", topic: "report", message: msg, ...extra });
const refund = { network: "testnet", paymentConsensusTs: PAYMENT_TS };

describe("access", () => {
  const routes = ["/ops/publish", "/ops/refund", "/ops/refund/submit", "/ops/pay-input"];

  it("fail_every_route_without_token", async () => {
    const h = harness();
    for (const route of routes) {
      expect((await h.post(route, {}, null)).status).toBe(401);
      expect((await h.post(route, {}, "wrong".repeat(8))).status).toBe(401);
    }
    expect(h.ledger.messages).toHaveLength(0);
    expect(h.mirror.lookups).toBe(0);
  });

  it("fail_every_route_when_disabled", async () => {
    const h = harness({ config: { disabled: true } });
    for (const route of routes) expect((await h.post(route, publish())).status).toBe(503);
    expect(h.ledger.messages).toHaveLength(0);
  });

  it("fail_body_that_is_not_a_json_object", async () => {
    const h = harness();
    expect((await h.post("/ops/publish", "not json")).status).toBe(400);
    expect((await h.post("/ops/publish", [1])).status).toBe(400);
  });

  it("fail_network_that_is_not_configured", async () => {
    const h = harness();
    expect((await h.post("/ops/publish", publish({ network: "mainnet" }))).body.code).toBe("network_not_configured");
    expect((await h.post("/ops/publish", publish({ network: "previewnet" }))).status).toBe(400);
  });
});

describe("publish", () => {
  it("success_sends_to_the_configured_topic", async () => {
    const h = harness();
    const res = await h.post("/ops/publish", publish());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      transactionId: expect.stringContaining(`${US}@`),
      topicId: REPORT_TOPIC,
      sequenceNumber: "1",
      consensusTimestamp: expect.stringMatching(/^\d+\.\d{9}$/),
    });
    await h.post("/ops/publish", publish({ topic: "ledger" }));
    expect(h.ledger.messages.map((m) => m.topicId)).toEqual([REPORT_TOPIC, LEDGER_TOPIC]);
    expect(h.ledger.messages[0]?.message).toBe(msg);
  });

  it("fail_unknown_topic_or_raw_topic_id", async () => {
    const h = harness();
    for (const topic of ["other", REPORT_TOPIC, "0.0.999", undefined]) {
      const res = await h.post("/ops/publish", publish({ topic }));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("unknown_topic");
    }
    // A topicId field is ignored: the caller cannot steer the message anywhere else.
    await h.post("/ops/publish", publish({ topicId: "0.0.999" }));
    expect(h.ledger.messages.map((m) => m.topicId)).toEqual([REPORT_TOPIC]);
  });

  it("fail_message_over_1024_bytes", async () => {
    const h = harness();
    const exact = JSON.stringify({ a: "x".repeat(1024 - 8) });
    expect(Buffer.byteLength(exact)).toBe(1024);
    expect((await h.post("/ops/publish", publish({ message: exact }))).status).toBe(200);
    expect((await h.post("/ops/publish", publish({ message: JSON.stringify({ a: "x".repeat(1024 - 7) }) }))).status).toBe(413);
    // Bytes, not characters: 400 three-byte characters are 1200 bytes.
    expect((await h.post("/ops/publish", publish({ message: JSON.stringify({ a: "€".repeat(400) }) }))).status).toBe(413);
    expect(h.ledger.messages).toHaveLength(1);
  });

  it("fail_message_that_is_not_json", async () => {
    const h = harness();
    const res = await h.post("/ops/publish", publish({ message: "hello {" }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("message_not_json");
    expect((await h.post("/ops/publish", publish({ message: { t: 1 } }))).status).toBe(400);
    expect(h.ledger.messages).toHaveLength(0);
  });

  it("fail_when_topic_is_not_configured", async () => {
    const h = harness({ env: { SIGNER_TESTNET_REPORT_TOPIC_ID: "" } });
    expect((await h.post("/ops/publish", publish())).body.code).toBe("topic_not_configured");
  });

  it("success_same_idempotency_key_sends_once", async () => {
    const h = harness();
    const first = await h.post("/ops/publish", publish({ idempotencyKey: "report-r1" }));
    const second = await h.post("/ops/publish", publish({ idempotencyKey: "report-r1" }));
    const [a, b] = await Promise.all([
      h.post("/ops/publish", publish({ idempotencyKey: "report-r2" })),
      h.post("/ops/publish", publish({ idempotencyKey: "report-r2" })),
    ]);
    expect(second.body).toEqual(first.body);
    expect(a.body).toEqual(b.body);
    expect(h.ledger.messages).toHaveLength(2);
  });

  it("success_failed_publish_is_not_remembered_or_counted", async () => {
    const h = harness({ config: { dailyMessageCap: 1 } });
    h.ledger.failNext = "INSUFFICIENT_PAYER_BALANCE";
    const failed = await h.post("/ops/publish", publish({ idempotencyKey: "k" }));
    expect(failed.status).toBe(502);
    expect(failed.body.error).toContain("INSUFFICIENT_PAYER_BALANCE");
    expect(h.store.read().pendingPublishes).toEqual({});
    expect((await h.post("/ops/publish", publish({ idempotencyKey: "k" }))).status).toBe(200);
  });

  it("success_unclear_publish_keeps_its_slot_and_is_resolved_from_the_mirror_node", async () => {
    const h = harness({ config: { dailyMessageCap: 1 } });
    h.ledger.failNext = "TIMEOUT"; // the network took the message, then the call failed
    expect((await h.post("/ops/publish", publish({ idempotencyKey: "k" }))).status).toBe(502);
    const id = h.ledger.minted[0]!;
    // The id was stored before the send, and the cap slot was not given back.
    expect(h.store.read().pendingPublishes["testnet:k"]?.transactionId).toBe(id);
    expect(h.ledger.messages[0]?.transactionId).toBe(id);
    expect((await h.post("/ops/publish", publish())).body.code).toBe("daily_message_cap");

    // Retrying does not send again while the outcome is unknown.
    const retry = await h.post("/ops/publish", publish({ idempotencyKey: "k" }));
    expect(retry.status).toBe(503);
    expect(retry.body.code).toBe("publish_pending");

    // Once the mirror node shows it, the retry answers from the ledger.
    h.mirror.showTransaction(id);
    h.mirror.topicMessages.set("1796472100.000000001", { topicId: REPORT_TOPIC, sequenceNumber: "7" });
    const done = await h.post("/ops/publish", publish({ idempotencyKey: "k" }));
    expect(done.body).toEqual({ transactionId: id, topicId: REPORT_TOPIC, sequenceNumber: "7", consensusTimestamp: "1796472100.000000001" });
    expect((await h.post("/ops/publish", publish({ idempotencyKey: "k" }))).body).toEqual(done.body);
    expect(h.store.read().pendingPublishes).toEqual({});
    expect(h.ledger.messages).toHaveLength(1);
    expect(h.ledger.minted).toHaveLength(1);
  });

  it("success_pending_publish_is_sent_again_only_when_it_provably_never_happened", async () => {
    // Crash right after the id was stored: nothing was sent.
    const h = harness({ config: { dailyMessageCap: 1 } });
    h.ledger.failNext = "TIMEOUT";
    await h.post("/ops/publish", publish({ idempotencyKey: "k" }));
    h.ledger.messages.length = 0; // in this story the message never reached the network
    const first = h.ledger.minted[0];

    h.clock.advance(3600_000); // our clock alone is not enough
    expect((await h.post("/ops/publish", publish({ idempotencyKey: "k" }))).body.code).toBe("publish_pending");
    expect(h.ledger.messages).toHaveLength(0);

    h.mirror.caughtUpTo(h.clock);
    const res = await h.post("/ops/publish", publish({ idempotencyKey: "k" }));
    expect(res.status).toBe(200); // reuses the slot it already counted, despite the cap of 1
    expect(res.body.transactionId).not.toBe(first);
    expect(h.ledger.messages.map((m) => m.transactionId)).toEqual([res.body.transactionId]);
    expect(h.store.read().pendingPublishes).toEqual({});
  });

  it("fail_over_daily_cap_until_the_next_utc_day", async () => {
    const h = harness({ config: { dailyMessageCap: 2 } });
    expect((await h.post("/ops/publish", publish())).status).toBe(200);
    expect((await h.post("/ops/publish", publish())).status).toBe(200);
    const third = await h.post("/ops/publish", publish());
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("daily_message_cap");
    h.clock.advance(24 * 3600 * 1000);
    expect((await h.post("/ops/publish", publish())).status).toBe(200);
    expect(h.ledger.messages).toHaveLength(3);
  });
});

describe("refund prepare", () => {
  it("success_refund_goes_to_the_payer_for_the_amount_paid", async () => {
    const h = harness();
    h.mirror.addPayment(hbarPayment());
    const res = await h.post("/ops/refund", refund);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      refundTransactionId: h.ledger.minted[0],
      to: PAYER,
      asset: "0.0.0",
      amountRaw: "200000000",
      state: "prepared",
    });
    expect(h.ledger.transfers).toHaveLength(0); // prepare never sends
  });

  it("success_token_payment_is_refunded_in_the_same_token", async () => {
    const h = harness();
    h.mirror.addPayment(
      hbarPayment({
        transfers: [
          { account: FACILITATOR, amount: -100_000 },
          { account: "0.0.98", amount: 100_000 },
        ],
        token_transfers: [
          { token_id: TOKEN_ID, account: PAYER, amount: -100_000 },
          { token_id: TOKEN_ID, account: US, amount: 100_000 },
        ],
      }),
    );
    const res = await h.post("/ops/refund", refund);
    expect(res.body).toMatchObject({ to: PAYER, asset: TOKEN_ID, amountRaw: "100000" });
  });

  it("success_prepared_twice_returns_the_same_id", async () => {
    const h = harness();
    h.mirror.addPayment(hbarPayment());
    const [a, b] = await Promise.all([h.post("/ops/refund", refund), h.post("/ops/refund", refund)]);
    h.clock.advance(3600_000); // even long after the id expired, prepare never mints a second one
    const c = await h.post("/ops/refund", refund);
    expect(b.body).toEqual(a.body);
    expect(c.body).toEqual(a.body);
    expect(h.ledger.minted).toHaveLength(1);
    expect(Object.keys(h.store.read().refunds)).toHaveLength(1);
  });

  it("fail_payment_that_is_not_success", async () => {
    const h = harness();
    h.mirror.addPayment(hbarPayment({ result: "INVALID_SIGNATURE" }));
    const res = await h.post("/ops/refund", refund);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("payment_not_success");
    expect(h.ledger.minted).toHaveLength(0);
  });

  it("fail_payment_that_did_not_credit_us", async () => {
    const h = harness();
    h.mirror.addPayment(
      hbarPayment({
        transfers: [
          { account: FACILITATOR, amount: -100_000 },
          { account: "0.0.98", amount: 100_000 },
          { account: PAYER, amount: -200_000_000 },
          { account: "0.0.4444", amount: 200_000_000 },
        ],
      }),
    );
    const res = await h.post("/ops/refund", refund);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("payment_not_to_us");
  });

  it("fail_payment_with_two_payers", async () => {
    const h = harness();
    h.mirror.addPayment(
      hbarPayment({
        transfers: [
          { account: FACILITATOR, amount: -100_000 },
          { account: "0.0.98", amount: 100_000 },
          { account: PAYER, amount: -100_000_000 },
          { account: "0.0.5002", amount: -100_000_000 },
          { account: US, amount: 200_000_000 },
        ],
      }),
    );
    const res = await h.post("/ops/refund", refund);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("payment_ambiguous");
  });

  it("fail_our_own_outgoing_transfer_or_a_top_up_sent_by_the_payer_itself", async () => {
    const h = harness();
    // We paid for this transaction ourselves (for example an earlier refund): our legs drop out.
    h.mirror.addPayment(
      hbarPayment({
        transaction_id: `${US}-1796471990-000000001`,
        transfers: [
          { account: US, amount: -200_100_000 },
          { account: "0.0.98", amount: 100_000 },
          { account: PAYER, amount: 200_000_000 },
        ],
      }),
    );
    expect((await h.post("/ops/refund", refund)).body.code).toBe("payment_not_from_facilitator");
    // A plain transfer to us that the sender paid for is not an x402 settlement.
    h.mirror.addPayment(
      hbarPayment({
        transaction_id: `${PAYER}-1796471990-000000001`,
        transfers: [
          { account: PAYER, amount: -200_100_000 },
          { account: "0.0.98", amount: 100_000 },
          { account: US, amount: 200_000_000 },
        ],
      }),
    );
    expect((await h.post("/ops/refund", refund)).body.code).toBe("payment_not_from_facilitator");
    expect(h.ledger.minted).toHaveLength(0);
  });

  it("fail_clean_payment_settled_by_an_account_that_is_not_a_facilitator", async () => {
    // Shaped exactly like a settlement, but an attacker's own account paid the fee.
    const h = harness();
    h.mirror.addPayment(
      hbarPayment({
        transaction_id: "0.0.6666-1796471990-000000001",
        transfers: [
          { account: "0.0.6666", amount: -100_000 },
          { account: "0.0.98", amount: 100_000 },
          { account: PAYER, amount: -200_000_000 },
          { account: US, amount: 200_000_000 },
        ],
      }),
    );
    const res = await h.post("/ops/refund", refund);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("payment_not_from_facilitator");
    expect(h.ledger.minted).toHaveLength(0);
  });

  it("success_default_facilitators_and_refundable_assets_per_network", () => {
    const keys = harness({ env: { SIGNER_TESTNET_FACILITATORS: "" } }).config.networks.testnet!;
    expect(keys.facilitators).toEqual(["0.0.7162784", "0.0.9185802", "0.0.9839454"]);
    expect(keys.refundableAssets).toEqual(["0.0.0", "0.0.429274"]);
    expect(() => harness({ env: { SIGNER_TESTNET_FACILITATORS: US } })).toThrow(/own account/);
    expect(() => harness({ env: { SIGNER_TESTNET_FACILITATORS: "abc" } })).toThrow(/account ids/);
  });

  it("fail_token_that_is_not_on_the_refundable_list", async () => {
    // For example a token with custom fees that would make the refund cost more than it returns.
    const h = harness();
    h.mirror.addPayment(
      hbarPayment({
        transfers: [
          { account: FACILITATOR, amount: -100_000 },
          { account: "0.0.98", amount: 100_000 },
        ],
        token_transfers: [
          { token_id: "0.0.777777", account: PAYER, amount: -100 },
          { token_id: "0.0.777777", account: US, amount: 100 },
        ],
      }),
    );
    const res = await h.post("/ops/refund", refund);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("asset_not_refundable");
    expect(h.ledger.minted).toHaveLength(0);
  });

  it("fail_payment_the_mirror_node_does_not_have", async () => {
    const h = harness();
    expect((await h.post("/ops/refund", refund)).body.code).toBe("payment_not_found");
    h.mirror.down = true;
    const res = await h.post("/ops/refund", refund);
    expect(res.status).toBe(502);
    expect(Object.keys(h.store.read().refunds)).toHaveLength(0);
  });

  it("fail_timestamp_that_is_not_in_canonical_form", async () => {
    const h = harness();
    for (const ts of ["1796472000", "1796472000.1234", "1796472000-123456789", 1796472000.12, ""]) {
      expect((await h.post("/ops/refund", { network: "testnet", paymentConsensusTs: ts })).status).toBe(400);
    }
    expect(h.mirror.lookups).toBe(0);
  });

  it("fail_over_per_refund_cap_and_over_daily_cap", async () => {
    const h = harness({
      env: { SIGNER_TESTNET_MAX_REFUND_TINYBAR: "200000000", SIGNER_TESTNET_DAILY_REFUND_TINYBAR: "300000000" },
    });
    const big = "1796472001.000000001";
    h.mirror.addPayment(
      hbarPayment({
        consensus_timestamp: big,
        transfers: [
          { account: PAYER, amount: -200_000_001 },
          { account: US, amount: 200_000_001 },
        ],
      }),
    );
    const over = await h.post("/ops/refund", { network: "testnet", paymentConsensusTs: big });
    expect(over.status).toBe(422);
    expect(over.body.code).toBe("over_refund_cap");

    h.mirror.addPayment(hbarPayment());
    expect((await h.post("/ops/refund", refund)).status).toBe(200);
    const second = "1796472002.000000001";
    h.mirror.addPayment(hbarPayment({ consensus_timestamp: second }));
    const capped = await h.post("/ops/refund", { network: "testnet", paymentConsensusTs: second });
    expect(capped.status).toBe(429);
    expect(capped.body.code).toBe("daily_refund_cap");
    expect(h.ledger.minted).toHaveLength(1);
  });
});

describe("refund submit", () => {
  async function prepared() {
    const h = harness();
    h.mirror.addPayment(hbarPayment());
    const prep = await h.post("/ops/refund", refund);
    return { h, id: prep.body.refundTransactionId as string };
  }

  it("fail_submit_before_prepare", async () => {
    const h = harness();
    const res = await h.post("/ops/refund/submit", refund);
    expect(res.status).toBe(404);
    expect(h.ledger.transfers).toHaveLength(0);
  });

  it("success_sends_the_prepared_transfer_under_its_stored_id", async () => {
    const { h, id } = await prepared();
    const res = await h.post("/ops/refund/submit", refund);
    expect(res.body).toEqual({ refundTransactionId: id, state: "submitted" });
    expect(h.ledger.transfers).toEqual([
      { network: "testnet", transactionId: id, to: PAYER, asset: "0.0.0", amountRaw: "200000000", memo: `f402 refund ${PAYMENT_TS}` },
    ]);
  });

  it("success_submitting_again_never_sends_a_second_transfer", async () => {
    const { h, id } = await prepared();
    await Promise.all([h.post("/ops/refund/submit", refund), h.post("/ops/refund/submit", refund)]);
    const again = await h.post("/ops/refund/submit", refund);
    expect(again.body).toEqual({ refundTransactionId: id, state: "submitted" });
    expect(h.ledger.transfers).toHaveLength(1);
    expect(h.ledger.minted).toHaveLength(1);
  });

  it("success_confirmed_refund_is_returned_without_sending", async () => {
    const { h, id } = await prepared();
    await h.post("/ops/refund/submit", refund);
    h.mirror.showTransaction(id);
    h.clock.advance(3600_000);
    const res = await h.post("/ops/refund/submit", refund);
    expect(res.body).toEqual({ refundTransactionId: id, state: "confirmed" });
    // Asking to refund the same payment again, any time later, changes nothing.
    const prep = await h.post("/ops/refund", refund);
    expect(prep.body).toMatchObject({ refundTransactionId: id, state: "confirmed" });
    const lookups = h.mirror.lookups;
    expect((await h.post("/ops/refund/submit", refund)).body.state).toBe("confirmed");
    expect(h.mirror.lookups).toBe(lookups);
    expect(h.ledger.transfers).toHaveLength(1);
    expect(h.ledger.minted).toHaveLength(1);
  });

  it("success_confirmed_on_mirror_before_first_submit_is_not_sent", async () => {
    // Crash case: the transfer went out, the process died before recording it.
    const { h, id } = await prepared();
    h.mirror.showTransaction(id);
    expect((await h.post("/ops/refund/submit", refund)).body.state).toBe("confirmed");
    expect(h.ledger.transfers).toHaveLength(0);
  });

  it("success_unsent_id_is_replaced_once_the_mirror_node_is_past_its_window", async () => {
    const { h, id } = await prepared();
    h.clock.advance(VALID_SECONDS * 1000 + MIRROR_PAST_MARGIN_MS + 1000);
    h.mirror.caughtUpTo(h.clock);
    const res = await h.post("/ops/refund/submit", refund);
    expect(res.body.state).toBe("submitted");
    expect(res.body.refundTransactionId).not.toBe(id);
    expect(h.ledger.transfers.map((t) => t.transactionId)).toEqual([res.body.refundTransactionId]);
    const record = Object.values(h.store.read().refunds)[0];
    expect(record?.retiredIds).toEqual([id]);
    expect(record?.amountRaw).toBe("200000000");
    expect(record?.to).toBe(PAYER);
  });

  it("fail_empty_mirror_answer_alone_never_replaces_an_id", async () => {
    // Our clock says the id expired long ago, but the mirror node is behind (or cannot
    // say how far it has got). "Not found" proves nothing, so no new id and no send.
    const { h, id } = await prepared();
    h.clock.advance(3600_000);
    for (const latest of [null, `${Math.floor((h.clock.ms - 3600_000) / 1000)}.000000000`]) {
      h.mirror.latest = latest;
      const res = await h.post("/ops/refund/submit", refund);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("awaiting_expiry");
    }
    // Just past the window is not "clearly past" either.
    h.mirror.latest = `${Math.floor((START_MS + VALID_SECONDS * 1000 + MIRROR_PAST_MARGIN_MS) / 1000)}.000000000`;
    expect((await h.post("/ops/refund/submit", refund)).status).toBe(503);
    expect(h.ledger.minted).toEqual([id]);
    expect(h.ledger.transfers).toHaveLength(0);
  });

  it("success_acknowledged_transfer_is_never_replaced_while_the_mirror_node_is_silent", async () => {
    // The network took the refund. The mirror node then shows nothing for it, even after
    // it has moved far past the window. Without a failure result we keep waiting.
    const { h, id } = await prepared();
    expect((await h.post("/ops/refund/submit", refund)).body.state).toBe("submitted");
    h.clock.advance(24 * 3600_000);
    h.mirror.caughtUpTo(h.clock);
    for (let i = 0; i < 3; i++) {
      const res = await h.post("/ops/refund/submit", refund);
      expect(res.body).toEqual({ refundTransactionId: id, state: "submitted" });
    }
    expect(h.ledger.minted).toEqual([id]);
    expect(h.ledger.transfers).toHaveLength(1);
    // When it finally shows up, it is confirmed under the same id.
    h.mirror.showTransaction(id);
    expect((await h.post("/ops/refund/submit", refund)).body).toEqual({ refundTransactionId: id, state: "confirmed" });
  });

  it("success_duplicate_answer_counts_as_acknowledged", async () => {
    // Crash after sending, before recording: the resend is answered "duplicate".
    const { h, id } = await prepared();
    await h.ledger.transfer("testnet", { transactionId: id, to: PAYER, asset: "0.0.0", amountRaw: "200000000", memo: "m" });
    expect((await h.post("/ops/refund/submit", refund)).body.state).toBe("submitted");
    h.clock.advance(3600_000);
    h.mirror.caughtUpTo(h.clock);
    expect((await h.post("/ops/refund/submit", refund)).body).toEqual({ refundTransactionId: id, state: "submitted" });
    expect(h.ledger.minted).toEqual([id]);
    expect(h.ledger.transfers).toHaveLength(1);
  });

  it("success_new_id_is_stored_before_the_send", async () => {
    const { h, id } = await prepared();
    h.clock.advance(VALID_SECONDS * 1000 + MIRROR_PAST_MARGIN_MS + 1000);
    h.mirror.caughtUpTo(h.clock);
    h.ledger.failNext = "BUSY";
    expect((await h.post("/ops/refund/submit", refund)).status).toBe(502);
    const record = Object.values(h.store.read().refunds)[0];
    expect(record?.transactionId).toBe(h.ledger.minted[1]);
    expect(record?.retiredIds).toEqual([id]);
    // The retry uses the id that was stored, not a third one.
    const retry = await h.post("/ops/refund/submit", refund);
    expect(retry.body).toEqual({ refundTransactionId: h.ledger.minted[1], state: "submitted" });
    expect(h.ledger.minted).toHaveLength(2);
    expect(h.ledger.transfers).toHaveLength(1);
  });

  it("success_retired_id_that_shows_up_late_wins_and_nothing_more_is_sent", async () => {
    const { h, id } = await prepared();
    h.clock.advance(VALID_SECONDS * 1000 + MIRROR_PAST_MARGIN_MS + 1000);
    h.mirror.caughtUpTo(h.clock);
    h.ledger.failNext = "BUSY"; // new id minted and stored, send fails
    await h.post("/ops/refund/submit", refund);
    h.mirror.showTransaction(id); // the first id is on the ledger after all
    const res = await h.post("/ops/refund/submit", refund);
    expect(res.body).toEqual({ refundTransactionId: id, state: "confirmed" });
    expect(h.ledger.transfers).toHaveLength(0);
  });

  it("success_id_that_failed_on_the_ledger_is_replaced", async () => {
    const { h, id } = await prepared();
    await h.post("/ops/refund/submit", refund);
    h.mirror.showTransaction(id, "INSUFFICIENT_ACCOUNT_BALANCE");
    const res = await h.post("/ops/refund/submit", refund);
    expect(res.body.refundTransactionId).not.toBe(id);
    expect(res.body.state).toBe("submitted");
    expect(h.ledger.transfers).toHaveLength(2);
  });

  it("fail_nothing_is_sent_while_the_mirror_node_is_down", async () => {
    const { h } = await prepared();
    h.mirror.down = true;
    h.clock.advance(3600_000);
    expect((await h.post("/ops/refund/submit", refund)).status).toBe(502);
    expect(h.ledger.transfers).toHaveLength(0);
    expect(h.ledger.minted).toHaveLength(1);
  });
});

describe("pay-input", () => {
  const pay = (extra: object = {}) => ({
    network: "testnet",
    providerId: "llm",
    amountRaw: "50000000",
    asset: "0.0.0",
    idempotencyKey: "inv-1",
    ...extra,
  });

  it("success_pays_the_allowlisted_account", async () => {
    const h = harness();
    const res = await h.post("/ops/pay-input", pay({ memo: "inference 2026-12-05" }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ transactionId: h.ledger.minted[0], state: "submitted" });
    expect(h.ledger.transfers).toEqual([
      { network: "testnet", transactionId: h.ledger.minted[0], to: "0.0.6001", asset: "0.0.0", amountRaw: "50000000", memo: "inference 2026-12-05" },
    ]);
  });

  it("fail_unlisted_provider_or_raw_account", async () => {
    const h = harness();
    for (const providerId of ["someone", "0.0.6001", "", undefined]) {
      const res = await h.post("/ops/pay-input", pay({ providerId }));
      expect([400, 422]).toContain(res.status);
    }
    // An account id in the body is ignored; the allowlist decides the destination.
    expect((await h.post("/ops/pay-input", pay({ providerId: "nope", accountId: "0.0.9" }))).body.code).toBe("provider_not_allowed");
    expect(h.ledger.transfers).toHaveLength(0);
  });

  it("fail_over_per_payment_cap_wrong_asset_or_bad_amount", async () => {
    const h = harness();
    expect((await h.post("/ops/pay-input", pay({ amountRaw: "100000001" }))).body.code).toBe("over_payment_cap");
    expect((await h.post("/ops/pay-input", pay({ asset: TOKEN_ID }))).body.code).toBe("asset_not_allowed");
    for (const amountRaw of ["0", "-5", "1.5", "1e3", 50, ""]) {
      expect((await h.post("/ops/pay-input", pay({ amountRaw }))).status).toBe(400);
    }
    expect(h.ledger.transfers).toHaveLength(0);
  });

  it("fail_without_idempotency_key", async () => {
    const h = harness();
    const res = await h.post("/ops/pay-input", pay({ idempotencyKey: undefined }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("idempotency_key_required");
  });

  it("success_same_key_pays_once_and_a_changed_request_is_refused", async () => {
    const h = harness();
    const first = await h.post("/ops/pay-input", pay());
    const again = await h.post("/ops/pay-input", pay());
    expect(again.body.transactionId).toBe(first.body.transactionId);
    expect(h.ledger.transfers).toHaveLength(1);
    const changed = await h.post("/ops/pay-input", pay({ amountRaw: "60000000" }));
    expect(changed.status).toBe(409);
    h.mirror.showTransaction(first.body.transactionId);
    expect((await h.post("/ops/pay-input", pay())).body).toEqual({ transactionId: first.body.transactionId, state: "confirmed" });
    expect(h.ledger.transfers).toHaveLength(1);
  });

  it("fail_over_daily_caps", async () => {
    const h = harness(); // provider daily cap is 2.5 HBAR, payment cap 1 HBAR
    for (const key of ["a", "b"]) {
      expect((await h.post("/ops/pay-input", pay({ idempotencyKey: key, amountRaw: "100000000" }))).status).toBe(200);
    }
    const third = await h.post("/ops/pay-input", pay({ idempotencyKey: "c", amountRaw: "100000000" }));
    expect(third.status).toBe(429);
    expect(h.ledger.transfers).toHaveLength(2);

    const counted = harness({ config: { dailyInputPaymentCap: 1 } });
    expect((await counted.post("/ops/pay-input", pay({ idempotencyKey: "a", amountRaw: "1" }))).status).toBe(200);
    expect((await counted.post("/ops/pay-input", pay({ idempotencyKey: "b", amountRaw: "1" }))).body.code).toBe("daily_input_cap");
  });
});

describe("durable state", () => {
  const dirs: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "f402-signer-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("success_state_survives_a_restart", async () => {
    const dir = tempDir();
    const a = harness({ store: new JsonFileStore(dir), config: { dailyMessageCap: 1 } });
    a.mirror.addPayment(hbarPayment());
    const published = await a.post("/ops/publish", publish({ idempotencyKey: "k" }));
    const prep = await a.post("/ops/refund", refund);
    await a.post("/ops/refund/submit", refund);
    const paid = await a.post("/ops/pay-input", { network: "testnet", providerId: "llm", amountRaw: "5", asset: "0.0.0", idempotencyKey: "i" });

    // A new process: new store on the same directory, fresh ledger and mirror fakes.
    const b = harness({ store: new JsonFileStore(dir), config: { dailyMessageCap: 1 } });
    expect((await b.post("/ops/publish", publish({ idempotencyKey: "k" }))).body).toEqual(published.body);
    expect((await b.post("/ops/publish", publish())).status).toBe(429); // the cap was remembered
    const again = await b.post("/ops/refund", refund);
    expect(again.body).toEqual({ ...prep.body, state: "submitted" });
    expect(b.mirror.lookups).toBe(0); // answered from the signer's own record
    b.mirror.showTransaction(prep.body.refundTransactionId);
    b.mirror.showTransaction(paid.body.transactionId);
    expect((await b.post("/ops/refund/submit", refund)).body.state).toBe("confirmed");
    expect(b.ledger.messages).toHaveLength(0);
    expect(b.ledger.transfers).toHaveLength(0);
    expect(b.ledger.minted).toHaveLength(0);
  });

  it("success_write_leaves_only_the_state_file", () => {
    const dir = tempDir();
    const store = new JsonFileStore(dir);
    store.update((s) => void (s.publishes["testnet:k"] = { transactionId: "a", topicId: "b", sequenceNumber: "1", consensusTimestamp: "1.000000000" }));
    expect(readdirSync(dir)).toEqual(["state.json"]);
    expect(new JsonFileStore(dir).read().publishes["testnet:k"]?.sequenceNumber).toBe("1");
  });

  it("success_failed_update_changes_nothing", () => {
    const store = new JsonFileStore(tempDir());
    expect(() =>
      store.update((s) => {
        s.publishes.x = { transactionId: "a", topicId: "b", sequenceNumber: "1", consensusTimestamp: "1.000000000" };
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(store.read().publishes).toEqual({});
  });

  it("fail_corrupt_state_file_stops_the_signer", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "state.json"), "{ not json");
    expect(() => new JsonFileStore(dir)).toThrow(StateError);
  });
});
