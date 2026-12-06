import "@/app/network.css";
import type { Network } from "@fortune402/shared";
import type { WindowKey } from "@/lib/data";
import { formatCount, plural } from "@/lib/format";
import { accountHref } from "@/lib/format";
import { layoutNetwork, type NetModel } from "@/lib/network-graph";
import { AgentGraphLive, type LiveNode } from "./AgentGraphLive";
import { NetworkLegend } from "./NetworkGraph";

/** Width of the drawing in px. It scales down with the column. */
const WIDTH = 900;

/**
 * The agent's place in the x402 economy: the agent in the middle, every account it was paid
 * by or paid, and who those accounts trade with in turn. Each account links to its own page,
 * so a reader can walk from agent to agent.
 */
export function AgentGraph({ model, network, window }: { model: NetModel | null; network: Network; window: WindowKey }) {
  if (!model || model.nodes.length < 2) return null;
  const center = model.nodes.find((n) => n.center);
  const s = model.stats;
  const layout = layoutNetwork(model, { width: WIDTH, minGroup: 1, maxGroups: 1, labels: 6 });
  const frame = layout.groups[0];
  if (!frame) return null;
  const paidBy = model.edges.filter((e) => e.payee === center?.id).length;
  const paid = model.edges.filter((e) => e.payer === center?.id).length;
  return (
    <section>
      <div className="ng-head-row">
        <h2 className="section">Who this agent trades with</h2>
        <span className="ng-note">
          Paid by {plural(paidBy, "account", "accounts")} · paid {plural(paid, "account", "accounts")} ·{" "}
          {formatCount(s.accounts)} accounts within two steps
        </span>
      </div>
      <div className="card ng">
        <NetworkLegend />
        <AgentGraphLive
          size={frame.size}
          nodes={layout.nodes.map((n) => ({
            id: n.id,
            x: n.x - frame.x,
            y: n.y - frame.y,
            r: n.r,
            kind: n.center ? "center" : n.operator ? "operator" : n.sells && n.buys ? "both" : n.sells ? "seller" : "buyer",
            received: n.received,
            made: n.made,
            label: n.label,
            href: accountHref(network, n.id, window),
          } satisfies LiveNode))}
          edges={layout.edges.map((e) => ({ payer: e.payer, payee: e.payee, payments: e.payments, kind: e.kind, width: e.width }))}
          creations={layout.creations.map((c) => ({ creator: c.creator, account: c.account }))}
        />
      </div>
    </section>
  );
}
