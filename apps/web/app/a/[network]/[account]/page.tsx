import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccountDetail } from "@/components/AccountDetail";
import { CopyButton } from "@/components/CopyButton";
import { Footer, Masthead, SampleMarker, StressToggle, WindowTabs } from "@/components/Shell";
import { DEFAULT_WINDOW, dataFor, isAccountId, parseNetwork, parseScenario, parseWindow, stressEnabled } from "@/lib/data";
import { accountHref, boardHref, cleanName, formatTs } from "@/lib/format";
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

  const scenario = parseScenario(search.data);
  const view = await dataFor(scenario).getAccount(network, accountId, window);
  if (!view) notFound();
  const { books } = view;

  return (
    <>
      <SampleMarker show={view.sample} />
      <div className="wrap">
        <Masthead small>
          Hedera {network} · <span className="mono">{books.accountId}</span> ·{" "}
          <span dir="auto">{cleanName(view.name) ?? "unclaimed"}</span> ·{" "}
          {view.reviewed ? "reviewed" : "unreviewed"} · window {formatTs(books.windowStart)} to{" "}
          {formatTs(books.windowEnd)}
        </Masthead>

        <div className="bar">
          <Link className="btn" href={boardHref(network, window, scenario)}>
            ← Board
          </Link>
          <WindowTabs current={window} href={(w) => accountHref(network, accountId, w, scenario)} />
          <CopyButton value={books.accountId} done="Account id copied">
            Copy account id
          </CopyButton>
        </div>

        <main>
          <AccountDetail view={view} />
        </main>

        <Footer>
          <p>
            Limits of this page: it shows payments settled through the indexed facilitators. It cannot see
            ownership off the ledger, refunds made elsewhere, or costs paid through other rails. No link found is
            not proof of independence.
          </p>
        </Footer>
      </div>
      {/* A stress account exists in one data set only, so the switch goes back to the board. */}
      <StressToggle show={stressEnabled()} current={scenario} href={(s) => boardHref(network, window, s)} />
    </>
  );
}
