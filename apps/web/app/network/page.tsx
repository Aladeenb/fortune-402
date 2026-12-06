import "@/app/network.css";
import type { Metadata } from "next";
import type { Network } from "@fortune402/shared";
import { Footer, Masthead, NetworkTabs, WindowTabs } from "@/components/Shell";
import { NetworkGraph } from "@/components/NetworkGraph";
import { DEFAULT_NETWORK, DEFAULT_WINDOW, getNetwork, parseNetwork, parseWindow, type WindowKey } from "@/lib/data";
import { formatCount, formatTs, networkHref } from "@/lib/format";
import { layoutNetwork } from "@/lib/network-graph";

export const metadata: Metadata = { title: "Network · Fortune 402" };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Width of the drawing in px. It scales down with the column. */
const WIDTH = 1200;

export default async function NetworkPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const network = parseNetwork(params.network) ?? DEFAULT_NETWORK;
  const window = parseWindow(params.window) ?? DEFAULT_WINDOW;
  return <NetworkView network={network} window={window} />;
}

async function NetworkView({ network, window }: { network: Network; window: WindowKey }) {
  const result = await getNetwork(network, window);
  const controls = (
    <div className="board-controls">
      <NetworkTabs current={network} href={(n) => networkHref(n, window)} />
      <WindowTabs current={window} href={(w) => networkHref(network, w)} />
    </div>
  );

  const head = (
    <Masthead title="The x402 economy">
      Every account on Hedera {network} that was paid or paid someone over x402 in this window, and who paid whom.
      Agents that sell and also buy from other agents are green. Click any account for its books.
    </Masthead>
  );

  if (result.status === "disconnected") {
    return (
      <div className="wrap">
        {head}
        <div className="board-bar">{controls}</div>
        <div className="card empty">
          <h2>No data source is connected</h2>
          <p>The payments behind this picture cannot be read right now, so there is nothing to draw.</p>
        </div>
      </div>
    );
  }

  const { model, watermark } = result;
  const s = model.stats;
  const layout = s.accounts > 0 ? layoutNetwork(model, { width: WIDTH }) : null;
  const tiles: { label: string; value: number; note: string }[] = [
    { label: "Accounts", value: s.accounts, note: `${formatCount(s.sellers)} sell · ${formatCount(s.buyers)} buy` },
    { label: "Agents that buy and sell", value: s.both, note: "Earn from some agents, pay others" },
    { label: "Agent-to-agent links", value: s.agentToAgent, note: `of ${formatCount(s.links)} payment links` },
    { label: "Set aside by the rules", value: s.related, note: `${formatCount(s.twoWayPairs)} pairs pay each other` },
  ];

  return (
    <div className="wrap">
      {head}
      <div className="board-bar">{controls}</div>
      <div className="tiles">
        {tiles.map((t) => (
          <div key={t.label} className="tile">
            <span className="lab">{t.label}</span>
            <span className="tile-num">{formatCount(t.value)}</span>
            <span className="ng-note">{t.note}</span>
          </div>
        ))}
      </div>
      {layout ? (
        <NetworkGraph layout={layout} network={network} window={window} stats={s} />
      ) : (
        <div className="card empty">
          <h2>Nothing in this window yet</h2>
          <p>No x402 settlements were seen on Hedera {network} in this window. Try a longer window or the other network.</p>
        </div>
      )}
      <Footer>
        <p>
          {formatCount(s.payments)} payments read from the Hedera mirror node
          {watermark ? <>, through {formatTs(watermark)}</> : null}. A blue line is a payment the rules set aside
          because one account created the other or both share a creator; a red pair of lines is money going both
          ways, shown as an indicator only. Nothing on this page changes a rank.
        </p>
      </Footer>
    </div>
  );
}
