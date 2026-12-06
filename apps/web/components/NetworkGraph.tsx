import type { Network } from "@fortune402/shared";
import type { WindowKey } from "@/lib/data";
import { accountHref, formatCount, plural } from "@/lib/format";
import type { NetLayout, NetStats, PlacedNode } from "@/lib/network-graph";

interface Props {
  layout: NetLayout;
  network: Network;
  window: WindowKey;
  stats: NetStats;
  /** One group only: crop the drawing to it, centre it, and drop its frame. */
  fit?: boolean;
}

function role(n: PlacedNode): string {
  if (n.center) return "the agent on this page";
  if (n.operator) return "the CPA agent that runs this board";
  if (n.sells && n.buys) return "sells and buys";
  return n.sells ? "sells" : "buys";
}

function nodeTitle(n: PlacedNode): string {
  const parts = [`${n.id}: ${role(n)}`];
  if (n.received > 0) parts.push(`received ${plural(n.received, "payment", "payments")}`);
  if (n.made > 0) parts.push(`made ${plural(n.made, "payment", "payments")}`);
  return parts.join(", ");
}

function nodeClass(n: PlacedNode): string {
  if (n.center) return "ng-node center";
  if (n.operator) return "ng-node op";
  if (n.sells && n.buys) return "ng-node both";
  return n.sells ? "ng-node seller" : "ng-node buyer";
}

/**
 * The whole x402 economy of one window as one picture: a node per account, an arrow per
 * payer and payee. Plain SVG rendered on the server; every node is a link to its account
 * page. Connected groups are drawn in their own squares, largest first.
 */
export function NetworkGraph({ layout, network, window, stats, fit = false }: Props) {
  const frame = fit && layout.groups[0] ? layout.groups[0] : null;
  const box = frame ? `${frame.x - 4} ${frame.y - 4} ${frame.size + 8} ${frame.size + 8}` : `-4 -4 ${layout.width + 8} ${layout.height + 8}`;
  const label =
    `Graph of ${plural(stats.accounts, "account", "accounts")} and ${plural(stats.links, "payment link", "payment links")}: ` +
    `${formatCount(stats.both)} accounts both sell and buy, ${formatCount(stats.agentToAgent)} links go from one seller to another, ` +
    `${formatCount(stats.related)} were set aside by the rules, ${formatCount(stats.twoWayPairs)} pairs pay each other.`;
  return (
    <section className="card ng">
      <NetworkLegend />
      <svg
        className="ng-svg"
        viewBox={box}
        style={frame ? { maxWidth: Math.round(frame.size * 1.25), margin: "0 auto", minWidth: 0 } : undefined}
        role="img"
        aria-label={label}
      >
        <defs>
          {(["payment", "related", "two-way", "create"] as const).map((k) => (
            <marker
              key={k}
              id={`ng-arrow-${k}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M0,0L10,5L0,10z" className={`ng-head ${k}`} />
            </marker>
          ))}
        </defs>
        {!frame && layout.groups.map((g) => (
          <rect key={`${g.x},${g.y}`} x={g.x} y={g.y} width={g.size} height={g.size} rx="12" className="ng-group" />
        ))}
        <g>
          {layout.creations.map((c) => (
            <line
              key={`c${c.creator}>${c.account}`}
              x1={c.x1}
              y1={c.y1}
              x2={c.x2}
              y2={c.y2}
              className="ng-create"
              markerEnd="url(#ng-arrow-create)"
            />
          ))}
        </g>
        <g>
          {layout.edges.map((e) => (
            <line
              key={`${e.payer}>${e.payee}`}
              x1={e.x1}
              y1={e.y1}
              x2={e.x2}
              y2={e.y2}
              strokeWidth={e.width}
              className={`ng-edge ${e.kind}`}
              markerEnd={`url(#ng-arrow-${e.kind})`}
            >
              <title>{`${e.payer} paid ${e.payee} ${plural(e.payments, "time", "times")}`}</title>
            </line>
          ))}
        </g>
        <g>
          {layout.nodes.map((n) => (
            <a key={n.id} href={accountHref(network, n.id, window)} className={nodeClass(n)}>
              <title>{nodeTitle(n)}</title>
              <circle cx={n.x} cy={n.y} r={n.r} />
            </a>
          ))}
        </g>
        {/* Labels last, so no circle covers one. */}
        <g aria-hidden="true">
          {layout.nodes
            .filter((n) => n.label)
            .map((n) => (
              <g key={`l${n.id}`} className={nodeClass(n)}>
                <text x={n.x + n.r + 4} y={n.y + 4}>
                  {n.operator && !n.center ? `CPA ${n.id}` : n.id}
                </text>
              </g>
            ))}
        </g>
      </svg>
      {layout.hidden.groups > 0 && (
        <p className="ng-note">
          Not drawn: {plural(layout.hidden.groups, "small group", "small groups")} with{" "}
          {plural(layout.hidden.accounts, "account", "accounts")} in all, each a seller with one or two payers and no tie
          to anyone else. They are on the board.
        </p>
      )}
    </section>
  );
}

/** What each mark means. Shared by the still and the live drawing. */
export function NetworkLegend() {
  return (
      <ul className="ng-legend" aria-label="Legend">
        <li>
          <svg width="18" height="18" aria-hidden="true">
            <circle cx="9" cy="9" r="7" className="ng-swatch both" />
          </svg>
          Sells and buys
        </li>
        <li>
          <svg width="18" height="18" aria-hidden="true">
            <circle cx="9" cy="9" r="7" className="ng-swatch seller" />
          </svg>
          Sells only; bigger means more payments received
        </li>
        <li>
          <svg width="18" height="18" aria-hidden="true">
            <circle cx="9" cy="9" r="3.5" className="ng-swatch buyer" />
          </svg>
          Buys only
        </li>
        <li>
          <svg width="28" height="18" aria-hidden="true">
            <line x1="2" y1="9" x2="26" y2="9" className="ng-edge payment" />
          </svg>
          Payment, payer to payee
        </li>
        <li>
          <svg width="28" height="18" aria-hidden="true">
            <line x1="2" y1="9" x2="26" y2="9" className="ng-edge related" />
          </svg>
          Set aside: related accounts
        </li>
        <li>
          <svg width="28" height="18" aria-hidden="true">
            <line x1="2" y1="9" x2="26" y2="9" className="ng-edge two-way" />
          </svg>
          Money both ways
        </li>
        <li>
          <svg width="28" height="18" aria-hidden="true">
            <line x1="2" y1="9" x2="26" y2="9" className="ng-create" />
          </svg>
          One account created the other
        </li>
      </ul>
  );
}
