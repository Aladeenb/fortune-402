// Buyer script: order a Fortune 402 review report and pay for it over x402 on Hedera.
//
//   BUYER_ACCOUNT_ID=0.0.x BUYER_PRIVATE_KEY=... \
//     pnpm --filter @fortune402/agent buy -- --agent https://... --subject 0.0.x \
//       --network testnet --visibility public
//
// To pay an order that already exists (the website's order page shows its id and secret):
//
//   BUYER_ACCOUNT_ID=0.0.x BUYER_PRIVATE_KEY=... ORDER_SECRET=... \
//     pnpm --filter @fortune402/agent buy -- --agent https://... --order ord_...
//
// The key is read from the environment, used to sign one transfer of the quoted price to
// the CPA account, and never printed or sent anywhere. The facilitator pays the network
// fee. A report is public only when the paying account is the subject itself.
import { parseArgs } from "node:util";
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader, wrapFetchWithPayment } from "@x402/fetch";
// The SDK classes come through @x402/hedera so that the key object is the same class the
// client signer was built against (it pins its own @hiero-ledger/sdk version).
import { PrivateKey, createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import {
  BUYER_MIRROR_URLS,
  ORDER_ID,
  busyMessage,
  buyerKeyStatus,
  existingOrderStep,
  hollowAccountMessage,
  orderFromStatus,
} from "../src/buyer";
import type { QuotedOrder } from "../src/buyer";

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    agent: { type: "string", default: "http://127.0.0.1:8787" },
    subject: { type: "string" },
    /** testnet when the script creates the order; an existing order says which network it is on. */
    network: { type: "string" },
    visibility: { type: "string", default: "private" },
    "window-start": { type: "string" },
    "window-end": { type: "string" },
    /** Pay this order instead of creating one. Needs its secret: ORDER_SECRET, or --secret. */
    order: { type: "string" },
    secret: { type: "string" },
    /** Refuse to pay more than this, in the asset's smallest unit. Default 5 HBAR. */
    "max-price": { type: "string", default: "500000000" },
    "timeout-minutes": { type: "string", default: "13" },
  },
});

function fail(message: string): never {
  console.error(`buy: ${message}`);
  process.exit(1);
}

const accountId = process.env.BUYER_ACCOUNT_ID?.trim();
const rawKey = process.env.BUYER_PRIVATE_KEY?.trim();
if (!accountId || !/^\d+\.\d+\.\d+$/.test(accountId)) fail("set BUYER_ACCOUNT_ID to the paying account, such as 0.0.1234");
if (!rawKey) fail("set BUYER_PRIVATE_KEY to that account's private key");
if (values.network !== undefined && values.network !== "testnet" && values.network !== "mainnet") {
  fail("--network must be testnet or mainnet");
}
const visibility = values.visibility;
if (visibility !== "public" && visibility !== "private") fail("--visibility must be public or private");
if (values.subject !== undefined && !/^\d+\.\d+\.\d+$/.test(values.subject)) fail("--subject must be an account id such as 0.0.1234");
const agent = values.agent!.replace(/\/+$/, "");
const maxPrice = BigInt(values["max-price"]!);

// The environment is preferred for the secret: a command-line argument stays in the shell history.
const existingId = values.order?.trim();
const existingSecret = process.env.ORDER_SECRET?.trim() || values.secret?.trim();
if (!existingId && (values.secret || process.env.ORDER_SECRET)) fail("an order secret was given without --order <order id>");
if (existingId) {
  if (!ORDER_ID.test(existingId)) fail("--order must be an order id: ord_ followed by 32 hex characters");
  if (!existingSecret) fail("paying an existing order needs its secret: set ORDER_SECRET (or pass --secret)");
  if (values["window-start"] || values["window-end"]) fail("--window-start and --window-end belong to a new order; this order already has its window");
}

function parseKey(text: string): PrivateKey {
  const hex = text.replace(/^0x/, "");
  const type = (process.env.BUYER_KEY_TYPE ?? "").toLowerCase();
  try {
    if (type === "ed25519") return PrivateKey.fromStringED25519(hex);
    if (type === "ecdsa") return PrivateKey.fromStringECDSA(hex);
    // A DER-encoded key says which kind it is. A bare 32-byte hex key does not: ECDSA is
    // what the Hedera portal gives new accounts; set BUYER_KEY_TYPE=ed25519 otherwise.
    return /^[0-9a-fA-F]{64}$/.test(hex) ? PrivateKey.fromStringECDSA(hex) : PrivateKey.fromString(hex);
  } catch {
    return fail("BUYER_PRIVATE_KEY could not be read as a Hedera private key (set BUYER_KEY_TYPE=ecdsa or ed25519)");
  }
}

async function json(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 300) };
  }
}

// 0. An order that already exists is read first: it says which network it is on and what it costs.
let existing: QuotedOrder | null = null;
if (existingId && existingSecret) {
  const res = await fetch(`${agent}/orders/${existingId}`, { headers: { "x-order-secret": existingSecret } });
  const body = await json(res);
  if (res.status === 404) fail(`the agent at ${agent} knows no order ${existingId} with that secret. Check --agent, --order and ORDER_SECRET. Nothing was paid.`);
  if (!res.ok) fail(busyMessage(res.status, "order", body.code) ?? `the agent could not show the order (${res.status}): ${body.error ?? JSON.stringify(body)}`);
  try {
    existing = orderFromStatus(agent, existingId, existingSecret, body);
  } catch (err) {
    fail(`${(err as Error).message}. Nothing was paid.`);
  }
  if (values.network && values.network !== existing.network) fail(`order ${existingId} is on Hedera ${existing.network}, not ${values.network}`);
  if (values.subject && values.subject !== existing.subject) fail(`order ${existingId} is about ${existing.subject}, not ${values.subject}`);
  if (existingOrderStep(existing.state) === "expired") {
    fail(`the quote of order ${existingId} has expired. Create a new order and pay that one. Nothing was paid.`);
  }
}
const network: "testnet" | "mainnet" = existing?.network ?? (values.network as "testnet" | "mainnet" | undefined) ?? "testnet";
const subject = existing?.subject ?? values.subject ?? accountId;
const wantsPublic = (existing?.visibility_requested ?? visibility) === "public";
const paying = !existing || existingOrderStep(existing.state) === "pay";

if (wantsPublic && subject !== accountId && paying) {
  console.log("note: the report will be private. A report is public only when the subject account itself pays.");
}

// 1. Can this account sign at all? The mirror node knows whether it has a key. Checked
// before anything is ordered or paid, because a payment from an account without one cannot settle.
if (paying) {
  const mirrorUrl = process.env.HEDERA_MIRROR_URL?.trim() || BUYER_MIRROR_URLS[network];
  const keyStatus = await buyerKeyStatus(fetch, mirrorUrl, accountId);
  if (keyStatus === "hollow") fail(hollowAccountMessage(accountId));
  if (keyStatus === "missing") {
    fail(`the mirror node knows no account ${accountId} on Hedera ${network}. Check BUYER_ACCOUNT_ID and --network. Nothing was ordered and nothing was paid.`);
  }
  if (keyStatus === "unchecked") {
    console.log(`note: could not check ${accountId} on the mirror node (${mirrorUrl}); going on.`);
  }
}

// 2. Order, unless one was given.
let order: any = existing;
if (!existing) {
  const window: Record<string, string> = {};
  if (values["window-start"]) window.start = values["window-start"];
  if (values["window-end"]) window.end = values["window-end"];
  const orderRes = await fetch(`${agent}/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ network, subject, visibility, ...(Object.keys(window).length ? { window } : {}) }),
  });
  order = await json(orderRes);
  if (!orderRes.ok) {
    fail(busyMessage(orderRes.status, "order", order.code) ?? `the agent refused the order (${orderRes.status}): ${order.error ?? JSON.stringify(order)}`);
  }
  if (order.free) {
    console.log("A public report for this account and window already exists. Nothing to pay.");
    console.log(`report: ${order.report_url}`);
    process.exit(0);
  }
}
console.log(`order ${order.order_id}: ${order.price_raw} of ${order.asset} to ${order.pay_to}, quote valid until ${order.expires_at}`);

const hashscan = `https://hashscan.io/${network}`;
let status: any = existing ? { state: existing.state } : null;
if (!paying) {
  // Paid already, or a payment is being settled: paying again would be refused. Just wait for it.
  console.log(`order ${order.order_id} is in state ${order.state}: nothing is paid now.`);
} else {
  if (BigInt(order.price_raw) > maxPrice) fail(`the price ${order.price_raw} is above --max-price ${maxPrice}`);

  // 3. Pay over x402. The client signs a transfer of exactly the quoted amount.
  const caip2 = `hedera:${network}` as const;
  const signer = createClientHederaSigner(accountId, parseKey(rawKey), { network: caip2 });
  const client = new x402Client().register(caip2, new ExactHederaScheme(signer));
  client.setSpendControls({
    maxAmountPerPayment: false,
    allowedAssets: [{ network: caip2, asset: order.asset, maxAmountPerPayment: maxPrice.toString() }],
  });
  // Pay only what was quoted, to the account that was quoted, by a transfer this key signs.
  client.registerPolicy((_version, accepts) =>
    accepts.filter(
      (r) =>
        r.network === caip2 &&
        r.asset === order.asset &&
        r.amount === order.price_raw &&
        r.payTo === order.pay_to &&
        r.extra?.assetTransferMethod !== "transferExecutor",
    ),
  );
  const payingFetch = wrapFetchWithPayment(fetch, client);
  const payRes = await payingFetch(order.pay_url, { method: "POST" });
  const paid = await json(payRes);
  if (payRes.status !== 202) {
    const said = String(paid.error ?? JSON.stringify(paid));
    // The facilitator names a bad signature the same way whether the key is wrong or the ledger holds none.
    const hint = /signature_invalid/.test(said)
      ? ` The signature did not match the key the ledger holds for ${accountId}: check that BUYER_PRIVATE_KEY is that account's key (and BUYER_KEY_TYPE), and that the account has signed at least one transaction of its own.`
      : "";
    fail(
      busyMessage(payRes.status, "pay", paid.code) ??
        `payment was not accepted (${payRes.status}): ${said}.${hint} Nothing is owed unless a transfer shows on HashScan; the order status tells.`,
    );
  }
  status = paid;
  const responseHeader = payRes.headers.get("PAYMENT-RESPONSE");
  if (responseHeader) {
    try {
      const settled = decodePaymentResponseHeader(responseHeader);
      console.log(`paid: ${hashscan}/transaction/${settled.transaction}`);
    } catch {
      // The status below carries the transaction as well.
    }
  }
}

// 4. Wait for the report. The secret goes in a header, never in a URL.
const headers = { "x-order-secret": order.order_secret as string };
const deadline = Date.now() + Number(values["timeout-minutes"]) * 60_000;
let last = "";
while (Date.now() < deadline) {
  const res = await fetch(order.status_url, { headers });
  status = await json(res);
  if (res.ok && status.state !== last) {
    last = status.state;
    console.log(`state: ${last}`);
  }
  if (status.state === "DELIVERED" || status.state === "REFUNDED" || status.needs_review) break;
  await new Promise((r) => setTimeout(r, 3000));
}

if (status.payment?.consensus_ts) console.log(`payment:  ${hashscan}/transaction/${status.payment.consensus_ts}`);
if (status.state === "DELIVERED") {
  const r = status.report;
  console.log(`report:   ${r.url} (${r.visibility})`);
  console.log(`sha256:   ${r.sha256}`);
  if (r.visibility === "private") {
    console.log(`          private: send the header "x-order-secret: ${order.order_secret}" to read it`);
  }
  if (r.hcs) {
    console.log(`HCS:      ${r.hcs.hashscan_topic} message ${r.hcs.sequence_number}`);
    if (r.hcs.hashscan_message) console.log(`          ${r.hcs.hashscan_message}`);
  }
  process.exit(0);
}
if (status.state === "REFUNDED") {
  console.log(`The report could not be built and the payment was refunded: ${status.refund?.hashscan ?? ""}`);
  process.exit(2);
}
console.log(`The order is in state ${status.state}${status.needs_review ? ` and needs a person to look (${status.needs_review})` : ""}.`);
console.log(`Check later: curl -H "x-order-secret: ${order.order_secret}" ${order.status_url}`);
process.exit(3);
