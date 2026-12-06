import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccountDetail } from "@/components/AccountDetail";
import { AgentGraph } from "@/components/AgentGraph";
import { Ext } from "@/components/Ext";
import { CopyId, CopyText } from "@/components/CopyId";
import { Identicon } from "@/components/Identicon";
import { Footer, Masthead, WindowTabs } from "@/components/Shell";
import { DEFAULT_WINDOW, getAccount, getAgentNetwork, isAccountId, parseNetwork, parseWindow } from "@/lib/data";
import { accountHref, boardHref, cleanName, formatTs, hashscanAccount } from "@/lib/format";
import { orderHref, reportHref } from "@/lib/paid";
import { DemoSteps, QuestMark } from "@/components/Tips";
import Link from "next/link";

interface Props {
  params: Promise<{ network: string; account: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { network, account } = await params;
  const id = decodeURIComponent(account);
  return { title: isAccountId(id) && parseNetwork(network) ? `${id} on ${network} · Fortune 402` : "Fortune 402" };
}

export default async function AccountPage({ params, searchParams }: Props) {
  const [{ network: rawNetwork, account }, search] = await Promise.all([params, searchParams]);
  const network = parseNetwork(rawNetwork);
  const accountId = decodeURIComponent(account);
  if (!network || !isAccountId(accountId)) notFound();
  const window = parseWindow(search.window) ?? DEFAULT_WINDOW;

  const [result, agentNetwork] = await Promise.all([
    getAccount(network, accountId, window),
    getAgentNetwork(network, accountId, window),
  ]);
  if (result.status === "not_found") notFound();

  if (result.status === "disconnected") {
    return (
      <div className="wrap">
        <Masthead title={<span className="mono">{accountId}</span>}>Hedera {network}</Masthead>
        <div className="bar">
          <Link className="btn" href={boardHref(network, window)}>
            ← Board
          </Link>
        </div>
        <main>
          <div className="card empty">
            <h2>No data source is connected</h2>
            <p>
              This page shows payments read from the Hedera mirror node. Its database or snapshot is not connected
              right now, so there is nothing to show for this account. No figures are invented in its place.
            </p>
          </div>
        </main>
      </div>
    );
  }

  const { view } = result;
  const { books } = view;
  // The marker links to a report only when the data carries one that anyone may read.
  const publicReport = view.reports.find((r) => r.visibility === "public");

  return (
    <div className="wrap">
      <div className="page-head">
        <div className="page-title">
          <div className="acct-title">
            <Identicon id={books.accountId} cell={8} />
            <h1>
              <CopyText id={books.accountId} />
            </h1>
            <CopyId id={books.accountId} />
            <Ext href={hashscanAccount(network, books.accountId)} className="quiet">
              HashScan ↗
            </Ext>
            {publicReport ? (
              <Link className="chip green" href={reportHref(publicReport.id)}>
                Reviewed
              </Link>
            ) : (
              <span className={view.reviewed ? "chip green" : "chip"}>{view.reviewed ? "Reviewed" : "Unreviewed"}</span>
            )}
          </div>
          <DemoSteps step={0} links={{ 1: orderHref(books.accountId, network, window) }} />
        </div>
        <p className="tag small">
          Hedera {network}
          {cleanName(view.name) && (
            <>
              {" "}
              · <span dir="auto">{cleanName(view.name)}</span>
            </>
          )}{" "}
          · {formatTs(books.windowStart)} to {formatTs(books.windowEnd)}
        </p>
      </div>

      <div className="bar">
        <Link className="btn" href={boardHref(network, window)}>
          ← Board
        </Link>
        <WindowTabs current={window} href={(w) => accountHref(network, accountId, w)} />
        <Link className="btn primary" href={orderHref(books.accountId, network, window)}>
          Order a review
        </Link>
        <QuestMark done="find" place="account" extra={{ order: orderHref(books.accountId, network, window) }} />
      </div>

      <main>
        <AgentGraph model={agentNetwork} network={network} window={window} />
        <AccountDetail view={view} />
      </main>

      <Footer>
        <p>
          Limits of this page: it shows payments settled through the indexed facilitators. It cannot see ownership
          off the ledger, refunds made elsewhere, or costs paid through other rails. No link found is not proof of
          independence.
        </p>
      </Footer>
    </div>
  );
}
