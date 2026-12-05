"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { formatTs, hashscanAccount, REPO_URL } from "@/lib/format";
import {
  HAPPY_PATH,
  ORDER_SECRET,
  REFUND_PATH,
  STEP_LABEL,
  payOrderCommand,
  countdown,
  exactAmount,
  hashscanUrl,
  isBeginning,
  network as readNetwork,
  obj,
  orderHref,
  payUrl,
  recallSecret,
  rememberSecret,
  reportHref,
  secretFromHash,
  stateInfo,
  str,
  type Json,
} from "@/lib/paid";
import { Code } from "./Code";
import { CopyButton } from "./CopyButton";
import { Ext } from "./Ext";
import { Info } from "./Info";
import { Units } from "./Units";
import { WalletPay } from "./WalletPay";
import { Tip, rememberPaidReport } from "./Tips";
import { WALLETCONNECT_PROJECT_ID } from "@/lib/wallet-config";

const POLL_QUOTED_MS = 4000;
const POLL_WORKING_MS = 2500;
const POLL_TROUBLE_MS = 8000;
/** After a quote runs out the agent marks it expired within a minute; stop asking after that. */
const EXPIRY_GRACE_MS = 90_000;

type Problem = "missing" | "unreachable" | null;

const CHANGED: Record<string, string> = {
  PAYING: "Payment seen",
  PAID: "Payment confirmed",
  DELIVERED: "Report delivered",
  REFUNDED: "Payment refunded",
};

/**
 * One order, followed from quote to report. The order secret is read from the part of the
 * address after "#" or from this tab's storage, and is sent only as the `x-order-secret`
 * header of the status request.
 */
export function OrderTracker({ id, hackStart }: { id: string; hackStart: string }) {
  /** undefined until the browser has been asked; null when it has none. */
  const [secret, setSecret] = useState<string | null | undefined>(undefined);
  const [order, setOrder] = useState<Json | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pasted, setPasted] = useState("");
  const [method, setMethod] = useState<"wallet" | "terminal" | "agent" | null>(null);
  const lastState = useRef<string | null>(null);

  // Find the secret, keep it in this tab, and keep it in the address so the page can be reopened.
  useEffect(() => {
    function read() {
      const found = secretFromHash(window.location.hash) ?? recallSecret(id);
      if (found) {
        rememberSecret(id, found);
        if (secretFromHash(window.location.hash) !== found) {
          window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#secret=${found}`);
        }
      }
      setSecret(found);
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [id]);

  // Ask the agent for the order's state until nothing more can happen to it.
  useEffect(() => {
    if (!secret) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function tick() {
      if (stopped) return;
      let delay = POLL_QUOTED_MS;
      // A hidden tab does not need fresh news; it catches up when it is shown again.
      if (!document.hidden) {
        try {
          const res = await fetch(`/orders/${id}`, {
            headers: { "x-order-secret": secret as string },
            cache: "no-store",
          });
          if (stopped) return;
          if (res.status === 404) {
            setProblem("missing");
            return;
          }
          const body = res.ok ? obj(await res.json()) : null;
          if (stopped) return;
          if (!body) {
            setProblem("unreachable");
            delay = POLL_TROUBLE_MS;
          } else {
            setOrder(body);
            setProblem(null);
            const state = str(body.state) ?? "";
            const expires = Date.parse(str(body.expires_at) ?? "");
            if (stateInfo(state).final) return;
            if (state === "QUOTED" && Number.isFinite(expires) && Date.now() > expires + EXPIRY_GRACE_MS) return;
            delay = state === "QUOTED" ? POLL_QUOTED_MS : POLL_WORKING_MS;
          }
        } catch {
          if (stopped) return;
          setProblem("unreachable");
          delay = POLL_TROUBLE_MS;
        }
      }
      timer = setTimeout(tick, delay);
    }

    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [id, secret]);

  const state = str(order?.state);
  const expiresMs = Date.parse(str(order?.expires_at) ?? "");
  const expired = state === "EXPIRED" || (state === "QUOTED" && Number.isFinite(expiresMs) && now >= expiresMs);
  const shown = expired ? "EXPIRED" : state;

  // The clock only runs while there is a quote to run out.
  useEffect(() => {
    if (state !== "QUOTED" || expired) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [state, expired]);

  // An order this browser followed to delivery ends the demo on its report page.
  useEffect(() => {
    const reportId = str(obj(order?.report)?.report_id);
    if (str(order?.state) === "DELIVERED" && reportId) rememberPaidReport(reportId);
  }, [order]);

  // A word when the order moves on, so a person looking elsewhere on the page notices.
  useEffect(() => {
    if (!state) return;
    const before = lastState.current;
    lastState.current = state;
    if (before && before !== state && CHANGED[state]) toast.success(CHANGED[state]);
  }, [state]);

  function paste(event: FormEvent) {
    event.preventDefault();
    const value = pasted.trim().replace(/^#?secret=/, "");
    if (!ORDER_SECRET.test(value)) {
      toast.error("That is not an order secret. It is 64 characters, 0 to 9 and a to f.");
      return;
    }
    window.history.replaceState(null, "", `${window.location.pathname}#secret=${value}`);
    rememberSecret(id, value);
    setProblem(null);
    setSecret(value);
  }

  if (secret === undefined || (secret && !order && !problem)) {
    return (
      <div className="card">
        <p className="loading">Reading the order…</p>
      </div>
    );
  }

  if (secret === null || (problem === "missing" && !order)) {
    return (
      <div className="card arrive">
        <h2>{secret === null ? "This page needs the order secret" : "No such order, or the secret does not match"}</h2>
        <p>
          An order can be read only with the secret that was given with its quote. It is the part of this
          page&rsquo;s address after <span className="mono">#secret=</span>, and it is also kept in the tab that
          asked for the quote. {secret === null ? "This address has none." : "The agent answers the same way for an order that does not exist and for a wrong secret."}
        </p>
        <form onSubmit={paste} className="field" style={{ marginTop: 12 }}>
          <label htmlFor="secret">Order secret</label>
          <input
            id="secret"
            className="input"
            style={{ maxWidth: "none", fontSize: 16 }}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="64 characters, 0-9 and a-f"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <div className="actions">
            <button type="submit" className="btn">
              Read the order
            </button>
            <Link className="btn quiet" href="/order">
              Ask for a new quote
            </Link>
          </div>
        </form>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="card arrive">
        <h2>The report service is not reachable right now</h2>
        <p>
          The order could not be read. Nothing is lost: the order and any payment are kept by the agent. This page
          keeps trying every few seconds.
        </p>
      </div>
    );
  }

  const net = readNetwork(order.network) ?? "testnet";
  const subject = str(order.subject) ?? "";
  const asset = str(order.asset);
  const priceRaw = str(order.price_raw);
  const price = asset && priceRaw ? exactAmount(net, asset, priceRaw) : null;
  const payTo = str(order.pay_to);
  const win = obj(order.window);
  const start = str(win?.start);
  const end = str(win?.end);
  const asked = str(order.visibility_requested) ?? "private";
  const decided = str(order.visibility);
  const flag = str(order.needs_review);
  const payment = obj(order.payment);
  const report = obj(order.report);
  const refund = obj(order.refund);
  const info = stateInfo(shown ?? "unknown");

  const refunding = shown === "REFUND_DUE" || shown === "REFUNDING" || shown === "REFUNDED";
  const path: readonly string[] = shown === "EXPIRED" ? ["QUOTED", "EXPIRED"] : refunding ? REFUND_PATH : HAPPY_PATH;
  const at = path.indexOf(shown ?? "");
  const waiting = shown === "QUOTED";
  const working = !info.final && !waiting;

  const reportId = str(report?.report_id);
  const reportVisibility = str(report?.visibility);
  const hcs = obj(report?.hcs);
  const purchaser = str(payment?.purchaser);
  const direct = payment?.direct_transfer;
  const refundRaw = str(refund?.amount_raw);

  const progress = (
    <ol className="steps" style={{ ["--steps" as string]: path.length }}>
      {path.map((step, i) => (
        <li key={step} data-step={at < 0 ? "todo" : i < at ? "done" : i === at ? "now" : "todo"} aria-current={i === at ? "step" : undefined}>
          <span className="n">{i < at || (i === at && info.final && shown !== "EXPIRED") ? "✓" : i + 1}</span>
          {STEP_LABEL[step] ?? step}
        </li>
      ))}
    </ol>
  );

  const windowText = isBeginning(start)
    ? `From the first transfer${end ? ` to ${formatTs(end)}` : ""}`
    : start && end
      ? `${formatTs(start)} to ${formatTs(end)}`
      : "unknown";

  const quoteCard = (
    <section className="card">
      <div className="card-head">
        <h2>Quote</h2>
        {waiting && Number.isFinite(expiresMs) && (
          <span className="clock">
            <span className="pulse" aria-hidden="true" />
            {countdown(expiresMs - now)} left
          </span>
        )}
      </div>
      <div className="rows">
        <div className="row">
          <span>Account</span>
          <Ext href={hashscanAccount(net, subject)}>{subject}</Ext>
        </div>
        <div className="row">
          <span>Window</span>
          <span className="plain">{windowText}</span>
        </div>
        <div className="row">
          <span>Visibility</span>
          <span className="plain">{decided ?? asked}</span>
        </div>
        <div className="row">
          <span>Pay to</span>
          {payTo ? <Ext href={hashscanAccount(net, payTo)}>{payTo}</Ext> : <span className="plain">unknown</span>}
        </div>
        <div className="row price-row">
          <span>Price</span>
          <span>
            <Units text={price} />
          </span>
        </div>
      </div>
      <p className="order-id">
        <span className="hash">{id}</span>
        <CopyButton value={id} done="Order id copied" className="btn quiet">
          Copy order id
        </CopyButton>
        <Info
          label="Keep this address"
          content={
            <>
              The part of this page&rsquo;s address after #secret= is your order secret. It stays in your browser and
              is sent only in a header. Anyone who has it can read this order and its report, so treat the address
              like a password.{" "}
              {asked === "public"
                ? "Asked to be public: it will be, if the account under review pays by a direct transfer it signs itself."
                : "Asked to be private: only someone with the order secret can read the report."}
            </>
          }
        />
      </p>
    </section>
  );

  const statusCard = (
    <section className="card" aria-live="polite">
      <div className="card-head">
        <h2>{info.label}</h2>
      </div>
      <p>
        {info.detail}
        {working ? " This page checks every few seconds; there is no need to reload it." : ""}
      </p>

      {/* The progress tip waits until there is progress to watch. */}
      {working ? (
        <Tip id="progress" block>
          {progress}
        </Tip>
      ) : (
        progress
      )}

      {problem === "unreachable" && <p className="note">The agent did not answer the last check. This page is still trying.</p>}

      {flag && (
        <p className="form-error">
          This order is waiting for a person to look at it (reason: {flag}). Nothing more will happen on its own.{" "}
          <a href={`${REPO_URL}/issues/new?title=${encodeURIComponent(`Order needs review: ${id}`)}`} target="_blank" rel="noreferrer">
            Tell us on GitHub
          </a>{" "}
          and quote the order id, never the secret.
        </p>
      )}

      {shown === "DELIVERED" && reportId && (
        <div className="result arrive">
          <div className="actions">
            <Tip id="report">
              <Link className="btn primary" href={reportHref(reportId, reportVisibility === "public" ? null : secret)}>
                Read the report →
              </Link>
            </Tip>
            <span className="note" style={{ margin: 0 }}>
              {reportVisibility === "public"
                ? "Public: anyone with the link can read it, and its hash is on HCS."
                : "Private: the link carries your order secret after the #. Share it only with people who should read the report."}
            </span>
          </div>
          <div className="rows">
            {asked === "public" && reportVisibility === "private" && (
              <div className="row">
                <span>Why it is private</span>
                <span className="plain">
                  {purchaser && purchaser !== subject
                    ? "The paying account is not the account under review."
                    : "The payment was not a direct transfer signed by the account under review."}
                </span>
              </div>
            )}
            {str(report?.sha256) && (
              <div className="row">
                <span>SHA-256</span>
                <span className="hash">{str(report?.sha256)}</span>
              </div>
            )}
            {hcs && (
              <div className="row">
                <span>HCS message</span>
                <Ext href={hashscanUrl(hcs.hashscan_message) ?? hashscanUrl(hcs.hashscan_topic)}>
                  {str(hcs.topic_id)} #{str(hcs.sequence_number)} ↗
                </Ext>
              </div>
            )}
          </div>
        </div>
      )}

      {shown === "EXPIRED" && (
        <div className="result arrive">
          <div className="actions">
            <Link className="btn primary" href={orderHref(subject, net)}>
              Ask for a new quote
            </Link>
          </div>
        </div>
      )}

      {(payment || refund) && (
        <div className="rows result">
          {payment && (
            <>
              <div className="row">
                <span>Paid by</span>
                {purchaser ? <Ext href={hashscanAccount(net, purchaser)}>{purchaser} ↗</Ext> : <span className="plain">not confirmed yet</span>}
              </div>
              <div className="row">
                <span>Payment</span>
                <Ext href={hashscanUrl(payment.hashscan)}>HashScan ↗</Ext>
              </div>
              {typeof direct === "boolean" && (
                <div className="row">
                  <span>Signed by the paying account</span>
                  <span className="plain">{direct ? "yes" : "no"}</span>
                </div>
              )}
              {decided && shown !== "DELIVERED" && (
                <div className="row">
                  <span>The report will be</span>
                  <span className="plain">{decided}</span>
                </div>
              )}
            </>
          )}
          {refund && (
            <div className="row">
              <span>Refund</span>
              <span>
                {refundRaw && asset ? `${exactAmount(net, asset, refundRaw)} · ` : ""}
                <Ext href={hashscanUrl(refund.hashscan)}>HashScan ↗</Ext>
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );

  const canWallet = Boolean(WALLETCONNECT_PROJECT_ID && asset && priceRaw && payTo && price);
  const tab = method ?? (canWallet ? "wallet" : "terminal");

  const payCard = (
    <section className="card pay-card">
      <div className="card-head">
        <h2>Pay with</h2>
        <Info label="Refunds" content="If the report is not ready 10 minutes after payment, the payment is sent back." />
      </div>
      <div className="seg-buttons" role="group" aria-label="Payment method">
        {(canWallet ? (["wallet", "terminal", "agent"] as const) : (["terminal", "agent"] as const)).map((m) => (
          <button key={m} type="button" aria-pressed={tab === m} onClick={() => setMethod(m)}>
            {m === "wallet" ? "Wallet" : m === "terminal" ? "Terminal" : "Agent"}
          </button>
        ))}
      </div>

      {tab === "wallet" && canWallet && (
        <>
          <Tip id="wallet" block>
            <WalletPay quote={{ orderId: id, network: net, asset: asset!, priceRaw: priceRaw!, payTo: payTo! }} subject={subject} price={price!} />
          </Tip>
          <p className="note">
            HashPack and other Hedera wallets ·{" "}
            <a href="https://portal.hedera.com/faucet" target="_blank" rel="noopener noreferrer">
              Free test HBAR ↗
            </a>
          </p>
        </>
      )}

      {tab === "terminal" && (
        <>
          <p>
            Clone <Ext href={REPO_URL}>the repository ↗</Ext>, run <span className="mono">pnpm install</span>, then
            this. The account id and key are read from the environment, used to sign one transfer, and never printed or
            sent anywhere.
          </p>
          <Code text={payOrderCommand(id, secret ?? null)} done="Command copied" />
          <p className="note">
            The command holds this order&rsquo;s secret, so treat it like a password. The paying account must have
            signed at least one transaction of its own before; the script checks and says so if it has not.
          </p>
        </>
      )}

      {tab === "agent" && (
        <>
          <p>
            This is the quote&rsquo;s pay address. It speaks x402 version 2 on Hedera: scheme{" "}
            <span className="mono">exact</span>, network <span className="mono">hedera:{net}</span>.
          </p>
          <Code text={payUrl(id)} done="Pay address copied" />
          <p>
            Asked without a payment, it answers <span className="mono">402</span> with the terms in a{" "}
            <span className="mono">PAYMENT-REQUIRED</span> header and in the body:
          </p>
          <Code
            text={[
              `curl -i -X POST ${payUrl(id)}`,
              "",
              "# HTTP/2 402",
              "# payment-required: <base64 JSON>",
              `# {"x402Version":2,"resource":{...},"accepts":[{"scheme":"exact",`,
              `#   "network":"hedera:${net}","asset":"${asset ?? "0.0.0"}","amount":"${priceRaw ?? ""}",`,
              `#   "payTo":"${payTo ?? ""}","maxTimeoutSeconds":180,"extra":{"feePayer":"..."}}]}`,
            ].join("\n")}
            done="Command copied"
          />
          <p className="note">
            An x402 client signs that transfer and sends the request again with a{" "}
            <span className="mono">PAYMENT-SIGNATURE</span> header. The answer is <span className="mono">202</span> with
            a status address.
          </p>
        </>
      )}

      <p className="waiting">
        <span className="pulse dark" aria-hidden="true" />
        Waiting for payment
      </p>
    </section>
  );

  return waiting ? (
    <div className="two pay-grid">
      {quoteCard}
      {payCard}
    </div>
  ) : (
    <div className="two pay-grid">
      {statusCard}
      {quoteCard}
    </div>
  );
}
