import { INDICATOR_VERSION, wasScanned } from "@fortune402/books";
import { Suspense } from "react";
import type { Network } from "@fortune402/shared";
import { Ago } from "@/components/Ago";
import { BoardLoading } from "@/components/BoardLoading";
import { BoardTable } from "@/components/BoardTable";
import { Info } from "@/components/Info";
import { Live } from "@/components/Live";
import { NetworkTabs, WindowTabs } from "@/components/Shell";
import { Ticks } from "@/components/Ticks";
import { Welcome } from "@/components/Welcome";
import { DEFAULT_NETWORK, DEFAULT_WINDOW, getBoard, parseNetwork, parseWindow, type Board as BoardData, type WindowKey } from "@/lib/data";
import Link from "next/link";
import { accountHref, boardHref, formatTs, moneyText, plural } from "@/lib/format";
import { orderHref } from "@/lib/paid";

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Seconds between two reads of the ledger while the board is open. */
const REFRESH_S = 60;

/** Which facilitators were actually scanned, and how far the data goes, as bullets. */
function Coverage({ board }: { board: BoardData }) {
  if (!board.connected) return <span>No data source is connected.</span>;
  const where = `Hedera ${board.network}`;
  if (board.facilitators.length === 0 || board.watermark === null) {
    return <span>No facilitator has been scanned on {where}.</span>;
  }
  const scanned = board.facilitators.filter(wasScanned);
  const waiting = board.facilitators.filter((f) => !wasScanned(f));
  const lines = [
    scanned.length === 0 ? "Facilitators: none scanned yet" : `Facilitators: ${scanned.map((f) => f.name).join(", ")}`,
    ...(waiting.length > 0 ? [`Not scanned yet: ${waiting.map((f) => f.name).join(", ")}`] : []),
    `Data through ${formatTs(board.watermark)}`,
    `Rules v${board.ruleVersion ?? "?"} · intermediary list v${board.intermediaryListVersion ?? "?"} · indicators v${INDICATOR_VERSION}`,
    board.network === "mainnet" ? "Amounts in HBAR and USDC; USD values are not computed yet" : "Amounts in HBAR and USDC",
    "Ranked by revenue from independent payers, then by revenue from clustered payers",
  ];
  return (
    <>
      <span className="tip-head">What the board reads</span>
      {lines.map((l) => (
        <span key={l} className="tip-line">
          • {l}
        </span>
      ))}
      <span className="tip-foot">Refreshes every {REFRESH_S} s</span>
    </>
  );
}

export default async function BoardPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const network = parseNetwork(params.network) ?? DEFAULT_NETWORK;
  const window = parseWindow(params.window) ?? DEFAULT_WINDOW;
  // The skeleton shows while the ledger is read; a new network or window shows it again.
  return (
    <Suspense key={`${network}/${window}`} fallback={<BoardLoading />}>
      <Board network={network} window={window} />
    </Suspense>
  );
}

async function Board({ network, window }: { network: Network; window: WindowKey }) {
  const board = await getBoard(network, window);

  const controls = (
    <div className="board-controls">
      <NetworkTabs current={network} href={(n) => boardHref(n, window)} />
      <WindowTabs current={window} href={(w) => boardHref(network, w)} />
    </div>
  );
  const live = (
    <span className="live-wrap">
      {board.watermark && (
        <span className="data-through" title={`Every payment settled up to ${formatTs(board.watermark)} is counted`}>
          <Ago ts={board.watermark} prefix="Data through " />
        </span>
      )}
      <Live seconds={REFRESH_S} />
      <Info label="Coverage" content={<Coverage board={board} />} small />
    </span>
  );

  const sideColumn = (
    <>
          <section className="card review-card">
        <h2>Review any account</h2>
        <Ticks items={["One x402 payment", "Every transfer, with evidence", "Report hash on HCS", "Rank never changes"]} />
        <div className="actions">
          <Link className="btn primary" href={orderHref(null, network, window)}>
            Order a review
          </Link>
        </div>
      </section>
      <div className="fine-print">
        <p>
          Run by the CPA agent, a hackathon entry itself: not ranked, and a report never changes rank.
          {board.operator && (
            <>
              {" "}
              Its account on Hedera {network} is{" "}
              <Link className="mono" href={accountHref(network, board.operator.books.accountId, window)}>
                {board.operator.books.accountId}
              </Link>
              ; it received{" "}
              {moneyText(network, { raw: board.operator.books.externalRaw, usd: board.operator.books.externalUsd })}{" "}
              from {plural(board.operator.books.payerCount, "independent payer", "independent payers")} in this
              window.
            </>
          )}{" "}
          <Link href="/cpa">Its books</Link>
        </p>
        <p>Built on Hedera. Fortune 402 is not affiliated with, sponsored by or endorsed by Hedera Hashgraph, LLC.</p>
      </div>
    </>
  );

  return (
    <div className="wrap">
      <h1 className="sr-only">Fortune 402, the board</h1>
      <Welcome />

      {board.connected && board.rows.length > 0 ? (
        <BoardTable network={network} window={window} rows={board.rows} controls={controls} live={live} aside={sideColumn} />
      ) : (
        <>
          <div className="board-bar">
            {controls}
            {live}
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
              ) : (
                <div className="card empty">
                  <h2>Nothing in this window yet</h2>
                  {board.watermark === null ? (
                    <p>No facilitator has been scanned on Hedera {network}, so no settlements are known.</p>
                  ) : board.operator ? (
                    <p>
                      The only account paid over x402 on Hedera {network} in this window is the one that runs this
                      board, and it is not ranked.
                    </p>
                  ) : (
                    <p>
                      No x402 settlements were seen on Hedera {network} between the start of this window and{" "}
                      {formatTs(board.watermark)}. Try a longer window or the other network.
                    </p>
                  )}
                </div>
              )}
            </main>
            <aside>{sideColumn}</aside>
          </div>
        </>
      )}
    </div>
  );
}
