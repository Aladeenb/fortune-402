import Link from "next/link";
import { Fragment } from "react";
import { verifyReport } from "@fortune402/books";
import type { Link as HardLink, Network, Report } from "@fortune402/shared";
import { formatCount, formatShortTs, formatTs, hashscanAccount, hashscanTx, moneyParts, plural } from "@/lib/format";
import { graphFromReport } from "@/lib/graph-input";
import { CLUSTER_NOTE, linkLabel, linkSentence } from "@/lib/labels";
import {
  PUBLIC_SITE,
  arr,
  exactAmount,
  hashscanTopic,
  hashscanUrl,
  int,
  isBeginning,
  isCut,
  network as readNetwork,
  obj,
  objs,
  orderHref,
  rawTotals,
  sortAssets,
  str,
  strs,
  type Json,
} from "@/lib/paid";
import { AmountText } from "./Amount";
import { HashActions } from "./CheckHash";
import { EvidenceGraph } from "./EvidenceGraph";
import { Ext } from "./Ext";
import { Info, InfoGroup } from "./Info";
import { Units } from "./Units";
import { Tip } from "./Tips";

/** Longer payer lists are cut here; the page says so under the table and the JSON has them all. */
const COUNTERPARTY_LIMIT = 200;

const CATEGORIES: { key: string; label: string; tone?: "pos" | "neg"; needsRecords?: boolean; optional?: boolean }[] = [
  { key: "service_receipts", label: "Revenue", tone: "pos" },
  { key: "related_party", label: "Set aside", tone: "neg" },
  { key: "inputs", label: "Paid out" },
  { key: "network_fees", label: "Fees", needsRecords: true },
  { key: "unclassified_in", label: "Other money in", needsRecords: true, optional: true },
  { key: "unclassified_out", label: "Other money out", needsRecords: true, optional: true },
];

const INDICATOR_TEXT: Record<string, string> = {
  R2: "A payer with no other counterparty in the data, which first paid within an hour of being created.",
  R3: "Ten or more payments from one payer at near-constant intervals or in a repeating burst.",
  R4: "The account sent the payer at least half of what the payer paid it, inside the window.",
  R5: "One payer supplies 80% or more of the payments.",
  R6: "Payers that trace back to one creating account.",
};

function isZeroTotals(raw: Record<string, string>): boolean {
  return !Object.values(raw).some((v) => /[1-9]/.test(v));
}

/** A total as the board shows it, with the uncut figure beneath when two decimals hide part of it. */
function Figure({ net, raw }: { net: Network; raw: Record<string, string> }) {
  const cut = sortAssets(Object.keys(raw)).filter((asset) => isCut(net, asset, raw[asset]!));
  return (
    <>
      <AmountText parts={moneyParts(net, { raw, usd: null })} />
      {cut.map((asset) => (
        <span className="sub" key={asset}>
          exactly <Units text={exactAmount(net, asset, raw[asset]!)} />
        </span>
      ))}
    </>
  );
}

function toHardLink(net: Network, subject: string, value: unknown): HardLink | null {
  const l = obj(value);
  const payer = str(l?.payer);
  const rule = str(l?.rule);
  const evidenceTs = str(l?.evidence_ts);
  if (!l || !payer || !rule || !evidenceTs) return null;
  const path = arr(l.path).flatMap((step) => {
    const s = obj(step);
    const account = str(s?.account);
    const creator = str(s?.creator);
    const createdTs = str(s?.createdTs);
    return account && creator && createdTs ? [{ account, creator, createdTs }] : [];
  });
  return {
    network: net,
    seller: subject,
    payer,
    rule: rule as HardLink["rule"],
    kind: l.kind === "related" ? "related" : "inconclusive",
    evidenceTs,
    ruleVersion: "",
    ...(path.length > 0 ? { path } : {}),
    ...(str(l.shared_ancestor) ? { sharedAncestor: str(l.shared_ancestor)! } : {}),
  };
}

/** True, false, or null when the hash cannot be recomputed from what was served. */
function hashMatches(report: Json): boolean | null {
  try {
    return verifyReport(report as unknown as Report);
  } catch {
    return null;
  }
}

interface Props {
  report: Json;
  /** "public" or "private", as the agent says. */
  visibility: string | null;
  /** Where the report's hash was published, when it was. */
  hcs: Json | null;
}

/**
 * A stored report, for people. Everything is rendered as text: account ids, numbers and the
 * agent's own sentences. Nothing in a report is treated as markup or as a link target.
 */
export function ReportView({ report, visibility, hcs }: Props) {
  const net = readNetwork(report.network) ?? "testnet";
  const id = str(report.report_id) ?? "";
  const subject = str(report.subject) ?? "unknown";
  const purchaser = str(report.purchaser);
  const win = obj(report.window);
  const start = str(win?.start);
  const end = str(win?.end);
  const from = isBeginning(start) ? "its first transfer" : start ? formatTs(start) : "unknown";
  const watermark = str(report.watermark);
  const totals = obj(report.totals) ?? {};
  const counts = obj(report.counts);
  const coverage = obj(report.coverage);
  const haveRecords = coverage?.account_records !== false;
  const isPublic = visibility === "public";

  const links = arr(report.links).flatMap((l) => toHardLink(net, subject, l) ?? []);
  const related = links.filter((l) => l.kind === "related");
  const inconclusive = links.filter((l) => l.kind === "inconclusive");
  const clusters = objs(report.clusters);
  const indicators = objs(report.indicators);
  const counterparties = objs(report.counterparties);
  const shown = counterparties.slice(0, COUNTERPARTY_LIMIT);
  const facilitators = objs(coverage?.facilitators);
  const limits = strs(report.limits);
  const note = str(report.note);
  const sha256 = str(report.sha256);
  const matches = hashMatches(report);
  const known = new Set(CATEGORIES.map((c) => c.key));
  const otherTotals = Object.keys(totals).filter((k) => !known.has(k) && obj(totals[k]));

  const hcsTopic = str(hcs?.topic_id);
  const hcsSeq = str(hcs?.sequence_number) ?? int(hcs?.sequence_number)?.toString() ?? null;
  const hcsTs = str(hcs?.consensus_ts);
  const jsonUrl = `${PUBLIC_SITE}/reports/${id}`;

  const evidenceLinks = (link: HardLink) =>
    link.path && link.path.length > 0 ? (
      <>
        Creation transactions:{" "}
        {link.path.map((s, i) => (
          <span key={`${s.account}-${i}`}>
            {i > 0 ? ", " : ""}
            <Ext href={hashscanTx(net, s.createdTs)}>{s.account} ↗</Ext>
          </span>
        ))}
      </>
    ) : (
      <Ext href={hashscanTx(net, link.evidenceTs)}>Creation transaction ↗</Ext>
    );

  return (
    <>
      <div className="report-line">
        <span className="mono report-subject">
          <Ext href={hashscanAccount(net, subject)}>{subject}</Ext>
        </span>
        <span className={isPublic ? "chip green" : "chip"}>{isPublic ? "Reviewed" : "Private report"}</span>
        <span className="dim">
          {from} to {end ? formatTs(end) : "unknown"} · {isPublic ? "Public" : "Private"} · rules v{str(report.rule_version) ?? "?"}
        </span>
        {coverage?.partial === true && <span className="chip amber">Partial coverage</span>}
      </div>

      <InfoGroup>
      <div className="two report-cards">
        <section className="card">
          <div className="card-head">
            <h2>Totals</h2>
            <Info
              label="About these totals"
              content={
                <>
                  {net === "testnet"
                    ? "Hedera testnet amounts are in HBAR and USDC units. Testnet funds are free, so no dollar figure is given."
                    : "Amounts are in HBAR and USDC units."}{" "}
                  Revenue, set aside and paid out are x402 settlements. This is cash flow seen on the ledger. It is not
                  profit.
                </>
              }
            />
          </div>
          <div className="rows">
            {CATEGORIES.map((c) => {
              const raw = rawTotals(totals[c.key]);
              const missing = c.needsRecords && !haveRecords;
              if (c.optional && (missing || isZeroTotals(raw))) return null;
              return (
                <div className="row" key={c.key}>
                  <span>{c.label}</span>
                  <span className={missing ? "dim plain" : isZeroTotals(raw) ? (c.tone === "neg" ? "dim" : undefined) : c.tone}>
                    {missing ? "not read" : <Figure net={net} raw={raw} />}
                  </span>
                </div>
              );
            })}
            {otherTotals.map((key) => (
              <div className="row" key={key}>
                <span>{key.replace(/_/g, " ")}</span>
                <span>
                  <Figure net={net} raw={rawTotals(totals[key])} />
                </span>
              </div>
            ))}
            {counts && (
              <>
                <div className="row">
                  <Info
                    label="Payers"
                    content={`${plural(int(counts.external_accounts) ?? 0, "payer account", "payer accounts")}. Each cluster counts as one payer. ${formatCount(int(counts.total_payers) ?? 0)} with related parties included.`}
                  >
                    Payers
                  </Info>
                  <span>{formatCount(int(counts.independent_payers) ?? 0)}</span>
                </div>
                <div className="row">
                  <Info
                    label="Payments"
                    content={`From independent payers. ${formatCount(int(counts.total_payments) ?? 0)} received in all.`}
                  >
                    Payments
                  </Info>
                  <span>{formatCount(int(counts.external_payments) ?? 0)}</span>
                </div>
              </>
            )}
          </div>
        </section>

        <Tip id="integrity" block>
          <section className="card verify-card">
            <div className="card-head">
              <h2>Verify</h2>
              <Info
                label="How verification works"
                content={
                  isPublic
                    ? "The report's SHA-256 is published on HCS. Anyone can hash the report and compare. A report is never edited: a correction is a new report that names the one it replaces."
                    : "A private report is not published on HCS. Its buyer can still hash it and compare with the SHA-256 below."
                }
              />
            </div>
            <div className="rows">
              <div className="row">
                <span>SHA-256</span>
                <span className="hash">{sha256 ?? "missing"}</span>
              </div>
              {hcsTopic ? (
                <div className="row">
                  <span>HCS message</span>
                  <Ext href={hcsTs ? hashscanTx(net, hcsTs) : (hashscanUrl(hcs?.hashscan_topic) ?? hashscanTopic(net, hcsTopic))}>
                    {hcsTopic}
                    {hcsSeq ? ` #${hcsSeq}` : ""} ↗
                  </Ext>
                </div>
              ) : (
                <div className="row">
                  <span>HCS message</span>
                  <span className="dim plain">{isPublic ? "not published yet" : "private: not published"}</span>
                </div>
              )}
              {hcsTs && (
                <div className="row">
                  <span>Published</span>
                  <span>{formatTs(hcsTs)}</span>
                </div>
              )}
            </div>
            {matches === false && (
              <p className="hash-result bad">
                Recomputed from the data shown: it does not match. Do not rely on this copy.
              </p>
            )}
            <HashActions report={report} sha256={sha256} id={id} isPublic={isPublic} />
          </section>
        </Tip>
      </div>
      </InfoGroup>

      <h2 className="section">Why revenue was set aside</h2>
      <div className="card reasons">
        {related.length === 0 && (
          <p>
            No link found, so no revenue was set aside in this window. That is not proof that the payers are
            independent.
          </p>
        )}
        {related.map((link) => (
          <p className="reason" key={`${link.rule}-${link.payer}`}>
            <span className="chip red">{link.rule}</span>
            <span>
              {linkSentence(link)} {evidenceLinks(link)}
            </span>
          </p>
        ))}
        {inconclusive.map((link) => (
          <p className="reason" key={`inc-${link.rule}-${link.payer}`}>
            <span className="chip">{link.rule}</span>
            <span>
              {linkSentence(link)} <Ext href={hashscanTx(net, link.evidenceTs)}>Creation transaction ↗</Ext>
            </span>
          </p>
        ))}
        {clusters.map((c, i) => {
          const creator = str(c.creator);
          const payers = strs(c.payers);
          const evidence = str(c.evidence_ts);
          return (
            <p className="reason" key={`cluster-${creator}-${i}`}>
              <span className="chip amber">R6</span>
              <span>
                {plural(payers.length, "payer traces", "payers trace")} back to one account
                {creator ? `, ${creator}` : ""}: {payers.join(", ")}. {CLUSTER_NOTE}{" "}
                <Ext href={evidence ? hashscanTx(net, evidence) : creator ? hashscanAccount(net, creator) : null}>
                  {evidence ? "A creation transaction ↗" : "The account ↗"}
                </Ext>
              </span>
            </p>
          );
        })}
        {indicators
          .filter((ind) => !(str(ind.rule) === "R6" && clusters.length > 0))
          .map((ind, i) => {
            const rule = str(ind.rule) ?? "?";
            const payer = str(ind.payer);
            return (
              <p className="reason" key={`ind-${rule}-${i}`}>
                <span className="chip amber">{rule}</span>
                <span>
                  {INDICATOR_TEXT[rule] ?? "An indicator this page has no wording for."}
                  {payer ? ` Payer ${payer}.` : ""}{" "}
                  <span className="dim">Sample: {plural(int(ind.sample_size) ?? 0, "payment", "payments")}.</span>
                </span>
              </p>
            );
          })}
        {counts?.not_enough_history === true && (
          <p className="reason">
            <span className="chip">history</span>
            <span>
              Not enough history: fewer than three independent payers or five payments in this window. A cluster
              counts as one payer.
            </span>
          </p>
        )}
        <p className="note">
          A link moves revenue to related-party or self-test; most of it is a team testing its own service.
          Indicators and clusters are descriptive and never move revenue.
        </p>
      </div>

      <EvidenceGraph input={graphFromReport(report)} network={net} linkCenter />

      <h2 className="section">Counterparties</h2>
      {counterparties.length === 0 ? (
        <div className="card">
          <p>No account paid this one over x402 in the window.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="stack">
            <thead>
              <tr>
                <th className="l">#</th>
                <th className="l">Payer</th>
                <th>Payments</th>
                <th>Amount</th>
                <th>Created by</th>
                <th>First seen</th>
                <th>Last seen</th>
                <th className="l">Link to subject</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c, i) => {
                const account = str(c.account) ?? "unknown";
                const creator = str(c.creator);
                const created = str(c.created_ts);
                const first = str(c.first_seen_ts);
                const last = str(c.last_seen_ts);
                const cluster = str(c.cluster);
                const link = links.find((l) => l.payer === account && l.kind === "related") ?? links.find((l) => l.payer === account);
                return (
                  <tr key={`${account}-${i}`}>
                    <td className="l skip">{formatCount(i + 1)}</td>
                    <td className="l head">
                      <strong>
                        <Ext href={hashscanAccount(net, account)}>{account}</Ext>
                      </strong>
                    </td>
                    <td data-label="Payments">{formatCount(int(c.payment_count) ?? 0)}</td>
                    <td data-label="Amount">
                      <span>
                        <AmountText parts={moneyParts(net, { raw: rawTotals(c.amount_raw), usd: null })} />
                      </span>
                    </td>
                    <td data-label="Created by">
                      {creator ? (
                        <Ext href={created ? hashscanTx(net, created) : hashscanAccount(net, creator)}>
                          {creator === subject ? "this account" : creator}
                        </Ext>
                      ) : (
                        "unknown"
                      )}
                    </td>
                    <td data-label="First seen">
                      {first ? <Ext href={hashscanTx(net, first)}>{formatShortTs(first)}</Ext> : "unknown"}
                    </td>
                    <td data-label="Last seen">
                      {last ? <Ext href={hashscanTx(net, last)}>{formatShortTs(last)}</Ext> : "unknown"}
                    </td>
                    <td className="l" data-label="Link to subject">
                      {link ? (
                        <Ext href={hashscanTx(net, link.evidenceTs)}>
                          <span className={link.kind === "related" ? "chip red" : "chip"}>
                            {link.rule} · {linkLabel(link)}
                          </span>
                        </Ext>
                      ) : c.related === true ? (
                        <span className="chip red" title="Paid by a related party or a self-test. Set aside, not counted.">Set aside</span>
                      ) : (
                        <span className="chip green" title="No account-creation link to the subject. This is not proof that the payer is independent.">Clean</span>
                      )}
                      {cluster && (
                        <>
                          {" "}
                          <Ext href={hashscanAccount(net, cluster)}>
                            <span className="chip amber">Cluster · {cluster} ↗</span>
                          </Ext>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {counterparties.length > shown.length && (
        <p className="note">
          Showing the first {formatCount(shown.length)} of {plural(counterparties.length, "payer", "payers")}. The
          JSON holds them all.
        </p>
      )}

      <div className="two" style={{ marginTop: 22 }}>
        <section className="card">
          <h2>Coverage</h2>
          <dl className="kv">
            <dt>Transactions read</dt>
            <dd>{formatCount(int(coverage?.transactions) ?? 0)}</dd>
            <dt>The account&rsquo;s own records</dt>
            <dd>{haveRecords ? "read" : "not read"}</dd>
            <dt>Complete</dt>
            <dd>{coverage?.partial === true ? "no, partial" : "yes"}</dd>
          </dl>
          {coverage?.partial === true && (
            <p className="note">
              Partial: the transaction cap was reached, or the account&rsquo;s own records could not be read. The
              totals cover only what was read.
            </p>
          )}
          {facilitators.length > 0 && (
            <>
              <h3 className="sub-head">Facilitators covered</h3>
              <dl className="kv">
                {facilitators.map((f, i) => {
                  const feePayer = str(f.fee_payer);
                  const through = str(f.scanned_through);
                  return (
                    <Fragment key={`${feePayer}-${i}`}>
                      <dt>
                        {str(f.name) ?? "unnamed"}
                        <span className="sub">
                          fee payer <Ext href={feePayer ? hashscanAccount(net, feePayer) : null}>{feePayer ?? "unknown"}</Ext>
                        </span>
                      </dt>
                      <dd className="plain">
                        {through ? formatTs(through) : "unknown"}
                        <span className="sub">scanned through</span>
                      </dd>
                    </Fragment>
                  );
                })}
              </dl>
            </>
          )}
        </section>

        <section className="card">
          <h2>Limits</h2>
          {limits.length > 0 ? (
            <ul className="plain">
              {limits.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          ) : (
            <p>The report lists no limits of its own.</p>
          )}
          {note && (
            <>
              <h3 className="sub-head">Note</h3>
              <p dir="auto">{note}</p>
              <p className="note">
                Written by a language model from the figures above. Every number and account id in it was checked
                against them before it was stored. It decided none of them.
              </p>
            </>
          )}
        </section>
      </div>

      <h2 className="section">About this report</h2>
      <div className="two">
        <section className="card">
          <h2>Details</h2>
          <dl className="kv">
            <dt>Account under review</dt>
            <dd>
              <Ext href={hashscanAccount(net, subject)}>{subject} ↗</Ext>
            </dd>
            <dt>Bought by</dt>
            <dd>
              {purchaser ? (
                <>
                  <Ext href={hashscanAccount(net, purchaser)}>{purchaser} ↗</Ext>
                  {purchaser === subject && <span className="sub">the account under review itself</span>}
                </>
              ) : (
                "not recorded"
              )}
            </dd>
            <dt>Network</dt>
            <dd>Hedera {net}</dd>
            <dt>Window from</dt>
            <dd className="plain">{from}</dd>
            <dt>Window to</dt>
            <dd className="plain">{end ? formatTs(end) : "unknown"}</dd>
            <dt>Data watermark</dt>
            <dd className="plain">{watermark ? formatTs(watermark) : "unknown"}</dd>
            <dt>Rules version</dt>
            <dd>v{str(report.rule_version) ?? "?"}</dd>
            <dt>Intermediary list version</dt>
            <dd>v{str(report.intermediary_list_version) ?? "?"}</dd>
            <dt>Visibility</dt>
            <dd>{isPublic ? "public" : "private"}</dd>
          </dl>
          <p className="note">
            {isPublic
              ? "Public because the account under review paid for it itself, by a direct transfer. The account is listed as reviewed."
              : "Private: bought by someone other than the account under review, or not by a direct transfer. It can be read only with the order secret, and the account stays unreviewed on the board."}
          </p>
        </section>
        <section className="card">
          <h2>The stored report</h2>
          <p>
            {isPublic
              ? "The stored report, byte for byte, is at this address:"
              : "The stored report is at this address. It answers only with the order secret in an x-order-secret header:"}
          </p>
          <span className="hash">{jsonUrl}</span>
          <p className="note">Report id {id}. A report is never edited. A correction is a new report that names the one it replaces.</p>
          <div className="actions">
            <Link className="btn" href={orderHref(subject, net)}>
              Order a newer review
            </Link>
          </div>
        </section>
      </div>
    </>
  );
}
