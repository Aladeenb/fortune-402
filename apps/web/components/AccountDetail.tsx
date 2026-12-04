import type { AccountView, Money } from "@/lib/data";
import { cleanName, disputeHref, formatCount, formatShortTs, formatTs, isZero, moneyParts, plural } from "@/lib/format";
import { linkLabel, linkSentence } from "@/lib/labels";
import { Amount, AmountText, Count } from "./Amount";
import { Snippet } from "./Snippet";

/** Longer payer lists are cut here; the page says so under the table. */
const COUNTERPARTY_LIMIT = 100;

/** The body of the account view. Used by the account page and by the phone drawer. */
export function AccountDetail({ view }: { view: AccountView }) {
  const { books, links, counterparties, reports } = view;
  const { network } = books;
  const external: Money = { raw: books.externalRaw, usd: books.externalUsd };
  const related: Money = { raw: books.relatedRaw, usd: books.relatedUsd };
  const paidOut: Money = { raw: books.paidOutRaw, usd: books.paidOutUsd };
  const hardLinks = links.filter((l) => l.kind === "related");
  const inconclusive = links.filter((l) => l.kind === "inconclusive");
  const shown = counterparties.slice(0, COUNTERPARTY_LIMIT);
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
            <dt>Related-party or self-test revenue (set aside)</dt>
            <dd className={isZero(related) ? "dim" : "neg"}>
              <Amount parts={moneyParts(network, related)} />
            </dd>
            <dt>Paid out over x402</dt>
            <dd>
              <Amount parts={moneyParts(network, paidOut)} />
            </dd>
            <dt>Network fees paid</dt>
            <dd>
              <Amount parts={moneyParts(network, view.fees)} />
            </dd>
            <dt>Independent payers</dt>
            <dd>
              <Count value={books.payerCount} />
            </dd>
            <dt>Payments received</dt>
            <dd>
              <Count value={books.paymentCount} />
            </dd>
          </dl>
          <p className="note">
            {network === "mainnet"
              ? "Amounts in USD at the network exchange rate at each payment. HBAR and USDC only."
              : "Hedera testnet amounts are shown in HBAR and token units. Testnet funds are free, so no dollar figure is given."}{" "}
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
              <span>{linkSentence(link)}</span>
            </p>
          ))}
          {inconclusive.map((link) => (
            <p className="reason" key={`inc-${link.rule}-${link.payer}`}>
              <span className="chip">{link.rule}</span>
              <span>{linkSentence(link)}</span>
            </p>
          ))}
          {books.indicators.map((ind, i) => (
            <p className="reason" key={`${ind.rule}-${i}`}>
              <span className="chip amber">{ind.rule}</span>
              <span>
                {ind.text} <span className="dim">Sample: {plural(ind.sampleSize, "payment", "payments")}.</span>
              </span>
            </p>
          ))}
          {books.notEnoughHistory && (
            <p className="reason">
              <span className="chip">history</span>
              <span>Not enough history: fewer than three payers or five payments in this window.</span>
            </p>
          )}
          <p className="note">
            {hardLinks.length > 0
              ? `Evidence: the creation transaction and ${plural(relatedPayments, "payment", "payments")}. A link of this kind is labelled related-party or self-test; most of it is a team testing its own service. `
              : ""}
            R2 to R5 are descriptive indicators. They never move revenue. Rules v{books.ruleVersion}.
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
                  <strong dir="auto">{cleanName(c.name) ?? c.payer}</strong>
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
                <td data-label="Created by">{c.creatorIsSeller ? "this account" : (c.creator ?? "unknown")}</td>
                <td data-label="First seen">{formatShortTs(c.firstSeenTs)}</td>
                <td className="l" data-label="Link to seller">
                  {c.link ? (
                    <span className={c.link.kind === "related" ? "chip red" : "chip"}>
                      {c.link.kind === "related" && c.creatorIsSeller ? "created and funded by seller" : linkLabel(c.link)}
                    </span>
                  ) : (
                    <span className="chip green">no link found</span>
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
            No report has been bought for this account. A report covers all transfers, not only x402 settlements,
            and is published as a hash on HCS.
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
            </dl>
          ))
        )}
        <p className="note">
          Buying a report never changes rank or bucket. To order one for this account, your agent pays once over
          x402:
        </p>
        <div style={{ marginTop: 10 }}>
          <Snippet subject={books.accountId} window={view.window} />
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
