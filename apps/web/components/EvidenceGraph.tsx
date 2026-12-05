import "@/app/graph.css";
import { isIntermediary } from "@fortune402/books";
import type { Network } from "@fortune402/shared";
import type { ReactNode } from "react";
import type { WindowKey } from "@/lib/data";
import { accountHref, assetSymbol, formatCount, moneyText, plural } from "@/lib/format";
import {
  LINE_HEIGHT,
  layoutGraph,
  type GraphInput,
  type GraphLayout,
  type LayoutEdge,
  type LayoutNode,
  type LineRole,
} from "@/lib/graph-layout";

interface Props {
  /** Null when the data names no account to draw. */
  input: GraphInput | null;
  network: Network;
  /** The window the account links keep. */
  window?: WindowKey;
  /** True where the account under review should link to its own page (a report). */
  linkCenter?: boolean;
}

const HEADING = "Who paid, and who created whom";

/**
 * The relationships behind one account's figures, as a picture: who paid it, and which
 * account created which, where the rules found that. Plain SVG rendered on the server, so
 * it reads with no script. It draws what the tables under it list and nothing else.
 *
 * Two drawings are sent, one laid out for a wide column and one for a phone; the stylesheet
 * shows the one that fits (`graph.css`). The one that is hidden is out of the tab order.
 */
export function EvidenceGraph({ input, network, window = "hackathon", linkCenter = false }: Props) {
  const amountText = (raw: Record<string, string>): string => moneyText(network, { raw, usd: null });
  const wide = input ? layoutGraph(input, { variant: "wide", amountText }) : null;
  const narrow = input ? layoutGraph(input, { variant: "narrow", amountText }) : null;

  if (!input || !wide || !narrow || wide.empty) {
    return (
      <>
        <h2 className="section">{HEADING}</h2>
        <div className="card eg-empty">
          <p>
            Nothing to draw: no account paid this one over x402 in the window. When there are payers, each one is
            drawn here with a line to the account that created it, where the rules found one.
          </p>
        </div>
      </>
    );
  }

  const s = wide.summary;
  const symbol = (asset: string): string => assetSymbol(network, asset);
  const others = s.assets.filter((a) => a !== s.scaleAsset).map(symbol);
  const summary = [
    `${plural(s.payers, "payer", "payers")} of account ${input.center}`,
    s.hardLinked > 0 ? `${formatCount(s.hardLinked)} with a hard link` : null,
    s.clusters > 0 ? `${formatCount(s.clustered)} in ${plural(s.clusters, "payer cluster", "payer clusters")}` : null,
    s.twoWay > 0 ? `${formatCount(s.twoWay)} with money going both ways` : null,
    s.single > 0 ? `${formatCount(s.single)} that paid only this account` : null,
    s.hardLinked + s.clustered + s.twoWay + s.single === 0 ? "no link found for any of them" : null,
  ]
    .filter(Boolean)
    .join("; ");
  const label = `Graph: ${summary}. The tables below list the same facts.`;

  const has = (test: (l: GraphLayout) => boolean): boolean => test(wide) || test(narrow);
  const legend: { key: string; glyph: ReactNode; text: string }[] = [
    { key: "center", glyph: <Glyph kind="center" />, text: "The account under review (the seller)." },
    {
      key: "pay",
      glyph: <Glyph kind="pay" />,
      text: "A payment to it. The wide end is the payer; the wider the line, the more that payer paid.",
    },
  ];
  if (has((l) => l.nodes.some((n) => n.kind === "payer" && n.tone === "ink"))) {
    legend.push({ key: "plain", glyph: <Glyph kind="plain" />, text: "A payer. No link found unless a coloured line reaches it." });
  }
  if (s.hardLinked > 0) {
    legend.push({
      key: "hard",
      glyph: <Glyph kind="hard" />,
      text: "A hard link: one account created the other, or one account created both. The arrow points at the account that was created. Revenue from a blue payer is set aside as related-party or self-test.",
    });
  }
  if (has((l) => l.nodes.some((n) => n.kind === "ancestor" && !n.intermediary))) {
    legend.push({ key: "ancestor", glyph: <Glyph kind={s.hardLinked > 0 ? "ancestor" : "ancestor-amber"} />, text: "An account that paid nothing here but created accounts in the picture." });
  }
  if (s.clusters > 0) {
    legend.push({
      key: "cluster",
      glyph: <Glyph kind="cluster" />,
      text: "A payer cluster: payers created by one account. Counted as one payer; their revenue stays external.",
    });
  }
  if (s.twoWay > 0) {
    legend.push({
      key: "flow",
      glyph: <Glyph kind="flow" />,
      text: "Two-way flow: the account under review also paid this payer in the window. An indicator; it moves no revenue.",
    });
  }
  if (s.single > 0) {
    legend.push({
      key: "single",
      glyph: <Glyph kind="single" />,
      text: "A payer whose every indexed payment went to this account. An indicator; it moves no revenue.",
    });
  }
  if (has((l) => l.nodes.some((n) => n.intermediary))) {
    legend.push({
      key: "muted",
      glyph: <Glyph kind="muted" />,
      text: "An intermediary such as the testnet faucet. It creates accounts for many unrelated people, so it never makes a link.",
    });
  }
  if (s.collapsed.length > 0) {
    legend.push({ key: "group", glyph: <Glyph kind="group" />, text: "A whole cluster drawn as one node, with the number of payers in it." });
  }
  if (s.more > 0) {
    legend.push({ key: "more", glyph: <Glyph kind="more" />, text: "The remaining payers, added up. None of them has a link, a cluster or an indicator." });
  }

  return (
    <>
      <h2 className="section">{HEADING}</h2>
      <figure className="card eg">
        <Drawing layout={wide} input={input} network={network} window={window} linkCenter={linkCenter} label={label} />
        <Drawing layout={narrow} input={input} network={network} window={window} linkCenter={linkCenter} label={label} />
        <ul className="eg-legend">
          {legend.map((item) => (
            <li key={item.key}>
              {item.glyph}
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
        <figcaption className="note">
          Drawn from the same evidence as the tables below, and from nothing else. A line is not an accusation, and
          no link found is not proof of independence.{" "}
          {s.scaleAsset && others.length > 0
            ? `Line width follows the ${symbol(s.scaleAsset)} each payer paid, because amounts in two assets cannot be compared without a price${
                s.offScale > 0
                  ? `; the ${plural(s.offScale, "payer", "payers")} that paid only in ${others.join(" or ")} ${s.offScale === 1 ? "has" : "have"} the thinnest line`
                  : ""
              }.`
            : "Line width follows the amount each payer paid."}{" "}
          {s.collapsed.length > 0 &&
            `With ${plural(s.payers, "payer", "payers")} there is no room to draw each one, so ${
              s.collapsed.length === 1
                ? `the cluster of ${formatCount(s.collapsed[0]!.size)} is one node`
                : `the ${formatCount(s.collapsed.length)} largest clusters are one node each`
            }. `}
          {s.more > 0 &&
            `At most ${formatCount(s.maxPayers)} payers are drawn one by one: every payer with a link, a cluster or an indicator, then the largest of the rest. The other ${formatCount(s.more)} are added up in one node. `}
          {wide.nodes.some((n) => n.label && !n.label.shown) || narrow.nodes.some((n) => n.label && !n.label.shown)
            ? "Where labels would collide, an account id appears when its node is pointed at or focused. "
            : ""}
          Every account opens its own page.
        </figcaption>
      </figure>
    </>
  );
}

// --- one drawing -----------------------------------------------------------------------------

interface DrawingProps {
  layout: GraphLayout;
  input: GraphInput;
  network: Network;
  window: WindowKey;
  linkCenter: boolean;
  label: string;
}

const ARROW = "M0 0L-7 -3.1L-7 3.1Z";
const SMALL_ARROW = "M0 0L-5.5 -2.5L-5.5 2.5Z";

function Drawing({ layout, input, network, window, linkCenter, label }: DrawingProps) {
  const { viewBox: vb } = layout;
  const center = input.center;
  const money = (raw: Record<string, string> | null): string => moneyText(network, { raw: raw ?? {}, usd: null });
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const clusterSize = new Map(input.clusters.map((c) => [c.creator, c.payers.length]));
  const createdHere = new Map<string, number>();
  for (const e of layout.edges) {
    if (e.kind === "creation") createdHere.set(e.from, (createdHere.get(e.from) ?? 0) + 1);
  }

  const who = (id: string): string => {
    const n = byId.get(id);
    if (id === center) return `the account under review, ${center}`;
    if (n?.kind === "group") return `a cluster of ${plural(n.count ?? 0, "payer", "payers")}`;
    if (n?.kind === "more") return `${plural(n.count ?? 0, "more payer", "more payers")}`;
    return id;
  };
  const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

  const nodeName = (n: LayoutNode): string => {
    if (n.kind === "center") return `${n.id}, the account under review`;
    if (n.kind === "group") {
      return `${plural(n.count ?? 0, "payer", "payers")} in one cluster, drawn as one node. Together they paid ${money(n.amountRaw)} in ${plural(n.paymentCount ?? 0, "payment", "payments")}.`;
    }
    if (n.kind === "more") {
      return `${plural(n.count ?? 0, "more payer", "more payers")}, added up: ${money(n.amountRaw)} in ${plural(n.paymentCount ?? 0, "payment", "payments")}. None has a link, a cluster or an indicator.`;
    }
    if (n.kind === "via") return `${n.id}, an account the money passed through on its way back to a payer`;
    if (n.kind !== "payer" || !n.payer) {
      const made = createdHere.get(n.id) ?? 0;
      return [
        n.id,
        "paid nothing to this account",
        n.intermediary ? "an intermediary, so it never makes a link" : null,
        n.createdBy ? `created by ${n.createdBy === center ? "the account under review" : n.createdBy}` : null,
        made > 0 ? `created ${plural(made, "account", "accounts")} shown here` : null,
      ]
        .filter(Boolean)
        .join(", ");
    }
    const p = n.payer;
    const size = p.cluster ? clusterSize.get(p.cluster) : undefined;
    const parts = [
      n.id,
      `paid ${money(n.amountRaw)} in ${plural(n.paymentCount ?? 0, "payment", "payments")}`,
      p.creator
        ? `created by ${p.creator === center ? "the account under review" : p.creator}${isIntermediary(network, p.creator) ? ", an intermediary" : ""}`
        : null,
      p.link ? `${p.link.label}${p.link.rules.length > 0 ? ` (${p.link.rules.join(", ")})` : ""}: revenue set aside` : null,
      p.inconclusive ? "inconclusive link, moves no revenue" : null,
      p.cluster ? `in a cluster of ${plural(size ?? 0, "payer", "payers")} that trace back to ${p.cluster}` : null,
      p.flow ? (p.flow.observed ? "two-way flow observed" : "money went both ways, not enough history to say more") : null,
      p.single ? "paid only this account" : null,
      !p.link && !p.inconclusive && !p.cluster && !p.flow && !p.single ? "no link found" : null,
    ];
    return parts.filter(Boolean).join(", ");
  };

  const edgeTitle = (e: LayoutEdge): string => {
    const from = byId.get(e.from);
    switch (e.kind) {
      case "payment":
        return `${capital(who(e.from))} paid ${center} ${money(from?.amountRaw ?? null)} in ${plural(from?.paymentCount ?? 0, "payment", "payments")}.`;
      case "link": {
        const linkText = byId.get(e.to)?.payer?.link?.label ?? "Related party or self-test";
        return `${e.to} and ${who(center)}: ${linkText}. Revenue from this payer is set aside.`;
      }
      case "return":
        return `${capital(who(center))} also paid ${who(e.to)} in this window. ${e.tone === "flow" ? "Two-way flow observed." : "Not enough history to say more."} An indicator; it moves no revenue.`;
      case "via":
        return `${capital(who(e.from))} paid ${who(e.to)} in this window: money on its way back to a payer. An indicator; it moves no revenue.`;
      case "creation": {
        const why =
          e.tone === "hard"
            ? "Evidence behind a hard link."
            : e.tone === "cluster"
              ? "Evidence behind a payer cluster; it moves no revenue."
              : "The creator is an intermediary, so this makes no link.";
        if (e.how === "funded") return `${capital(who(e.from))} supplied the first balance of ${who(e.to)}. ${why}`;
        if (e.how === "traces back") return `${capital(who(e.to))} traces back to ${who(e.from)}. ${why}`;
        const chain = [e.from, ...e.through, e.to].map(who);
        const text = chain.slice(1).reduce((acc, next, i) => (i === 0 ? `${acc} created ${next}` : `${acc}, which created ${next}`), capital(chain[0]!));
        return `${text}${e.how === "created and funded" ? " and supplied its first balance" : ""}. ${why}`;
      }
    }
  };

  const shape = (n: LayoutNode): ReactNode => {
    switch (n.kind) {
      case "center":
        return (
          <>
            <circle className="eg-center-ring" cx={n.x} cy={n.y} r={n.r + 3.5} />
            <circle className="eg-center" cx={n.x} cy={n.y} r={n.r} />
          </>
        );
      case "payer":
        return (
          <>
            {n.single && <circle className="eg-single" cx={n.x} cy={n.y} r={n.r + 3.2} />}
            <circle className={`eg-payer eg-fill-${n.tone}`} cx={n.x} cy={n.y} r={n.r} />
          </>
        );
      case "group":
        return (
          <>
            <circle className="eg-payer eg-fill-ink" cx={n.x} cy={n.y} r={n.r} />
            <text className="eg-count" x={n.x} y={n.y + 3.4} textAnchor="middle">
              {formatCount(n.count ?? 0)}
            </text>
          </>
        );
      case "more":
        return (
          <>
            <circle className="eg-more" cx={n.x} cy={n.y} r={n.r} />
            <text className="eg-count eg-count-more" x={n.x} y={n.y + 3.2} textAnchor="middle">
              +{formatCount(n.count ?? 0)}
            </text>
          </>
        );
      case "ancestor":
        return <rect className={`eg-ancestor eg-stroke-${n.tone}`} x={n.x - n.r} y={n.y - n.r} width={n.r * 2} height={n.r * 2} />;
      case "via":
        return (
          <rect
            className="eg-via"
            x={n.x - n.r}
            y={n.y - n.r}
            width={n.r * 2}
            height={n.r * 2}
            transform={`rotate(45 ${n.x} ${n.y})`}
          />
        );
      case "step":
        return <circle className={`eg-step eg-fill-${n.tone}`} cx={n.x} cy={n.y} r={n.r} />;
    }
  };

  const lineClass: Record<LineRole, string> = {
    id: "eg-id",
    amount: "eg-amount",
    hard: "eg-why eg-text-hard",
    cluster: "eg-why eg-text-cluster",
    muted: "eg-why eg-text-muted",
    note: "eg-what",
  };
  const lineHeight = LINE_HEIGHT[layout.variant];

  const nodeLabel = (n: LayoutNode): ReactNode => {
    const l = n.label;
    if (!l) return null;
    return (
      <text className={l.shown ? "eg-label" : "eg-label eg-quiet"} x={l.x} y={l.y} textAnchor={l.anchor}>
        {l.lines.map((line, i) => (
          <tspan key={i} className={n.kind === "center" && line.role === "id" ? "eg-id eg-id-center" : lineClass[line.role]} x={l.x} dy={i === 0 ? 0 : lineHeight}>
            {line.text}
          </tspan>
        ))}
      </text>
    );
  };

  const drawNode = (n: LayoutNode): ReactNode => {
    const name = nodeName(n);
    const hit = <circle className="eg-hit" cx={n.x} cy={n.y} r={Math.max(n.r + 6, 11)} />;
    const ring = <circle className="eg-focus" cx={n.x} cy={n.y} r={n.r + 5.5} />;
    const linked = n.account !== null && (n.kind !== "center" || linkCenter);
    const body = (
      <>
        <title>{name}</title>
        {hit}
        {ring}
        {shape(n)}
        {nodeLabel(n)}
      </>
    );
    return linked ? (
      <a key={n.id} className={`eg-node eg-${n.kind}-node`} href={accountHref(network, n.account!, window)} aria-label={name}>
        {body}
      </a>
    ) : (
      <g key={n.id} className={`eg-node eg-${n.kind}-node`}>
        {body}
      </g>
    );
  };

  const payments = layout.edges.filter((e) => e.kind === "payment");
  const lines = layout.edges.filter((e) => e.kind !== "payment");
  // Labels that are only shown on hover or focus are painted last, over their neighbours.
  const nodes = [...layout.nodes].sort((a, b) => Number(a.label?.shown === false) - Number(b.label?.shown === false));
  const center0 = nodes.filter((n) => n.kind === "center");
  const rest = nodes.filter((n) => n.kind !== "center");

  return (
    <svg
      className={`eg-svg eg-${layout.variant}`}
      viewBox={`${vb.x} ${vb.y} ${vb.width} ${vb.height}`}
      role="img"
      aria-label={label}
      preserveAspectRatio="xMidYMid meet"
    >
      {layout.hulls.map((h) => (
        <path key={h.id} className="eg-hull" d={h.d}>
          <title>{`${plural(h.count, "payer", "payers")} that trace back to ${h.creator}: a payer cluster`}</title>
        </path>
      ))}
      {payments.map((e) => (
        <g key={e.id} className="eg-pay">
          <title>{edgeTitle(e)}</title>
          <path d={e.d} />
          {e.arrow && <path d={SMALL_ARROW} transform={`translate(${e.arrow.x} ${e.arrow.y}) rotate(${e.arrow.angle}) scale(${e.arrow.size})`} />}
        </g>
      ))}
      {lines.map((e) => (
        <g key={e.id} className={`eg-line eg-${e.kind} eg-tone-${e.tone}`}>
          <title>{edgeTitle(e)}</title>
          <path className="eg-hitline" d={e.d} />
          <path className="eg-stroke" d={e.d} />
          {e.arrow && (
            <path className="eg-head" d={ARROW} transform={`translate(${e.arrow.x} ${e.arrow.y}) rotate(${e.arrow.angle}) scale(${e.arrow.size})`} />
          )}
        </g>
      ))}
      {center0.map(drawNode)}
      {rest.map(drawNode)}
      {lines.map(
        (e) =>
          e.label && (
            <text key={`label-${e.id}`} className={`eg-edge-label eg-text-${e.tone}`} x={e.label.x} y={e.label.y} textAnchor="middle">
              {e.label.text}
            </text>
          ),
      )}
    </svg>
  );
}

// --- legend glyphs ---------------------------------------------------------------------------

type GlyphKind = "center" | "pay" | "plain" | "hard" | "ancestor" | "ancestor-amber" | "cluster" | "flow" | "single" | "muted" | "group" | "more";

function Glyph({ kind }: { kind: GlyphKind }) {
  const body: Record<GlyphKind, ReactNode> = {
    center: (
      <>
        <circle className="eg-center-ring" cx="17" cy="9" r="8" />
        <circle className="eg-center" cx="17" cy="9" r="5.5" />
      </>
    ),
    pay: (
      <g className="eg-pay">
        <path d="M31 5.2L7 8.5L7 9.5L31 12.8Z" />
        <path d={SMALL_ARROW} transform="translate(2 9) rotate(180)" />
      </g>
    ),
    plain: <circle className="eg-payer eg-fill-ink" cx="17" cy="9" r="5" />,
    hard: (
      <g className="eg-line eg-creation eg-tone-hard">
        <path className="eg-stroke" d="M12 9L26 9" />
        <path className="eg-head" d={ARROW} transform="translate(32 9)" />
        <circle className="eg-payer eg-fill-hard" cx="6" cy="9" r="5" />
      </g>
    ),
    ancestor: <rect className="eg-ancestor eg-stroke-hard" x="13" y="5" width="8" height="8" />,
    "ancestor-amber": <rect className="eg-ancestor eg-stroke-cluster" x="13" y="5" width="8" height="8" />,
    cluster: (
      <>
        <path className="eg-hull" d="M0 0H34V18H0Z" />
        <g className="eg-line eg-creation eg-tone-cluster">
          <path className="eg-stroke" d="M9 4.5H21V13.5H9" />
        </g>
        <circle className="eg-payer eg-fill-ink" cx="6.5" cy="4.5" r="3.4" />
        <circle className="eg-payer eg-fill-ink" cx="6.5" cy="13.5" r="3.4" />
        <rect className="eg-ancestor eg-stroke-cluster" x="18" y="6" width="6" height="6" />
      </>
    ),
    flow: (
      <g className="eg-line eg-return eg-tone-flow">
        <path className="eg-stroke" d="M2 9H26" />
        <path className="eg-head" d={ARROW} transform="translate(32 9)" />
      </g>
    ),
    single: (
      <>
        <circle className="eg-single" cx="17" cy="9" r="7.6" />
        <circle className="eg-payer eg-fill-ink" cx="17" cy="9" r="4.4" />
      </>
    ),
    muted: (
      <g className="eg-line eg-creation eg-tone-muted">
        <path className="eg-stroke" d="M2 9H20" />
        <rect className="eg-ancestor eg-stroke-muted" x="22" y="5" width="8" height="8" />
      </g>
    ),
    group: (
      <>
        <circle className="eg-payer eg-fill-ink" cx="17" cy="9" r="8.5" />
        <text className="eg-count" x="17" y="12.2" textAnchor="middle">
          30
        </text>
      </>
    ),
    more: (
      <>
        <circle className="eg-more" cx="17" cy="9" r="8" />
        <text className="eg-count eg-count-more" x="17" y="12" textAnchor="middle">
          +n
        </text>
      </>
    ),
  };
  return (
    <svg className="eg-glyph" viewBox="0 0 34 18" width="34" height="18" aria-hidden="true" focusable="false">
      {body[kind]}
    </svg>
  );
}
