import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import type { Network } from "@fortune402/shared";
import { Ext } from "@/components/Ext";
import { Footer, Masthead, NetworkTabs } from "@/components/Shell";
import { QuestMark, Tip } from "@/components/Tips";
import { Units } from "@/components/Units";
import { agentGet } from "@/lib/agent-call";
import { parseNetwork } from "@/lib/data";
import { formatCount, formatShortTs, formatTs, hashscanAccount, hashscanTx, plural } from "@/lib/format";
import {
  GROUP_LABEL,
  GROUP_ORDER,
  arr,
  assetInfo,
  exactAmount,
  groupNet,
  hashscanTopic,
  hashscanUrl,
  int,
  isNegative,
  isZeroRaw,
  kindInfo,
  ledgerEntry,
  ledgerSummary,
  negated,
  obj,
  objs,
  plainKey,
  signedRaw,
  sortAssets,
  str,
  totalsByKind,
  type Json,
  type LedgerEntryView,
  type SummaryView,
} from "@/lib/paid";

export const dynamic = "force-dynamic";
// The agent sits behind a tunnel and may take a while to answer.
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "The agent’s books · Fortune 402",
  description: "Every entry in the Certified Public Agent's own ledger, with its HCS message and the reconciliation status.",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

/** "receipt" → "Receipt": an entry's kind as a chip. */
const entryLabel = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);

const cpaHref = (network: Network) => (network === "testnet" ? "/cpa" : `/cpa?network=${network}`);

/** The agent's status word, in plain words. `tone` picks the chip colour. */
const STATUS: Record<string, { label: string; tone: string }> = {
  // The same words and colours as the Reconciled tile at the top of the page.
  ok: { label: "Reconciled", tone: "green" },
  mismatch: { label: "Difference", tone: "amber" },
  not_run: { label: "Not run", tone: "" },
};

const RECONCILIATION: Record<string, string> = {
  not_run: "Not run. The entries below have not been compared with the account's balance on the mirror node.",
  ok: "The entries add up to the account's balance change on the mirror node.",
  mismatch: "The entries do not add up to the account's balance change on the mirror node.",
};

const MATCHES = "The entries add up to the account's balance on the mirror node at the cutoff.";
const NOT_RUN = "The entries have not been compared with the account's balance on the mirror node yet.";

/** What the reconciliation found, in one sentence, from the figures the agent sent with its status. */
function statusSentence(status: string | null, differs: boolean, hasRows: boolean, unexplained: number): string {
  if (!status) return "The agent did not report a reconciliation status.";
  const tone = STATUS[status]?.tone;
  if (tone === "green") return MATCHES;
  if (tone === "amber") {
    const later = `${plural(unexplained, "transfer", "transfers")} out of the account ${unexplained === 1 ? "is" : "are"} not explained by any entry`;
    if (hasRows && !differs && unexplained > 0) {
      return `The entries add up to the account's balance at the cutoff, but ${later}. The books are not complete until ${unexplained === 1 ? "it is" : "they are"} booked.`;
    }
    if (unexplained > 0) return `The entries do not account for everything that moved through the account: ${later}.`;
    return "The entries do not add up to the account's balance on the mirror node at the cutoff.";
  }
  if (status === "not_run") return NOT_RUN;
  return "The agent reports a status this page has no wording for. It is shown as it came.";
}

/** "2026-12-05T11:40:18.368Z" to "2026-12-05 11:40 UTC". Anything else is shown as it came. */
function isoText(value: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*Z$/.test(value) ? `${value.slice(0, 10)} ${value.slice(11, 16)} UTC` : value;
}

/** The host of an address, as text. The address itself never becomes a link. */
function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname || null;
  } catch {
    return null;
  }
}

const RECONCILIATION_KEYS = [
  "status",
  "detail",
  "cutoff",
  "per_asset",
  "checked_at",
  "balance_source",
  "scanned_through",
  "pending_fees",
  "unexplained",
  "unobserved_entries",
];

/** One value of a field this page has no wording for: an amount, a time, or the value as text. */
function plainValue(net: Network, key: string, value: unknown, asset: string | null): string {
  if (value === null || value === undefined) return "none";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return Number.isSafeInteger(value) ? formatCount(value) : String(value);
  if (typeof value !== "string") return "";
  if (key === "asset") return assetInfo(net, value).symbol;
  if (/_raw$/.test(key) && asset) return exactAmount(net, asset, value) ?? value;
  if (/^\d{9,12}\.\d{9}$/.test(value)) return formatTs(value);
  return value;
}

const isScalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);

/**
 * Fields the agent adds that this page was not written for. They are shown as they came,
 * as text: a name and a value, and a small table for a list of records.
 */
function Extras({ net, data, skip }: { net: Network; data: Json; skip: readonly string[] }) {
  const keys = Object.keys(data).filter((k) => !skip.includes(k));
  const scalars = keys.filter((k) => isScalar(data[k]));
  const lists = keys.filter((k) => arr(data[k]).some((row) => obj(row)));
  const asset = str(data.asset);
  if (scalars.length === 0 && lists.length === 0) return null;
  return (
    <>
      {scalars.length > 0 && (
        <dl className="kv">
          {scalars.map((k) => (
            <Fragment key={k}>
              <dt>{plainKey(k.replace(/_raw$/, ""))}</dt>
              <dd className="plain">{plainValue(net, k, data[k], asset)}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {lists.map((k) => {
        const rows = objs(data[k]);
        const cols = [...new Set(rows.flatMap((row) => Object.keys(row).filter((c) => isScalar(row[c]))))];
        return (
          <div className="table-wrap" key={k} style={{ marginTop: 10 }}>
            <table className="ledger">
              <thead>
                <tr>
                  {cols.map((c, i) => (
                    <th key={c} className={i === 0 ? "l" : undefined}>
                      {plainKey(c.replace(/_raw$/, ""))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={r}>
                    {cols.map((c, i) => (
                      <td key={c} className={i === 0 ? "l" : undefined}>
                        {plainValue(net, c, row[c], str(row.asset))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </>
  );
}

/** A signed figure per asset: "+2.00 HBAR" for money in, "−0.01 HBAR" for money out. */
function Signed({ net, raw, sign }: { net: Network; raw: Record<string, string>; sign: 1 | -1 | 0 }) {
  const assets = sortAssets(Object.keys(raw));
  if (assets.length === 0) return <span className="dim">none</span>;
  return (
    <>
      {assets.map((asset) => {
        const text = exactAmount(net, asset, raw[asset]!) ?? raw[asset]!;
        const zero = !/[1-9]/.test(raw[asset]!);
        return (
          <span className="line" key={asset}>
            {zero || sign === 0 ? "" : sign > 0 ? "+" : "−"}
            <Units text={text} />
          </span>
        );
      })}
    </>
  );
}

/** One figure: "2.00 HBAR", or "−0.96 HBAR" when `out` says it is money that left. */
function Figure({ net, asset, raw, out }: { net: Network; asset: string; raw: string; out?: boolean }) {
  return <Units text={exactAmount(net, asset, out ? negated(raw) : raw) ?? raw} />;
}

/** One asset's profit and loss: what was earned from outsiders first, then what was set aside, the costs, and the net. */
function ProfitAndLoss({ net, s, pendingCount }: { net: Network; s: SummaryView; pendingCount: number | null }) {
  const { symbol } = assetInfo(net, s.asset);
  const pending = s.pendingFees !== null && !isZeroRaw(s.pendingFees) ? s.pendingFees : null;
  const notRevenue = s.capital !== null || s.unsolicited !== null || s.draws !== null;
  return (
    <section className="card pnl">
      <div>
        <h2>Profit and loss, in {symbol}</h2>
        <div className="pnl-lead">
          <span className="eyebrow">Revenue from outside payers</span>
          <strong className={s.externalRevenue !== null && !isZeroRaw(s.externalRevenue) ? "pnl-big pos" : "pnl-big"}>
            {s.externalRevenue !== null ? <Figure net={net} asset={s.asset} raw={s.externalRevenue} /> : "not reported"}
          </strong>
          <span className="sub">
            Fees paid by accounts the operators do not control, less any refunds to them. The only revenue the net
            below counts.
          </span>
        </div>
        <dl className="kv figures">
          {s.relatedRevenue !== null && (
            <>
              <dt>
                Related-party or self-test revenue
                <span className="sub">
                  Paid by the operators&rsquo; own accounts and tests. Set aside, as the board does for every account.
                </span>
              </dt>
              <dd className={isZeroRaw(s.relatedRevenue) ? "dim" : "neg"}>
                <Figure net={net} asset={s.asset} raw={s.relatedRevenue} />
              </dd>
            </>
          )}
          {s.refunds !== null && (
            <>
              <dt>
                Refunds sent back
                <span className="sub">Already taken off the two revenue lines above.</span>
              </dt>
              <dd className={isZeroRaw(s.refunds) ? "dim" : undefined}>
                <Figure net={net} asset={s.asset} raw={s.refunds} />
              </dd>
            </>
          )}
        </dl>
        {(s.fees !== null || s.inputs !== null || s.offledgerCosts !== null) && (
          <>
            <h3 className="sub-head">Costs</h3>
            <dl className="kv figures">
              {s.fees !== null && (
                <>
                  <dt>Network fees</dt>
                  <dd className={isZeroRaw(s.fees) ? "dim" : undefined}>
                    <Figure net={net} asset={s.asset} raw={s.fees} out />
                  </dd>
                </>
              )}
              {s.inputs !== null && (
                <>
                  <dt>Inputs the agent bought</dt>
                  <dd className={isZeroRaw(s.inputs) ? "dim" : undefined}>
                    <Figure net={net} asset={s.asset} raw={s.inputs} out />
                  </dd>
                </>
              )}
              {s.offledgerCosts !== null && !isZeroRaw(s.offledgerCosts) && (
                <>
                  <dt>
                    Costs billed elsewhere
                    <span className="sub">Such as inference or hosting. They never moved the account&rsquo;s balance.</span>
                  </dt>
                  <dd>
                    <Figure net={net} asset={s.asset} raw={s.offledgerCosts} out />
                  </dd>
                </>
              )}
            </dl>
            {pending && (
              <p className="note">
                Not in the costs yet: <Figure net={net} asset={s.asset} raw={pending} /> of network fees
                {pendingCount !== null ? ` on ${plural(pendingCount, "transaction", "transactions")}` : ""}, paid but
                not booked. They join the books with the next fees entry and will lower the net by that much.
              </p>
            )}
          </>
        )}
        {s.externalNet !== null && (
          <div className={isNegative(s.externalNet) ? "pnl-net neg" : "pnl-net"}>
            <span>
              Net from outside payers
              <span className="sub">Outside revenue less costs. Related-party revenue is left out.</span>
            </span>
            <strong>
              <Figure net={net} asset={s.asset} raw={s.externalNet} />
            </strong>
          </div>
        )}
      </div>
      {notRevenue && (
        <div className="pnl-side">
          <h3>Not revenue</h3>
          <p>Money that moved through the account without being earned or spent. None of it is in the profit and loss.</p>
          <dl className="kv figures">
            {s.capital !== null && (
              <>
                <dt>
                  Capital
                  <span className="sub">Put in by the operators to start the account.</span>
                </dt>
                <dd className={isZeroRaw(s.capital) ? "dim" : undefined}>
                  <Figure net={net} asset={s.asset} raw={s.capital} />
                </dd>
              </>
            )}
            {s.unsolicited !== null && (
              <>
                <dt>
                  Unsolicited transfers
                  <span className="sub">Sent to the account, but paying for no order.</span>
                </dt>
                <dd className={isZeroRaw(s.unsolicited) ? "dim" : undefined}>
                  <Figure net={net} asset={s.asset} raw={s.unsolicited} />
                </dd>
              </>
            )}
            {s.draws !== null && (
              <>
                <dt>
                  Owner draws
                  <span className="sub">Taken out of the account by its owner.</span>
                </dt>
                <dd className={isZeroRaw(s.draws) ? "dim" : undefined}>
                  <Figure net={net} asset={s.asset} raw={s.draws} out />
                </dd>
              </>
            )}
          </dl>
        </div>
      )}
    </section>
  );
}

function EntryTime({ net, ts, href }: { net: Network; ts: string | null; href?: string | null }) {
  if (!ts) return <>unknown</>;
  return <Ext href={href ?? hashscanTx(net, ts)}>{formatShortTs(ts)}</Ext>;
}

export default async function CpaPage({ searchParams }: { searchParams: Search }) {
  const asked = parseNetwork((await searchParams).network);
  // Both questions go to the agent at once. With no network asked for, testnet is the guess;
  // it is asked again only if the agent turns out not to serve testnet.
  const guess: Network = asked ?? "testnet";
  const [health, guessed] = await Promise.all([agentGet("/health"), agentGet("/ledger", `?network=${guess}`)]);
  const served = Object.keys(obj(health.body?.networks) ?? {}).flatMap((n) => parseNetwork(n) ?? []);
  const network: Network = asked ?? (served.length > 0 && !served.includes("testnet") ? served[0]! : "testnet");
  const ledger = network === guess ? guessed : await agentGet("/ledger", `?network=${network}`);

  const unreachable = ledger.status >= 500 || (ledger.status !== 200 && ledger.status !== 400) || ledger.body === null;
  const notServed = !unreachable && ledger.status === 400;
  const book = !unreachable && !notServed ? ledger.body : null;

  const net = obj(obj(health.body?.networks)?.[network]);
  const account = str(book?.account) ?? str(net?.account);
  const entries = arr(book?.entries).flatMap((e) => ledgerEntry(e) ?? []);
  const totals = totalsByKind(entries);
  const assets = sortAssets(entries.flatMap((e) => (e.asset ? [e.asset] : [])));
  const reconciliation = obj(book?.reconciliation);
  const status = str(reconciliation?.status);
  const booked = objs(book?.totals);
  const summaries = objs(book?.summary).flatMap((row) => ledgerSummary(row) ?? []);
  const perAsset = objs(reconciliation?.per_asset);
  const nonZero = (value: unknown) => signedRaw(value) !== null && !isZeroRaw(signedRaw(value));
  const differs = perAsset.some((row) => nonZero(row.difference_raw));
  const unexplained = objs(reconciliation?.unexplained);
  const unobserved = arr(reconciliation?.unobserved_entries).flatMap((n) => int(n) ?? []);
  const pendingFees = obj(reconciliation?.pending_fees);
  const pendingAsset = str(pendingFees?.asset);
  const pendingRaw = signedRaw(pendingFees?.amount_raw);
  const pendingCount = int(pendingFees?.transactions);
  const cutoff = str(reconciliation?.cutoff);
  const balanceHost = hostOf(str(reconciliation?.balance_source) ?? "");
  const unpublished = int(book?.unpublished);
  const topic = entries.find((e) => e.hcs?.topic)?.hcs?.topic ?? null;
  const priceAsset = str(net?.asset);
  const receivedRaw = totals.find((t) => t.kind === "receipt")?.raw ?? null;
  const refundedRaw = totals.find((t) => t.kind === "refund")?.raw ?? null;
  const payerCount = new Set(entries.filter((e) => e.kind === "receipt" && e.counterparty).map((e) => e.counterparty)).size;
  const reconciledChip =
    status === "ok"
      ? { label: "Reconciled", tone: "green" }
      : status === "mismatch"
        ? { label: "Difference", tone: "amber" }
        : status === "not_run"
          ? { label: "Not run", tone: "plain" }
          : { label: "Not reported", tone: "plain" };

  return (
    <div className="wrap">
      <Masthead
        title="The agent’s books"
        aside={
          <span className="books-account">
            {account && (
              <>
                <span className="mono">{account}</span>
                <Ext href={hashscanUrl(book?.account_hashscan) ?? hashscanAccount(network, account)} className="quiet">
                  HashScan ↗
                </Ext>
              </>
            )}
            <NetworkTabs current={network} href={cpaHref} />
          </span>
        }
      >
        Every fee the agent received and every refund it sent, each one a message on HCS
      </Masthead>

      <QuestMark done="books" />
      <main>
        {unreachable ? (
          <div className="card empty">
            <h2>The agent is not reachable right now</h2>
            <p>
              The books are read from the agent when this page loads, and it did not answer. No figures are shown
              in their place. The entries already published are still on HCS; reload this page in a minute.
            </p>
          </div>
        ) : notServed ? (
          <div className="card empty">
            <h2>The agent does not serve Hedera {network}</h2>
            <p>
              It has no account, receipts or ledger on this network, so there are no books to show.
              {served.length > 0 ? ` It serves Hedera ${served.join(" and Hedera ")}.` : ""}
            </p>
          </div>
        ) : (
          <>
            <Tip id="books" block>
              <div className="tiles">
                <div className="tile">
                  <span className="lab">Received</span>
                  <span className="tile-num">
                    {receivedRaw ? <Signed net={network} raw={receivedRaw} sign={0} /> : "0"}
                  </span>
                </div>
                <div className="tile">
                  <span className="lab">Payers</span>
                  <span className="tile-num">{formatCount(payerCount)}</span>
                </div>
                <div className="tile">
                  <span className="lab">Refunded</span>
                  <span className="tile-num">
                    {refundedRaw ? <Signed net={network} raw={refundedRaw} sign={0} /> : "0"}
                  </span>
                </div>
                <div className="tile">
                  <span className="lab">Reconciled</span>
                  <span>
                    <span className={`chip ${reconciledChip.tone}`} title={status ? RECONCILIATION[status] : undefined}>
                      {reconciledChip.label}
                    </span>
                  </span>
                </div>
              </div>
            </Tip>

            {summaries.map((s) => (
              <ProfitAndLoss key={s.asset} net={network} s={s} pendingCount={s.asset === pendingAsset ? pendingCount : null} />
            ))}
            {summaries.length > 0 && (
              <p className="note below-card">
                Summed by the agent from the entries further down this page. Testnet funds are free, so no dollar
                figure is given.
              </p>
            )}

            <h2 className="section">Entries</h2>
            {entries.length === 0 ? (
              <div className="card">
                <p>
                  No entries yet. The first report sold on Hedera {network} will be entry 1, and it will appear here
                  with its HCS message.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="ledger stack">
                  <thead>
                    <tr>
                      <th className="l">When</th>
                      <th className="l">Entry</th>
                      <th className="l">Account</th>
                      <th>Amount</th>
                      <th>Proof</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((e: LedgerEntryView, i) => {
                      const info = kindInfo(e.kind);
                      const tone = e.kind === "receipt" ? "green" : "";
                      return (
                        <tr key={`${e.n}-${i}`}>
                          <td className="l head when">
                            <EntryTime net={network} ts={e.ts} href={e.hashscan} />
                            {e.since && <span className="sub-line">from {formatShortTs(e.since)}</span>}
                            <span className="narrow-only" style={{ float: "right" }}>
                              <span className={`chip ${tone}`}>{entryLabel(info.label)}</span>
                            </span>
                          </td>
                          <td className="l skip">
                            <span className={`chip ${tone}`} title={info.detail}>
                              {entryLabel(info.label)}
                            </span>
                            {e.n !== null && <span className="entry-n">#{formatCount(e.n)}</span>}
                          </td>
                          <td className="l mono" data-label="Account">
                            <span>
                              {e.counterparty ? <Ext href={hashscanAccount(network, e.counterparty)}>{e.counterparty}</Ext> : <span className="dim">none</span>}
                              {e.relatedParty === true && (
                                <span className="line tag-line">
                                  <span
                                    className="chip red"
                                    title="Related-party or self-test: this account is one of the operators' own. Revenue from it is set aside."
                                  >
                                    Related party
                                  </span>
                                </span>
                              )}
                            </span>
                          </td>
                          <td data-label="Amount">
                            <span>
                              {e.asset && e.amountRaw ? (
                                <Signed net={network} raw={{ [e.asset]: e.amountRaw }} sign={info.sign} />
                              ) : (
                                "unknown"
                              )}
                            </span>
                          </td>
                          <td data-label="Proof">
                            {e.hcs?.consensusTs ? (
                              <Ext href={hashscanTx(network, e.hcs.consensusTs)} className="quiet">
                                HashScan ↗
                              </Ext>
                            ) : e.hcs?.topic ? (
                              <Ext href={hashscanTopic(network, e.hcs.topic)} className="quiet">
                                HashScan ↗
                              </Ext>
                            ) : (
                              <span className="dim">not published yet</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="note">
              {plural(entries.length, "entry", "entries")}. The time links to the payment, refund or cutoff the entry
              refers to; HashScan opens the HCS message that published it.
              {entries.some((e) => e.relatedParty === true)
                ? " A Related party chip marks an entry whose counterparty is one of the operators' own accounts; its revenue is set aside in the profit and loss above."
                : ""}
            </p>

            <h2 className="section">Details</h2>
            <div className="two">
              <section className="card">
                <h2>The account</h2>
                <dl className="kv">
                  <dt>CPA account</dt>
                  <dd>{account ? <Ext href={hashscanUrl(book?.account_hashscan) ?? hashscanAccount(network, account)}>{account} ↗</Ext> : "unknown"}</dd>
                  <dt>Network</dt>
                  <dd>Hedera {network}</dd>
                  {priceAsset && str(net?.price_raw) && (
                    <>
                      <dt>Price of a review report</dt>
                      <dd>
                        <Units text={exactAmount(network, priceAsset, str(net?.price_raw)!)} />
                      </dd>
                    </>
                  )}
                  {priceAsset && str(net?.lookup_price_raw) && (
                    <>
                      <dt>Price of an account lookup</dt>
                      <dd>
                        <Units text={exactAmount(network, priceAsset, str(net?.lookup_price_raw)!)} />
                      </dd>
                    </>
                  )}
                  <dt>Entries in the books</dt>
                  <dd>{formatCount(entries.length)}</dd>
                  <dt>Published on HCS</dt>
                  <dd>
                    {unpublished === null
                      ? "unknown"
                      : unpublished === 0
                        ? entries.length === 0
                          ? "nothing to publish"
                          : "all of them"
                        : `${formatCount(entries.length - unpublished)} of ${formatCount(entries.length)}`}
                  </dd>
                  {topic && (
                    <>
                      <dt>Ledger topic on HCS</dt>
                      <dd>
                        <Ext href={hashscanTopic(network, topic)}>{topic} ↗</Ext>
                      </dd>
                    </>
                  )}
                  {net && (
                    <>
                      <dt>Orders waiting for payment</dt>
                      <dd>{formatCount(int(net.unpaid_orders) ?? 0)}</dd>
                      <dt>Reports queued</dt>
                      <dd>{formatCount(int(net.queued_jobs) ?? 0)}</dd>
                      <dt>Refunds in progress</dt>
                      <dd>{formatCount(int(net.refunds_in_progress) ?? 0)}</dd>
                      <dt>Orders waiting for a person</dt>
                      <dd>{formatCount(int(net.needs_review) ?? 0)}</dd>
                    </>
                  )}
                  {str(health.body?.signer) && (
                    <>
                      <dt>Signer</dt>
                      <dd>{str(health.body?.signer)}</dd>
                    </>
                  )}
                </dl>
                <p className="note">
                  {str(net?.watermark) ? `The agent has read the ledger through ${formatTs(str(net?.watermark)!)}. ` : ""}
                  Rules v{str(health.body?.rule_version) ?? "?"}. The agent holds no keys; a separate signer does,
                  and it will only publish, refund, and pay listed providers.
                </p>
              </section>

              <section className="card">
                <h2>Reconciliation</h2>
                <dl className="kv">
                  <dt>Do the books match the account?</dt>
                  <dd>
                    {status ? (
                      <span className={`chip ${STATUS[status]?.tone ?? ""}`}>{STATUS[status]?.label ?? status}</span>
                    ) : (
                      "not reported"
                    )}
                  </dd>
                </dl>
                <p>{statusSentence(status, differs, perAsset.length > 0, unexplained.length)}</p>
                {str(reconciliation?.detail) && (
                  <p className="dim">The agent&rsquo;s own note: {str(reconciliation?.detail)!.replace(/`/g, "")}</p>
                )}
                {(cutoff || str(reconciliation?.checked_at) || str(reconciliation?.scanned_through) || balanceHost) && (
                  <dl className="kv">
                    {cutoff && (
                      <>
                        <dt>
                          Cutoff
                          <span className="sub">the consensus time the balance was read at</span>
                        </dt>
                        <dd className="plain">{formatTs(cutoff)}</dd>
                      </>
                    )}
                    {str(reconciliation?.checked_at) && (
                      <>
                        <dt>Checked</dt>
                        <dd className="plain">{isoText(str(reconciliation?.checked_at)!)}</dd>
                      </>
                    )}
                    {str(reconciliation?.scanned_through) && (
                      <>
                        <dt>Account&rsquo;s transfers read through</dt>
                        <dd className="plain">{formatTs(str(reconciliation?.scanned_through)!)}</dd>
                      </>
                    )}
                    {balanceHost && (
                      <>
                        <dt>Balance read from</dt>
                        <dd className="plain">{balanceHost}</dd>
                      </>
                    )}
                  </dl>
                )}
                {perAsset.map((row, i) => {
                  const asset = str(row.asset);
                  const fig = (key: string) => {
                    const raw = signedRaw(row[key]);
                    return <Units text={asset && raw ? (exactAmount(network, asset, raw) ?? raw) : null} />;
                  };
                  const off = nonZero(row.difference_raw);
                  return (
                    <Fragment key={`${asset}-${i}`}>
                      <h3 className="sub-head">{asset ? assetInfo(network, asset).symbol : "Unknown asset"} at the cutoff</h3>
                      <dl className="kv">
                        <dt>
                          Booked
                          <span className="sub">what the entries say the account should hold</span>
                        </dt>
                        <dd>{fig("booked_raw")}</dd>
                        <dt>
                          Balance
                          <span className="sub">what the mirror node says it held</span>
                        </dt>
                        <dd>{fig("balance_raw")}</dd>
                        <dt>Difference</dt>
                        <dd className={off ? "neg" : undefined}>{fig("difference_raw")}</dd>
                      </dl>
                      <Extras net={network} data={row} skip={["asset", "booked_raw", "balance_raw", "difference_raw"]} />
                    </Fragment>
                  );
                })}
                {pendingAsset && pendingRaw && !isZeroRaw(pendingRaw) && (
                  <dl className="kv">
                    <dt>
                      Network fees paid since, not booked yet
                      <span className="sub">
                        {pendingCount !== null ? `${plural(pendingCount, "transaction", "transactions")}; ` : ""}they join
                        the books with the next fees entry
                      </span>
                    </dt>
                    <dd>
                      <Units text={exactAmount(network, pendingAsset, pendingRaw) ?? pendingRaw} />
                    </dd>
                  </dl>
                )}
                {unobserved.length > 0 && (
                  <p>
                    {unobserved.length === 1 ? "Entry" : "Entries"} {unobserved.map((n) => formatCount(n)).join(", ")}{" "}
                    {unobserved.length === 1 ? "is" : "are"} booked, but the transfer behind{" "}
                    {unobserved.length === 1 ? "it" : "them"} has not been seen on the mirror node.
                  </p>
                )}
                {unexplained.length > 0 && (
                  <>
                    <h3 className="sub-head">Debits the books cannot explain yet</h3>
                    <p>
                      {plural(unexplained.length, "transfer", "transfers")} out of the account that{" "}
                      {unexplained.length === 1 ? "matches" : "match"} no entry. {unexplained.length === 1 ? "It is" : "They are"}{" "}
                      listed here until {unexplained.length === 1 ? "it is" : "they are"} booked or explained.
                    </p>
                    <ul className="unexplained">
                      {unexplained.map((u, i) => {
                        const asset = str(u.asset);
                        const raw = signedRaw(u.amount_raw);
                        const ts = str(u.consensus_ts);
                        const to = str(u.counterparty);
                        const link = hashscanUrl(u.hashscan) ?? (ts ? hashscanTx(network, ts) : null);
                        return (
                          <li key={`${ts}-${i}`}>
                            <span className="what">
                              <strong className="neg">
                                <Units text={asset && raw ? (exactAmount(network, asset, negated(raw)) ?? raw) : null} />
                              </strong>
                              {to && (
                                <span>
                                  to <Ext href={hashscanAccount(network, to)}>{to}</Ext>
                                </span>
                              )}
                              <span className="when">{ts ? formatTs(ts) : "time unknown"}</span>
                              {link && <Ext href={link}>HashScan ↗</Ext>}
                            </span>
                            {str(u.reason) && <span className="why">Why it is here: {str(u.reason)}.</span>}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
                {reconciliation && <Extras net={network} data={reconciliation} skip={RECONCILIATION_KEYS} />}
                {perAsset.length === 0 && booked.length > 0 && (
                  <>
                    <h3 className="sub-head">Booked, per asset</h3>
                    {booked.map((t, i) => {
                      const asset = str(t.asset);
                      const raw = str(t.booked_raw);
                      return (
                        <Fragment key={`${asset}-${i}`}>
                          <dl className="kv">
                            <dt>
                              {asset ? assetInfo(network, asset).symbol : "Unknown asset"}: net of the on-ledger entries
                              <span className="sub">what the account&rsquo;s balance should have moved by</span>
                            </dt>
                            <dd>
                              <Units text={asset && raw ? (exactAmount(network, asset, raw) ?? raw) : null} />
                            </dd>
                          </dl>
                          <Extras net={network} data={t} skip={["asset", "booked_raw"]} />
                        </Fragment>
                      );
                    })}
                  </>
                )}
                <p className="note">
                  Reconciliation is per asset at a fixed consensus time: the on-ledger entries must equal the
                  account&rsquo;s balance change on the mirror node. A difference is shown here, not hidden.
                </p>
              </section>
            </div>

            <h2 className="section">Kinds of entry, and their totals</h2>
            {entries.length === 0 ? (
              <div className="card">
                <p>No entries yet, so there is nothing to total.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="ledger">
                  <thead>
                    <tr>
                      <th className="l">Kind</th>
                      <th>Entries</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {GROUP_ORDER.filter((g) => totals.some((t) => t.info.group === g) || g === "revenue" || g === "costs" || g === "capital").map((group) => {
                      const rows = totals.filter((t) => t.info.group === group);
                      const net0 = Object.fromEntries(assets.map((a) => [a, groupNet(totals, group, a)]));
                      return (
                        <Fragment key={group}>
                          <tr className="group-head">
                            <td colSpan={3}>{GROUP_LABEL[group]}</td>
                          </tr>
                          {rows.length === 0 && (
                            <tr>
                              <td className="l dim wrap-ok" colSpan={3}>
                                {group === "capital"
                                  ? "No capital entry is booked yet. The seed the operators put in is not in these books until it is."
                                  : group === "costs"
                                    ? "No cost is booked yet. Network fees and inputs are not in these books until they are."
                                    : "Nothing booked."}
                              </td>
                            </tr>
                          )}
                          {rows.map((t) => (
                            <tr key={t.kind}>
                              <td className="l kind-cell wrap-ok">
                                <span className="chip">{entryLabel(t.info.label)}</span>
                                <span className="sub-line">{t.info.detail}</span>
                              </td>
                              <td>{formatCount(t.count)}</td>
                              <td className={group === "revenue" && t.info.sign > 0 ? "pos" : undefined}>
                                <Signed net={network} raw={t.raw} sign={t.info.sign} />
                              </td>
                            </tr>
                          ))}
                          {rows.length > 1 && group !== "off_ledger" && group !== "other" && (
                            <tr className="sum">
                              <td className="l" colSpan={2}>
                                {GROUP_LABEL[group]}, net
                              </td>
                              <td>
                                {assets.map((a) => (
                                  <span className="line" key={a}>
                                    <Units text={exactAmount(network, a, net0[a]!)} />
                                  </span>
                                ))}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="note">
              Summed on this page from the entries below, per kind. An amount is always positive in an entry; the
              kind says which way the money moved. Testnet funds are free, so no dollar figure is given.
            </p>

          </>
        )}
      </main>

      <Footer>
        <p>
          Limits of this page: it shows what the agent has booked, summed here per kind. Costs that never touched
          the account, such as inference or hosting, are listed once booked and are left out of the reconciliation.
          Until the reconciliation has run, the books are not a checked account of the balance.
        </p>
      </Footer>
    </div>
  );
}
