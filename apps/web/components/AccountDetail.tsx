import Link from "next/link";
import type { Link as HardLink } from "@fortune402/shared";
import type { AccountView, Money } from "@/lib/data";
import { cleanName, disputeHref, formatCount, formatShortTs, formatTs, hashscanAccount, hashscanTx, isZero, moneyParts, plural } from "@/lib/format";
import { CLUSTER_NOTE, clusterSentence, linkLabel, linkSentence } from "@/lib/labels";
import { orderHref, reportHref } from "@/lib/paid";
import { Amount, AmountText, Count } from "./Amount";
import { Ext } from "./Ext";

/** Longer payer lists are cut here; the page says so under the table. */
const COUNTERPARTY_LIMIT = 100;

/** The body of the account view. Used by the account page and by the phone drawer. */
export function AccountDetail({ view }: { view: AccountView }) {
  const { books, links, counterparties, reports } = view;
  const { network } = books;
  const external: Money = { raw: books.externalRaw, usd: books.externalUsd };
  const related: Money = { raw: books.relatedRaw, usd: books.relatedUsd };
  const paidOut: Money = { raw: books.paidOutRaw, usd: books.paidOutUsd };
  const clustered: Money = { raw: books.clusteredRaw ?? {}, usd: null };
  const accounts = books.externalAccountCount ?? books.payerCount;
  /** One link per creation step of a chain link; one link for a one-step rule. */
  const evidenceLinks = (link: HardLink) =>
    link.path && link.path.length > 0 ? (
      <>
        Creation transactions:{" "}
        {link.path.map((s, i) => (
          <span key={`${s.account}-${i}`}>
            {i > 0 ? ", " : ""}
            <Ext href={hashscanTx(network, s.createdTs)}>{s.account} ↗</Ext>
          </span>
        ))}
      </>
    ) : (
      <Ext href={hashscanTx(network, link.evidenceTs)}>Creation transaction ↗</Ext>
    );
  const hardLinks = links.filter((l) => l.kind === "related");
  const inconclusive = links.filter((l) => l.kind === "inconclusive");
  const shown = counterparties.slice(0, COUNTERPARTY_LIMIT);
  /** "created and funded" only when both rules fired for that payer. */
  const payerLinkLabel = (payer: string, link: HardLink): string => {
    const rules = new Set(links.filter((l) => l.payer === payer && l.kind === "related").map((l) => l.rule));
    return link.kind === "related" && rules.has("R1a") && rules.has("R1c") ? "created and funded by seller" : linkLabel(link);
  };
  const relatedPayments = counterparties
    .filter((c) => c.link?.kind === "related")
    .reduce((sum, c) => sum + c.paymentCount, 0);

  return (
    <>
      <div className="two">
        <section className="card">
          <h2>x402 cash flow</h2>
          <dl className="kv">
            <dt>External revenue</dt>
            <dd className="pos">
              <Amount parts={moneyParts(network, external)} />
            </dd>
            {!isZero(clustered) && (
              <>
                <dt>Of which from clustered payers (payers created by one account)</dt>
                <dd>
                  <Amount parts={moneyParts(network, clustered)} />
                </dd>
              </>
            )}
            <dt>Related-party or self-test revenue (set aside)</dt>
            <dd className={isZero(related) ? "dim" : "neg"}>
              <Amount parts={moneyParts(network, related)} />
            </dd>
            <dt>Paid out over x402</dt>
            <dd>
              <Amount parts={moneyParts(network, paidOut)} />
            </dd>
            <dt>Network fees paid</dt>
            <dd className={view.fees ? undefined : "dim"}>
              {view.fees ? <Amount parts={moneyParts(network, view.fees)} /> : "not indexed"}
            </dd>
            <dt>
              Independent payers
              {accounts > books.payerCount && (
                <span className="sub">
                  {plural(accounts, "payer account", "payer accounts")}; each cluster counts as one
                </span>
              )}
            </dt>
            <dd>
              <Count value={books.payerCount} />
            </dd>
            <dt>Payments from independent payers</dt>
            <dd>
              <Count value={books.paymentCount} />
            </dd>
            <dt>Payments received, related-party included</dt>
            <dd>
              <Count value={books.totalPaymentCount ?? books.paymentCount} />
            </dd>
          </dl>
          <p className="note">
            {books.externalUsd !== null
              ? "Amounts in USD at the network exchange rate at each payment. HBAR and USDC only."
              : network === "mainnet"
                ? "Amounts are shown in HBAR and USDC units. USD values are not computed yet."
                : "Hedera testnet amounts are shown in HBAR and USDC units. Testnet funds are free, so no dollar figure is given."}{" "}
            This is cash flow seen on one payment rail. It is not profit.
          </p>
        </section>

        <section className="card">
          <h2>Why revenue was set aside</h2>
          {hardLinks.length === 0 && (
            <p>
              No link found, so no revenue was set aside in this window. That is not proof that the payers are
              independent.
            </p>
          )}
          {hardLinks.map((link) => (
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
                {linkSentence(link)}{" "}
                <Ext href={hashscanTx(network, link.evidenceTs)}>Creation transaction ↗</Ext>
              </span>
            </p>
          ))}
          {books.indicators.map((ind, i) => (
            <p className="reason" key={`${ind.rule}-${i}`}>
              <span className="chip amber">{ind.rule}</span>
              {ind.rule === "R6" ? (
                <span>
                  {clusterSentence(ind)} {CLUSTER_NOTE}{" "}
                  <Ext href={ind.evidenceTs ? hashscanTx(network, ind.evidenceTs) : ind.creator ? hashscanAccount(network, ind.creator) : null}>
                    {ind.evidenceTs ? "A creation transaction ↗" : "The account ↗"}
                  </Ext>{" "}
                  <span className="dim">Sample: {plural(ind.sampleSize, "payment", "payments")}.</span>
                </span>
              ) : (
                <span>
                  {ind.text} <span className="dim">Sample: {plural(ind.sampleSize, "payment", "payments")}.</span>
                </span>
              )}
            </p>
          ))}
          {books.notEnoughHistory && (
            <p className="reason">
              <span className="chip">history</span>
              <span>
                Not enough history: fewer than three independent payers or five payments in this window. A cluster
                counts as one payer.
              </span>
            </p>
          )}
          <p className="note">
            {hardLinks.length > 0
              ? `Evidence: the creation transaction and ${plural(relatedPayments, "payment", "payments")}. A link of this kind is labelled related-party or self-test; most of it is a team testing its own service. `
              : ""}
            R2 to R6 are descriptive indicators that never move revenue; R2 to R5 are not computed yet. Rules v
            {books.ruleVersion}.
          </p>
        </section>
      </div>

      <h2 className="section">Counterparties</h2>
      {counterparties.length === 0 ? (
        <div className="card">
          <p>No payers in this window.</p>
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
              <th className="l">Link to seller</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c, i) => (
              <tr key={c.payer}>
                <td className="l skip">{formatCount(i + 1)}</td>
                <td className="l head">
                  <strong dir="auto">
                    <Ext href={hashscanAccount(network, c.payer)}>{cleanName(c.name) ?? c.payer}</Ext>
                  </strong>
                  {(cleanName(c.name) || cleanName(c.memo)) && (
                    <span className="id" dir="auto">
                      {cleanName(c.name) ? `${c.payer} · claimed` : `memo: ${cleanName(c.memo)}`}
                    </span>
                  )}
                </td>
                <td data-label="Payments">{formatCount(c.paymentCount)}</td>
                <td data-label="Amount">
                  <span>
                    <AmountText parts={moneyParts(network, c.amount)} />
                  </span>
                </td>
                <td data-label="Created by">
                  {c.creator ? (
                    <Ext href={c.createdTs ? hashscanTx(network, c.createdTs) : hashscanAccount(network, c.creator)}>
                      {c.creatorIsSeller ? "this account" : c.creator}
                    </Ext>
                  ) : (
                    "unknown"
                  )}
                </td>
                <td data-label="First seen">
                  <Ext href={hashscanTx(network, c.firstSeenTs)}>{formatShortTs(c.firstSeenTs)}</Ext>
                </td>
                <td className="l" data-label="Link to seller">
                  {c.link ? (
                    <Ext href={hashscanTx(network, c.link.evidenceTs)}>
                      <span className={c.link.kind === "related" ? "chip red" : "chip"}>{payerLinkLabel(c.payer, c.link)}</span>
                    </Ext>
                  ) : (
                    <span className="chip green">no link found</span>
                  )}
                  {c.cluster && (
                    <Ext
                      href={
                        c.cluster.evidenceTs
                          ? hashscanTx(network, c.cluster.evidenceTs)
                          : hashscanAccount(network, c.cluster.creator)
                      }
                    >
                      <span className="chip amber">
                        cluster of {formatCount(c.cluster.size)} ·{" "}
                        {c.cluster.steps === 0
                          ? "created others in it"
                          : c.cluster.steps === 1
                            ? `created by ${c.cluster.creator}`
                            : `traces back to ${c.cluster.creator}`}{" "}
                        ↗
                      </span>
                    </Ext>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {counterparties.length > shown.length && (
        <p className="note">
          Showing the first {formatCount(shown.length)} of {plural(counterparties.length, "payer", "payers")}.
        </p>
      )}

      <h2 className="section">Review reports</h2>
      <div className="card">
        {reports.length === 0 ? (
          <p>
            No public report exists for this account, so it is unreviewed. A report covers all of the account&rsquo;s
            transfers in the window, not only x402 settlements. A public one has its hash published on HCS.
          </p>
        ) : (
          reports.map((r) => (
            <dl className="kv report" key={r.id}>
              <dt>Published</dt>
              <dd>{formatTs(r.publishedTs)}</dd>
              <dt>HCS topic and sequence</dt>
              <dd className="mono">
                {r.hcsTopic} #{formatCount(r.hcsSequence)}
              </dd>
              <dt>Report hash (SHA-256)</dt>
              <dd className="mono">
                {r.sha256.slice(0, 12)}…{r.sha256.slice(-8)}
              </dd>
              <dt>Visibility</dt>
              <dd>{r.visibility}</dd>
              {r.visibility === "public" && (
                <>
                  <dt>Report</dt>
                  <dd>
                    <Link href={reportHref(r.id)}>reviewed: read the report</Link>
                  </dd>
                </>
              )}
            </dl>
          ))
        )}
        <div className="actions">
          <Link className="btn" href={orderHref(books.accountId, network, view.window)}>
            Order a review of this account
          </Link>
          <span className="note" style={{ margin: 0 }}>
            Anyone can order one. Buying a report never changes rank or bucket.
          </span>
        </div>
      </div>

      <div className="actions">
        <a className="btn" href={disputeHref(network, books.accountId, view.window)} rel="noreferrer" target="_blank">
          Dispute this
        </a>
        <span className="note" style={{ margin: 0 }}>
          Opens a GitHub issue with this account and window filled in.
        </span>
      </div>
    </>
  );
}
