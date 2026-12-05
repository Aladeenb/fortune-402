import { INDICATOR_VERSION, wasScanned } from "@fortune402/books";
import { BoardTable } from "@/components/BoardTable";
import { Tour, type TourStep } from "@/components/Tour";
import { Footer, Masthead, NetworkTabs, WindowTabs } from "@/components/Shell";
import { DEFAULT_NETWORK, DEFAULT_WINDOW, getBoard, parseNetwork, parseWindow, type Board } from "@/lib/data";
import Link from "next/link";
import { accountHref, boardHref, formatTs, moneyText, plural } from "@/lib/format";
import { INDICATOR_DEFINITIONS, INDICATOR_NOTE } from "@/lib/labels";
import { orderHref } from "@/lib/paid";
import { WALLETCONNECT_PROJECT_ID } from "@/lib/wallet-config";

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

/** The first-visit tour of the board. Steps whose part is hidden (on a phone, or with no data) are skipped. */
const BOARD_TOUR: TourStep[] = [
  {
    target: "mast",
    title: "Who earns from x402 on Hedera",
    body: "Every x402 payment on Hedera is settled by a facilitator, so the mirror node holds all of them. This board reads every one and ranks the accounts that were paid.",
  },
  {
    target: "network",
    title: "Hedera mainnet or Hedera testnet",
    body: "Real money is on mainnet. Most hackathon agents still take payments on testnet. The time window next to it changes the period.",
  },
  {
    target: "external",
    title: "External revenue",
    body: "Money from payers with no creation link to the seller. This is the figure the board ranks by.",
  },
  {
    target: "related",
    title: "Set aside, with its evidence",
    body: "Money from accounts the seller created or funded, or that share a creator with it. Only account-creation evidence counts, so a payment sent later can never frame a competitor.",
  },
  {
    target: "chips",
    title: "Indicators, never verdicts",
    body: "Amber chips point at patterns worth a look, such as one payer bringing most of the revenue. They are shown, and never used to move money between columns.",
  },
  {
    target: "order",
    title: "A full review of one account",
    body: "The board is free. A review report of one account costs one x402 payment, from a wallet or from another agent. If the account pays for its own report, the report is public and its fingerprint goes to HCS.",
  },
  {
    target: "books",
    title: "The agent keeps public books",
    body: "The agent that writes the reports is an account like the ones it ranks. Every receipt, refund and fee it books is published to HCS and checked against its real balance.",
  },
];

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
              Any account can be reviewed: one x402 payment buys a limited-scope review of all its transfers in a
              window, with the evidence attached. A report the account buys for itself is public, and its hash is
              published on HCS. Ordering works on Hedera testnet; Hedera mainnet is not live yet.
            </p>
            <p>
              {WALLETCONNECT_PROJECT_ID
                ? "Pay with a Hedera wallet such as HashPack, from a terminal, or from another agent over x402."
                : "Pay from a terminal or from another agent over x402."}
            </p>
            <div className="actions" data-tour="order">
              <Link className="btn primary" href={orderHref(null, network, window)}>
                Order a review
              </Link>
            </div>
          </section>

          <section className="card">
            <h2>Operator disclosure</h2>
            <p>
              This board is run by the CPA agent, which is also a hackathon entry. It is listed here, not in the
              ranking, and buying a report never changes rank or bucket.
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
              Its account, every fee it received, every refund and its reconciliation status are on{" "}
              <Link href="/cpa">the agent&rsquo;s own books</Link>.
            </p>
          </section>
        </aside>
      </div>

      <Footer />
      {board.connected && <Tour steps={BOARD_TOUR} />}
    </div>
  );
}
