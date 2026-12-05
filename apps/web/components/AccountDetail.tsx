import NextLink from "next/link";
import { ShowMore } from "./ShowMore";
import type { FlowSide } from "@fortune402/books";
import type { Link } from "@fortune402/shared";
import type { AccountView, Money } from "@/lib/data";
import { accountHref, cleanName, disputeHref, formatCount, formatShortTs, formatTs, hashscanAccount, hashscanTx, isZero, moneyParts, moneyText, plural } from "@/lib/format";
import {
  CLUSTER_NOTE,
  HISTORY_DETAIL,
  clusterSentence,
  indicatorLabel,
  linkLabel,
  linkSentence,
  linkShort,
  singleSellerSentence,
  twoWayPayerLabel,
  twoWaySaysNotEnough,
  twoWaySentence,
} from "@/lib/labels";
import { graphFromAccount } from "@/lib/graph-input";
import { orderHref, reportHref } from "@/lib/paid";
import { Amount, AmountText, Count } from "./Amount";
import { ChipTip, ChipTipGroup } from "./ChipTip";
import { EvidenceGraph } from "./EvidenceGraph";
import { Ext } from "./Ext";
import { Info, InfoGroup } from "./Info";
import { Tip } from "./Tips";

type HardLink = Link;

/** Longer payer lists are cut here; the page says so under the table. */
const COUNTERPARTY_LIMIT = 100;
/** Rows shown before "Show all": a long table hides the rest of the page on a phone. */
const FOLDED_ROWS = 10;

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
        {link.path.map((s, i) => (
          <span key={`${s.account}-${i}`}>
            {i > 0 ? ", " : ""}
            <Ext href={hashscanTx(network, s.createdTs)}>{s.account} ↗</Ext>
          </span>
        ))}
      </>
    ) : (
      <Ext href={hashscanTx(network, link.evidenceTs)}>Transaction ↗</Ext>
    );
  const hardLinks = links.filter((l) => l.kind === "related");
  const inconclusive = links.filter((l) => l.kind === "inconclusive");
  const shown = counterparties.slice(0, COUNTERPARTY_LIMIT);
  /** "created and funded" only when both rules fired for that payer. */
  const payerLinkLabel = (payer: string, link: HardLink): string => {
    const rules = new Set(links.filter((l) => l.payer === payer && l.kind === "related").map((l) => l.rule));
    return link.kind === "related" && rules.has("R1a") && rules.has("R1c") ? "Made and funded" : linkLabel(link);
  };
  const relatedPayments = counterparties
    .filter((c) => c.link?.kind === "related")
    .reduce((sum, c) => sum + c.paymentCount, 0);
  const twoWay = view.flow?.twoWay ?? null;
  const singleSeller = view.flow?.singleSeller ?? null;
  const twoWayByPayer = new Map((twoWay?.payers ?? []).map((p) => [p.payer, p]));
  const singleSellerPayers = new Set((singleSeller?.payers ?? []).map((p) => p.payer));
  /** "5 payments · 97.94 HBAR" */
  const sideText = (side: FlowSide): string =>
    `${plural(side.paymentCount, "payment", "payments")} · ${moneyText(network, { raw: side.amountRaw, usd: null })}`;
  const accountLink = (id: string) => (
    <NextLink className="mono" href={accountHref(network, id, view.window)}>
      {id}
    </NextLink>
  );

  return (
    <>
      <InfoGroup>
      <ChipTipGroup>
      <div className="two account-cards">
        <Tip id="label" block>
          <section className="card">
            <div className="card-head">
              <h2>Cash flow</h2>
              <Info
                label="About these figures"
                content={
                  <>
                    {books.externalUsd !== null
                      ? "Amounts in USD at the network exchange rate at each payment. HBAR and USDC only."
                      : network === "mainnet"
                        ? "Amounts are shown in HBAR and USDC units. USD values are not computed yet."
                        : "Hedera testnet funds are free, so no dollar figure is given."}{" "}
                    This is cash flow seen on one payment rail. It is not profit.
                  </>
                }
              />
            </div>
            <div className="rows">
              <div className="row">
                <span>Revenue</span>
                <span className="pos">
                  <Amount parts={moneyParts(network, external)} />
                </span>
              </div>
              {!isZero(clustered) && (
                <div className="row">
                  <Info label="Clustered" content="Revenue from payers created by one account. It stays in revenue.">
                    Clustered
                  </Info>
                  <span>
                    <Amount parts={moneyParts(network, clustered)} />
                  </span>
                </div>
              )}
              <div className="row">
                <span>Set aside</span>
                <span className={isZero(related) ? "dim" : "neg"}>
                  <Amount parts={moneyParts(network, related)} />
                </span>
              </div>
              <div className="row">
                <span>Paid out</span>
                <span>
                  <Amount parts={moneyParts(network, paidOut)} />
                </span>
              </div>
              <div className="row">
                <span>Fees</span>
                <span className={view.fees ? undefined : "dim"}>
                  {view.fees ? <Amount parts={moneyParts(network, view.fees)} /> : "not indexed"}
                </span>
              </div>
              <div className="row">
                <Info
                  label="Payers"
                  content={`${plural(accounts, "payer account", "payer accounts")}. Each cluster counts as one payer.`}
                >
                  Payers
                </Info>
                <span className="num">
                  <Count value={books.payerCount} />
                </span>
              </div>
              <div className="row">
                <Info
                  label="Payments"
                  content={`From independent payers. ${formatCount(books.totalPaymentCount ?? books.paymentCount)} with related parties included.`}
                >
                  Payments
                </Info>
                <span className="num">
                  <Count value={books.paymentCount} />
                </span>
              </div>
            </div>
          </section>
        </Tip>

        <Tip id="evidence" block seen="evidence">
          <section className="card">
            <div className="card-head">
              <h2>Evidence</h2>
              <Info
                label="About the evidence"
                content={
                  <>
                    {hardLinks.length === 0
                      ? "No link found, so nothing was set aside in this window. That is not proof that the payers are independent."
                      : `Revenue from a related payer is set aside: ${plural(relatedPayments, "payment", "payments")} here. Most of it is a team testing its own service.`}{" "}
                    Indicators describe what was seen and move no revenue. Rules v{books.ruleVersion}.
                  </>
                }
              />
            </div>
            <ul className="evidence">
              {hardLinks.map((link) => (
                <li key={`${link.rule}-${link.payer}`}>
                  <ChipTip
                    chip={{ key: link.rule, tone: "red", label: linkLabel(link), rule: link.rule, detail: `${linkSentence(link)} Revenue from that payer is set aside.`, sample: null }}
                  />
                  <span className="ev-text">{linkShort(link)}</span>
                  <span className="ev-links">{evidenceLinks(link)}</span>
                </li>
              ))}
              {inconclusive.map((link) => (
                <li key={`inc-${link.rule}-${link.payer}`}>
                  <ChipTip chip={{ key: link.rule, tone: "plain", label: linkLabel(link), rule: link.rule, detail: linkSentence(link), sample: null }} />
                  <span className="ev-text">{linkShort(link)}</span>
                  <span className="ev-links">
                    <Ext href={hashscanTx(network, link.evidenceTs)}>Transaction ↗</Ext>
                  </span>
                </li>
              ))}
              {books.indicators.map((ind, i) => (
                <li key={`${ind.rule}-${i}`}>
                  <ChipTip
                    chip={{
                      key: ind.rule,
                      tone: "amber",
                      label: indicatorLabel(ind.rule),
                      rule: ind.rule,
                      detail: ind.rule === "R6" ? `${clusterSentence(ind)} ${CLUSTER_NOTE}` : ind.text,
                      sample: null,
                    }}
                  />
                  <span className="ev-text">
                    {ind.rule === "R6" ? (
                      <>
                        <span className="mono">{formatCount(ind.payerCount ?? 0)}</span> payers from{" "}
                        <span className="mono">{ind.creator ?? "one account"}</span>
                      </>
                    ) : (
                      ind.text
                    )}
                  </span>
                  <span className="ev-sample">{plural(ind.sampleSize, "payment", "payments")}</span>
                  {ind.rule === "R6" && (ind.evidenceTs || ind.creator) && (
                    <span className="ev-links">
                      <Ext href={ind.evidenceTs ? hashscanTx(network, ind.evidenceTs) : hashscanAccount(network, ind.creator!)}>
                        {ind.evidenceTs ? "Transaction ↗" : "Account ↗"}
                      </Ext>
                    </span>
                  )}
                </li>
              ))}
              {twoWay && (
                <li>
                  <ChipTip
                    chip={{
                      key: "R4",
                      tone: twoWay.observedPayerCount > 0 ? "amber" : "plain",
                      label: twoWay.observedPayerCount > 0 ? indicatorLabel("R4") : "Too new",
                      rule: "R4",
                      // Said once: the general note joins this one instead of repeating under it.
                      detail:
                        books.notEnoughHistory && twoWaySaysNotEnough(twoWay)
                          ? `${twoWaySentence(network, twoWay)} Also: ${HISTORY_DETAIL.charAt(0).toLowerCase()}${HISTORY_DETAIL.slice(1)}`
                          : twoWaySentence(network, twoWay),
                      sample: null,
                    }}
                  />
                  <span className="ev-text">
                    {twoWay.observedPayerCount > 0
                      ? `Money went back to ${plural(twoWay.observedPayerCount, "payer", "payers")}`
                      : "Not enough history to judge a two-way flow"}
                  </span>
                  {twoWay.observedPayerCount > 0 && (
                    <span className="ev-sample">{plural(twoWay.observedPaymentCount, "payment", "payments")}</span>
                  )}
                </li>
              )}
              {singleSeller && (
                <li>
                  <ChipTip
                    chip={{
                      key: "R2",
                      tone: singleSeller.payers.length > 0 ? "amber" : "plain",
                      label: indicatorLabel("R2"),
                      rule: "R2",
                      detail: singleSellerSentence(network, singleSeller),
                      sample: null,
                    }}
                  />
                  <span className="ev-text">
                    {formatCount(singleSeller.payers.length)} of {formatCount(singleSeller.externalPayerCount)} payers pay only this
                    account
                  </span>
                  {singleSeller.payers.length > 0 && (
                    <span className="ev-sample">{plural(singleSeller.paymentCount, "payment", "payments")}</span>
                  )}
                </li>
              )}
              {books.notEnoughHistory && !twoWaySaysNotEnough(twoWay) && (
                <li>
                  <ChipTip
                    chip={{
                      key: "history",
                      tone: "plain",
                      label: "Too new",
                      rule: null,
                      detail: HISTORY_DETAIL,
                      sample: null,
                    }}
                  />
                  <span className="ev-text">Fewer than 3 payers or 5 payments</span>
                </li>
              )}
              {hardLinks.length + inconclusive.length + books.indicators.length === 0 && !twoWay && !singleSeller && !books.notEnoughHistory && (
                <li>
                  <ChipTip chip={{ key: "none", tone: "green", label: "Clean", rule: null, detail: "No account-creation link between this seller and its payers. This is not proof that the payers are independent.", sample: null }} />
                  <span className="ev-text">No link found between this account and its payers</span>
                </li>
              )}
            </ul>
          </section>
        </Tip>
      </div>
      </ChipTipGroup>
      </InfoGroup>

      {twoWay && (
        <>
          <h2 className="section">Two-way flow</h2>
          <div className="table-wrap">
            <table className="stack">
              <thead>
                <tr>
                  <th className="l">Counterpart</th>
                  <th>It paid this account</th>
                  <th>This account paid it</th>
                  <th className="l">Through one other account</th>
                  <th className="l">Observed</th>
                </tr>
              </thead>
              <tbody>
                {twoWay.payers.map((p) => {
                  const label = twoWayPayerLabel(p);
                  return (
                    <tr key={p.payer}>
                      <td className="l head">
                        <strong>{accountLink(p.payer)}</strong>
                        <span className="id">
                          <Ext href={hashscanAccount(network, p.payer)}>HashScan ↗</Ext>
                        </span>
                      </td>
                      <td data-label="It paid this account">{sideText(p.received)}</td>
                      <td data-label="This account paid it" className={p.returned ? undefined : "dim"}>
                        {p.returned ? sideText(p.returned) : "nothing directly"}
                      </td>
                      <td className={p.paths.length > 0 ? "l" : "l dim"} data-label="Through one other account">
                        {p.paths.length === 0
                          ? "none seen"
                          : p.paths.map((path) => (
                              <span className="via" key={path.via}>
                                this account paid {accountLink(path.via)} {sideText(path.out)}; it paid the counterpart{" "}
                                {sideText(path.back)}
                              </span>
                            ))}
                      </td>
                      <td className="l" data-label="Observed">
                        <span className={label.tone === "amber" ? "chip amber" : "chip"}>{label.label}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="note">
            Payments in this window only, in the assets the board adds up. Each account id opens that account&apos;s
            page. Two services that buy from each other look the same, so this is a prompt to look and nothing more.
          </p>
        </>
      )}

      <EvidenceGraph input={graphFromAccount(view)} network={network} window={view.window} />

      <h2 className="section">Counterparties</h2>
      {counterparties.length === 0 ? (
        <div className="card">
          <p>No payers in this window.</p>
        </div>
      ) : (
        <ShowMore total={shown.length} limit={FOLDED_ROWS} noun="payers">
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
              <tr key={c.payer} className={i >= FOLDED_ROWS ? "more" : undefined}>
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
                    <span className="chip green">Clean</span>
                  )}
                  {c.cluster && " "}
                  {c.cluster && (
                    <Ext
                      href={
                        c.cluster.evidenceTs
                          ? hashscanTx(network, c.cluster.evidenceTs)
                          : hashscanAccount(network, c.cluster.creator)
                      }
                    >
                      <span
                        className="chip amber"
                        title={
                          c.cluster.steps === 0
                            ? "This payer created the others in its cluster."
                            : c.cluster.steps === 1
                              ? `Created by ${c.cluster.creator}.`
                              : `Traces back to ${c.cluster.creator}.`
                        }
                      >
                        Cluster of {formatCount(c.cluster.size)} ↗
                      </span>
                    </Ext>
                  )}
                  {twoWayByPayer.has(c.payer) && (
                    <>
                      {" "}
                      <span className={twoWayByPayer.get(c.payer)!.observed ? "chip amber" : "chip"}>
                        {twoWayByPayer.get(c.payer)!.observed ? "2-way flow" : "Too new"}
                      </span>
                    </>
                  )}
                  {singleSellerPayers.has(c.payer) && (
                    <>
                      {" "}
                      <span className="chip amber">Captive payer</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        </ShowMore>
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
                    <NextLink href={reportHref(r.id)}>reviewed: read the report</NextLink>
                  </dd>
                </>
              )}
            </dl>
          ))
        )}
        <div className="actions">
          <NextLink className="btn" href={orderHref(books.accountId, network, view.window)}>
            Order a review of this account
          </NextLink>
          <span className="note" style={{ margin: 0 }}>
            Anyone can order one. Buying a report never changes rank or bucket. Works on Hedera testnet; mainnet is not live yet.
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
