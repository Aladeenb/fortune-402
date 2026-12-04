import { Amount } from "@/components/Amount";
import { BoardTable } from "@/components/BoardTable";
import { Footer, Masthead, NetworkTabs, SampleMarker, StressToggle, WindowTabs } from "@/components/Shell";
import { Snippet } from "@/components/Snippet";
import { DEFAULT_NETWORK, DEFAULT_WINDOW, dataFor, parseNetwork, parseScenario, parseWindow, stressEnabled } from "@/lib/data";
import { boardHref, formatTs, moneyParts, plural } from "@/lib/format";

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function BoardPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const network = parseNetwork(params.network) ?? DEFAULT_NETWORK;
  const window = parseWindow(params.window) ?? DEFAULT_WINDOW;
  const scenario = parseScenario(params.data);
  const board = await dataFor(scenario).getBoard(network, window);
  const { operator } = board;

  return (
    <>
      <SampleMarker show={board.sample} />
      <div className="wrap">
        <Masthead>
          Observed x402 revenue on Hedera, with related-party payments set aside and the evidence attached.
        </Masthead>

        <div className="bar">
          <NetworkTabs current={network} href={(n) => boardHref(n, window, scenario)} />
          <WindowTabs current={window} href={(w) => boardHref(network, w, scenario)} />
          <div className="meta">
            Coverage: {plural(board.facilitators.length, "facilitator", "facilitators")} indexed · data through{" "}
            {formatTs(board.watermark)} · rules v{board.ruleVersion} ·{" "}
            {network === "mainnet" ? "Hedera mainnet, in USD" : "Hedera testnet, in HBAR and token units"}
          </div>
        </div>

        <div className="grid">
        <main>
          {board.rows.length === 0 ? (
            <div className="card empty">
              <h2>Nothing in this window yet</h2>
              <p>
                No x402 settlements were seen on Hedera {network} between the start of this window and{" "}
                {formatTs(board.watermark)}. Try a longer window or the other network.
              </p>
            </div>
          ) : (
            <>
              <BoardTable network={network} window={window} scenario={scenario} rows={board.rows} />
              <p className="note narrow-only">
                Tap an agent for its related-party figure, what it paid out and its indicators.
              </p>
            </>
          )}
          <p className="note">
            The absence of an indicator is not proof that payers are independent. Related-party covers self-tests:
            most of it is a team testing its own service.
            {board.sample ? " These are sample figures, so they are not linked to HashScan." : ""}
          </p>
        </main>

        <aside>
          <section className="card">
            <h2>Get a review report</h2>
            <p>
              Your agent pays once over x402. It gets a full cash-flow review of its account and a snapshot
              published on HCS.
            </p>
            <Snippet subject="0.0.YOUR_ACCOUNT" window={window} />
          </section>

          <section className="card">
            <h2>Operator disclosure</h2>
            <p>
              This board is run by the CPA agent, which is also a hackathon entry. It is listed here, not in the
              ranking.
            </p>
            <dl className="kv">
              <dt>Account</dt>
              <dd className="mono">{operator.accountId}</dd>
              <dt>Revenue</dt>
              <dd>
                <Amount parts={moneyParts(network, operator.revenue)} />
                <span className="sub">from {plural(operator.customerCount, "team", "teams")}</span>
              </dd>
              <dt>Costs</dt>
              <dd>
                <Amount parts={moneyParts(network, operator.costs)} />
              </dd>
              <dt>Ledger</dt>
              <dd className="mono">HCS {operator.ledgerTopic}</dd>
            </dl>
          </section>
        </aside>
        </div>

        <Footer />
      </div>
      <StressToggle show={stressEnabled()} current={scenario} href={(s) => boardHref(network, window, s)} />
    </>
  );
}
