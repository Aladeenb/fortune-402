import { INDICATOR_VERSION, wasScanned } from "@fortune402/books";
import { BoardTable } from "@/components/BoardTable";
import { Footer, Masthead, NetworkTabs, WindowTabs } from "@/components/Shell";
import { Snippet } from "@/components/Snippet";
import { DEFAULT_NETWORK, DEFAULT_WINDOW, getBoard, parseNetwork, parseWindow, type Board } from "@/lib/data";
import Link from "next/link";
import { accountHref, boardHref, formatTs, moneyText, plural } from "@/lib/format";
import { INDICATOR_DEFINITIONS, INDICATOR_NOTE } from "@/lib/labels";

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Which facilitators were actually scanned, and how far the data goes. */
function coverage(board: Board): string {
  if (!board.connected) return "No data source is connected";
  const where = `Hedera ${board.network}`;
  if (board.facilitators.length === 0 || board.watermark === null) {
    return `Coverage: no facilitator has been scanned on ${where}`;
  }
  const scanned = board.facilitators.filter(wasScanned);
  const waiting = board.facilitators.filter((f) => !wasScanned(f));
  const parts = [
    scanned.length === 0
      ? "Coverage: no facilitator scanned yet"
      : `Coverage: ${plural(scanned.length, "facilitator", "facilitators")} scanned (${scanned.map((f) => f.name).join(", ")})`,
  ];
  if (waiting.length > 0) parts.push(`not scanned yet: ${waiting.map((f) => f.name).join(", ")}`);
  parts.push(`data through ${formatTs(board.watermark)}`);
  parts.push(
    `rules v${board.ruleVersion ?? "?"}, intermediary list v${board.intermediaryListVersion ?? "?"}, indicators v${INDICATOR_VERSION}`,
  );
  parts.push(
    board.network === "mainnet"
      ? `${where}, in HBAR and USDC units (USD values are not computed yet)`
      : `${where}, in HBAR and USDC units`,
  );
  return parts.join(" · ");
}

export default async function BoardPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const network = parseNetwork(params.network) ?? DEFAULT_NETWORK;
  const window = parseWindow(params.window) ?? DEFAULT_WINDOW;
  const board = await getBoard(network, window);

  return (
    <div className="wrap">
      <Masthead>
        Observed x402 revenue on Hedera, with related-party payments set aside and the evidence attached.
      </Masthead>

      <div className="bar">
        <NetworkTabs current={network} href={(n) => boardHref(n, window)} />
        <WindowTabs current={window} href={(w) => boardHref(network, w)} />
        <div className="meta">{coverage(board)}</div>
      </div>

      <div className="grid">
        <main>
          {!board.connected ? (
            <div className="card empty">
              <h2>No data source is connected</h2>
              <p>
                This board shows payments read from the Hedera mirror node. Its database or snapshot is not
                connected right now, so there is nothing to show. No figures are invented in its place.
              </p>
            </div>
          ) : board.rows.length === 0 ? (
            <div className="card empty">
              <h2>Nothing in this window yet</h2>
              {board.watermark === null ? (
                <p>No facilitator has been scanned on Hedera {network}, so no settlements are known.</p>
              ) : board.operator ? (
                <p>
                  The only account paid over x402 on Hedera {network} in this window is the one that runs this board,
                  and it is not ranked. See the operator disclosure.
                </p>
              ) : (
                <p>
                  No x402 settlements were seen on Hedera {network} between the start of this window and{" "}
                  {formatTs(board.watermark)}. Try a longer window or the other network.
                </p>
              )}
            </div>
          ) : (
            <>
              <BoardTable network={network} window={window} rows={board.rows} />
              <p className="note">
                Ranked by external revenue from payers that are not in a cluster, then by revenue from clustered
                payers; a cluster is two or more payers created by one account, and it counts as one independent
                payer.
              </p>
              <p className="note narrow-only">
                Tap an agent for its related-party figure, what it paid out and its evidence.
              </p>
            </>
          )}
          {board.connected && (
            <>
              <p className="note">
                These are payments settled through the facilitators named above, as observed on the ledger. The
                absence of a link is not proof that payers are independent. Related-party covers self-tests: most
                of it is a team testing its own service. Account ids and evidence link to HashScan.
              </p>
              <p className="note">
                Amber chips are indicators. {INDICATOR_DEFINITIONS.join(" ")} {INDICATOR_NOTE} R3 and R5 are not
                computed yet.
              </p>
            </>
          )}
        </main>

        <aside>
          <section className="card">
            <h2>Get a review report</h2>
            <p>
              Your agent pays once over x402 and gets a full cash-flow review of its account. When the account
              pays for its own report, the report&apos;s hash is published on HCS. This works on Hedera testnet
              through this site; Hedera mainnet is not live yet. In outline:
            </p>
            <Snippet subject="0.0.YOUR_ACCOUNT" window={window} />
          </section>

          <section className="card">
            <h2>Operator disclosure</h2>
            <p>
              This board is run by the CPA agent, which is also a hackathon entry. It is listed here, not in the
              ranking.
            </p>
            {board.operator && (
              <p>
                On Hedera {network} its account is{" "}
                <Link className="mono" href={accountHref(network, board.operator.books.accountId, window)}>
                  {board.operator.books.accountId}
                </Link>
                . In this window it received{" "}
                {moneyText(network, { raw: board.operator.books.externalRaw, usd: board.operator.books.externalUsd })}{" "}
                from {plural(board.operator.books.payerCount, "independent payer", "independent payers")}, under the
                same rules as every other account.
              </p>
            )}
            <p>
              The CPA agent sells review reports on Hedera testnet. Its own ledger is partly built, and its books
              are not shown here yet.
            </p>
          </section>
        </aside>
      </div>

      <Footer />
    </div>
  );
}
