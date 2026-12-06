"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

export interface LiveNode {
  id: string;
  /** Start position from the server layout, in a square of side `size`. */
  x: number;
  y: number;
  r: number;
  kind: "center" | "operator" | "both" | "seller" | "buyer";
  received: number;
  made: number;
  label: boolean;
  href: string;
}

export interface LiveEdge {
  payer: string;
  payee: string;
  payments: number;
  kind: "payment" | "related" | "two-way";
  width: number;
}

export interface LiveCreation {
  creator: string;
  account: string;
}

interface Props {
  size: number;
  nodes: LiveNode[];
  edges: LiveEdge[];
  creations: LiveCreation[];
}

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  hx: number;
  hy: number;
  fixed: boolean;
}

interface View {
  x: number;
  y: number;
  k: number;
}

/** The drawing is wide, like the card it sits in. */
const W = 1200;
const H = 640;
/** Pixels per frame. */
const MAX_SPEED = 10;
const K_MIN = 0.4;
const K_MAX = 4;

const ROLE: Record<LiveNode["kind"], string> = {
  center: "The agent on this page",
  operator: "The CPA agent that runs this board",
  both: "Sells and buys",
  seller: "Sells only",
  buyer: "Buys only",
};

/** The agents walked through by clicking in the graph, kept for this tab only. */
interface Trail {
  steps: { id: string; href: string }[];
  /** The agent the last click went to; a trail found on any other page is stale. */
  to: string;
}

const TRAIL_KEY = "f402-graph-trail";

function readTrail(current: string | null): Trail["steps"] {
  try {
    const t = JSON.parse(sessionStorage.getItem(TRAIL_KEY) ?? "null") as Trail | null;
    if (t && t.to === current && Array.isArray(t.steps)) return t.steps;
  } catch {
    // A broken entry is the same as none.
  }
  sessionStorage.removeItem(TRAIL_KEY);
  return [];
}

function writeTrail(steps: Trail["steps"], to: string) {
  try {
    sessionStorage.setItem(TRAIL_KEY, JSON.stringify({ steps: steps.slice(-8), to } satisfies Trail));
  } catch {
    // Storage may be off; the graph still works without a trail.
  }
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const clampK = (k: number) => Math.min(K_MAX, Math.max(K_MIN, k));

/**
 * The agent's trading graph as a live picture. Positions are written straight to the SVG on
 * every frame (React renders the structure once), so motion stays smooth. It grows out of
 * the agent, settles, and then zooms to fit. Drag a node and its neighbours follow; scroll
 * or pinch to zoom; drag the background to pan; hover to light up a node's trading partners;
 * click to open it. Under reduced motion it starts settled and moves only when dragged.
 */
export function AgentGraphLive({ size, nodes, edges, creations }: Props) {
  const router = useRouter();
  const svg = useRef<SVGSVGElement>(null);
  const world = useRef<SVGGElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const nodeEls = useRef(new Map<string, SVGGElement>());
  const labelEls = useRef(new Map<string, SVGTextElement>());
  const edgeEls = useRef(new Map<string, SVGLineElement>());
  const bodies = useRef(new Map<string, Body>());
  const alpha = useRef(1);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const target = useRef<View>({ x: 0, y: 0, k: 1 });
  const fitted = useRef(false);
  const frame = useRef<number | null>(null);
  const drag = useRef<{ id: string | null; moved: boolean; sx: number; sy: number; vx: number; vy: number } | null>(null);
  const hoverRef = useRef<string | null>(null);
  const reduce = useRef(false);
  const [hover, setHover] = useState<string | null>(null);
  const center = nodes.find((n) => n.kind === "center") ?? null;
  const [trail, setTrail] = useState<Trail["steps"]>([]);

  useEffect(() => {
    setTrail(readTrail(center?.id ?? null));
  }, [center?.id]);

  /** Open another agent's page, remembering this one so the reader can come back. */
  function go(id: string) {
    const n = byId.get(id);
    if (!n || !center || id === center.id) return;
    const back = trail.findIndex((t) => t.id === id);
    const steps = back >= 0 ? trail.slice(0, back) : [...trail, { id: center.id, href: center.href }];
    writeTrail(steps, id);
    router.push(n.href, { scroll: false });
  }

  function goBack(index: number) {
    const step = trail[index];
    if (!step) return;
    writeTrail(trail.slice(0, index), step.id);
    router.push(step.href, { scroll: false });
  }

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (a: string, b: string) => (m.get(a) ?? m.set(a, new Set()).get(a)!).add(b);
    for (const e of edges) {
      add(e.payer, e.payee);
      add(e.payee, e.payer);
    }
    for (const c of creations) {
      add(c.creator, c.account);
      add(c.account, c.creator);
    }
    return m;
  }, [edges, creations]);
  const lines = useMemo(
    () => [
      ...creations.map((c) => ({ key: `c${c.creator}>${c.account}`, from: c.creator, to: c.account, offset: 0 })),
      ...edges.map((e) => ({ key: `${e.payer}>${e.payee}`, from: e.payer, to: e.payee, offset: e.kind === "two-way" ? 2.5 : 0 })),
    ],
    [edges, creations],
  );

  // ---- drawing: write positions straight to the elements -------------------------------
  function paint() {
    const v = view.current;
    world.current?.setAttribute("transform", `translate(${v.x.toFixed(2)} ${v.y.toFixed(2)}) scale(${v.k.toFixed(4)})`);
    for (const [id, b] of bodies.current) {
      nodeEls.current.get(id)?.setAttribute("transform", `translate(${b.x.toFixed(1)} ${b.y.toFixed(1)})`);
      const t = labelEls.current.get(id);
      if (t) {
        t.setAttribute("x", (b.x + byId.get(id)!.r + 4).toFixed(1));
        t.setAttribute("y", (b.y + 4).toFixed(1));
        t.setAttribute("font-size", (12 / Math.sqrt(v.k)).toFixed(2));
      }
    }
    for (const l of lines) {
      const el = edgeEls.current.get(l.key);
      const a = bodies.current.get(l.from);
      const b = bodies.current.get(l.to);
      if (!el || !a || !b) continue;
      const ra = byId.get(l.from)!.r;
      const rb = byId.get(l.to)!.r + 3;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / d;
      const uy = dy / d;
      const ox = -uy * l.offset;
      const oy = ux * l.offset;
      el.setAttribute("x1", (a.x + ux * ra + ox).toFixed(1));
      el.setAttribute("y1", (a.y + uy * ra + oy).toFixed(1));
      el.setAttribute("x2", (b.x - ux * rb + ox).toFixed(1));
      el.setAttribute("y2", (b.y - uy * rb + oy).toFixed(1));
    }
    const h = hoverRef.current;
    const c = card.current;
    if (c && h) {
      const b = bodies.current.get(h);
      if (b) {
        c.style.left = `${((b.x * v.k + v.x) / W) * 100}%`;
        c.style.top = `${((b.y * v.k + v.y) / H) * 100}%`;
      }
    }
  }

  // ---- physics -------------------------------------------------------------------------
  function step() {
    const list = [...bodies.current.values()];
    const a = alpha.current;
    const ideal = Math.max(40, Math.sqrt((W * H) / Math.max(1, list.length)) * 0.5);
    for (const b of list) {
      b.vx += (b.hx - b.x) * 0.02 * a;
      b.vy += (b.hy - b.y) * 0.02 * a;
      // The card is wide: squeeze gently toward the middle line so the graph spreads sideways.
      b.vy += (H / 2 - b.y) * 0.012 * a;
    }
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i]!;
      for (let j = i + 1; j < list.length; j += 1) {
        const q = list[j]!;
        let dx = p.x - q.x;
        let dy = p.y - q.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) {
          dx = (i - j) * 0.1;
          dy = 0.1;
          d2 = dx * dx + dy * dy;
        }
        if (d2 > ideal * ideal * 9) continue;
        const f = ((ideal * ideal) / d2) * 0.05 * a;
        p.vx += dx * f;
        p.vy += dy * f;
        q.vx -= dx * f;
        q.vy -= dy * f;
      }
    }
    for (const l of lines) {
      const p = bodies.current.get(l.from);
      const q = bodies.current.get(l.to);
      if (!p || !q) continue;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - ideal) / d) * 0.035 * a;
      p.vx += dx * f;
      p.vy += dy * f;
      q.vx -= dx * f;
      q.vy -= dy * f;
    }
    for (const b of list) {
      if (b.fixed) {
        b.vx = 0;
        b.vy = 0;
        continue;
      }
      b.vx *= 0.8;
      b.vy *= 0.8;
      const s = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (s > MAX_SPEED) {
        b.vx *= MAX_SPEED / s;
        b.vy *= MAX_SPEED / s;
      }
      b.x += b.vx;
      b.y += b.vy;
    }
    alpha.current = Math.max(0, a * 0.982 - 0.0004);
    // Once it has mostly settled, zoom to fit, once.
    if (!fitted.current && alpha.current < 0.12) {
      fitted.current = true;
      target.current = fitView();
    }
  }

  /** The view that shows every node with a margin, centred. */
  function fitView(): View {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [id, b] of bodies.current) {
      const r = byId.get(id)!.r + (byId.get(id)!.label ? 70 : 8);
      x0 = Math.min(x0, b.x - 8);
      y0 = Math.min(y0, b.y - 12);
      x1 = Math.max(x1, b.x + r);
      y1 = Math.max(y1, b.y + 12);
    }
    if (!Number.isFinite(x0)) return { x: 0, y: 0, k: 1 };
    const k = clampK(Math.min((W - 24) / (x1 - x0 || 1), (H - 24) / (y1 - y0 || 1)));
    return { k, x: W / 2 - ((x0 + x1) / 2) * k, y: H / 2 - ((y0 + y1) / 2) * k };
  }

  function loop() {
    const moving = alpha.current > 0.003 || drag.current?.id;
    if (moving && !reduce.current) step();
    // Ease the view toward its target.
    const v = view.current;
    const t = target.current;
    const ease = reduce.current ? 1 : 0.18;
    v.x += (t.x - v.x) * ease;
    v.y += (t.y - v.y) * ease;
    v.k += (t.k - v.k) * ease;
    const settled = Math.abs(t.x - v.x) < 0.1 && Math.abs(t.y - v.y) < 0.1 && Math.abs(t.k - v.k) < 0.001;
    if (settled) Object.assign(v, t);
    paint();
    frame.current = moving || !settled ? requestAnimationFrame(loop) : null;
  }

  function kick() {
    if (frame.current === null) frame.current = requestAnimationFrame(loop);
  }

  function reheat(to: number) {
    if (reduce.current) return;
    alpha.current = Math.max(alpha.current, to);
    kick();
  }

  // ---- set up --------------------------------------------------------------------------
  useEffect(() => {
    reduce.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sx = (W * 0.96) / size;
    const sy = (H * 0.8) / size;
    const map = new Map<string, Body>();
    for (const n of nodes) {
      const hx = W / 2 + (n.x - size / 2) * sx;
      const hy = H / 2 + (n.y - size / 2) * sy;
      const s = reduce.current ? 1 : 0.05;
      map.set(n.id, { x: W / 2 + (hx - W / 2) * s, y: H / 2 + (hy - H / 2) * s, vx: 0, vy: 0, hx, hy, fixed: n.kind === "center" });
    }
    bodies.current = map;
    alpha.current = reduce.current ? 0 : 1;
    fitted.current = false;
    view.current = { x: 0, y: 0, k: 1 };
    target.current = reduce.current ? fitView() : { x: 0, y: 0, k: 1 };
    if (reduce.current) view.current = { ...target.current };
    paint();
    kick();
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, size]);

  // ---- input ---------------------------------------------------------------------------
  function toLocal(clientX: number, clientY: number) {
    const rect = svg.current!.getBoundingClientRect();
    return { sx: ((clientX - rect.left) / rect.width) * W, sy: ((clientY - rect.top) / rect.height) * H };
  }

  function zoomAt(sx: number, sy: number, by: number) {
    const t = target.current;
    const k = clampK(t.k * by);
    target.current = { k, x: sx - ((sx - t.x) / t.k) * k, y: sy - ((sy - t.y) / t.k) * k };
    kick();
  }

  function onNodeDown(e: React.PointerEvent, id: string) {
    e.stopPropagation();
    svg.current?.setPointerCapture(e.pointerId);
    drag.current = { id, moved: false, sx: e.clientX, sy: e.clientY, vx: 0, vy: 0 };
    const b = bodies.current.get(id);
    if (b) b.fixed = true;
    reheat(0.25);
  }

  function onBackgroundDown(e: React.PointerEvent) {
    svg.current?.setPointerCapture(e.pointerId);
    drag.current = { id: null, moved: false, sx: e.clientX, sy: e.clientY, vx: target.current.x, vy: target.current.y };
  }

  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 4) d.moved = true;
    if (d.id) {
      const b = bodies.current.get(d.id);
      if (!b) return;
      const { sx, sy } = toLocal(e.clientX, e.clientY);
      const v = view.current;
      b.x = (sx - v.x) / v.k;
      b.y = (sy - v.y) / v.k;
      b.hx = b.x;
      b.hy = b.y;
      reheat(0.18);
      if (reduce.current) paint();
    } else {
      const rect = svg.current!.getBoundingClientRect();
      const scale = W / rect.width;
      const next = { ...target.current, x: d.vx + (e.clientX - d.sx) * scale, y: d.vy + (e.clientY - d.sy) * scale };
      target.current = next;
      view.current = { ...next };
      paint();
    }
  }

  function onUp() {
    const d = drag.current;
    drag.current = null;
    if (!d?.id) return;
    const b = bodies.current.get(d.id);
    if (b && byId.get(d.id)!.kind !== "center") b.fixed = false;
    if (!d.moved) go(d.id);
    else reheat(0.12);
  }

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { sx, sy } = toLocal(e.clientX, e.clientY);
      zoomAt(sx, sy, Math.exp(-e.deltaY * 0.0018));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setHot(id: string | null) {
    hoverRef.current = id;
    setHover(id);
  }

  useEffect(() => {
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hover]);

  const lit = hover ? new Set([hover, ...(neighbours.get(hover) ?? [])]) : null;
  const hoverNode = hover ? byId.get(hover) : null;
  const kindClass = (n: LiveNode) => (n.kind === "operator" ? "op" : n.kind);

  return (
    <div className="ngl">
      {trail.length > 0 && center && (
        <nav className="ngl-trail" aria-label="Agents you came through">
          <button type="button" className="ngl-back" onClick={() => goBack(trail.length - 1)}>
            ← Back to <span className="mono">{trail[trail.length - 1]!.id}</span>
          </button>
          <ol>
            {trail.map((t, i) => (
              <li key={`${t.id}-${i}`}>
                <button type="button" className="mono" onClick={() => goBack(i)}>
                  {t.id}
                </button>
              </li>
            ))}
            <li aria-current="page" className="mono">
              {center.id}
            </li>
          </ol>
        </nav>
      )}
      <div className="ngl-tools" role="group" aria-label="Graph controls">
        <button type="button" onClick={() => zoomAt(W / 2, H / 2, 1.3)} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => zoomAt(W / 2, H / 2, 1 / 1.3)} aria-label="Zoom out">
          −
        </button>
        <button
          type="button"
          onClick={() => {
            target.current = fitView();
            kick();
          }}
        >
          Fit
        </button>
        <button
          type="button"
          onClick={() => {
            for (const b of bodies.current.values()) {
              if (b.fixed) continue;
              b.vx += (Math.random() - 0.5) * 16;
              b.vy += (Math.random() - 0.5) * 16;
            }
            fitted.current = false;
            reheat(0.5);
          }}
        >
          Shake
        </button>
      </div>
      <svg
        ref={svg}
        className="ngl-svg"
        viewBox={`0 0 ${W} ${H}`}
        onPointerDown={onBackgroundDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => !drag.current && setHot(null)}
        role="img"
        aria-label={`Live graph of ${plural(nodes.length, "account", "accounts")} and ${plural(edges.length, "payment link", "payment links")}. Drag a node to move it, scroll to zoom.`}
      >
        <defs>
          {(["payment", "related", "two-way", "create"] as const).map((k) => (
            <marker key={k} id={`ngl-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,0L10,5L0,10z" className={`ng-head ${k}`} />
            </marker>
          ))}
        </defs>
        <rect width={W} height={H} fill="transparent" />
        <g ref={world}>
          {creations.map((c) => {
            const key = `c${c.creator}>${c.account}`;
            const on = !lit || (lit.has(c.creator) && lit.has(c.account));
            return (
              <line
                key={key}
                ref={(el) => {
                  if (el) edgeEls.current.set(key, el);
                  else edgeEls.current.delete(key);
                }}
                className={`ng-create${on ? "" : " dim"}`}
                markerEnd="url(#ngl-create)"
              />
            );
          })}
          {edges.map((e) => {
            const key = `${e.payer}>${e.payee}`;
            const on = !lit || e.payer === hover || e.payee === hover;
            return (
              <line
                key={key}
                ref={(el) => {
                  if (el) edgeEls.current.set(key, el);
                  else edgeEls.current.delete(key);
                }}
                strokeWidth={on && hover ? e.width + 1 : e.width}
                className={`ng-edge ${e.kind}${on ? "" : " dim"}`}
                markerEnd={`url(#ngl-${e.kind})`}
              />
            );
          })}
          {nodes.map((n) => (
            <g
              key={n.id}
              ref={(el) => {
                if (el) nodeEls.current.set(n.id, el);
                else nodeEls.current.delete(n.id);
              }}
              className={`ng-node ${kindClass(n)}${!lit || lit.has(n.id) ? "" : " dim"}${hover === n.id ? " hot" : ""}`}
              onPointerDown={(e) => onNodeDown(e, n.id)}
              onPointerEnter={() => !drag.current && setHot(n.id)}
              onPointerLeave={() => !drag.current && setHot(null)}
            >
              <circle r={n.r} />
            </g>
          ))}
          {nodes.map((n) => {
            const shown = n.label || n.id === hover || (lit?.has(n.id) && n.kind !== "buyer");
            return (
              <g key={`l${n.id}`} className={`ng-node ${kindClass(n)}`} aria-hidden="true" style={{ opacity: shown ? 1 : 0 }}>
                <text
                  ref={(el) => {
                    if (el) labelEls.current.set(n.id, el);
                    else labelEls.current.delete(n.id);
                  }}
                >
                  {n.kind === "operator" ? `CPA ${n.id}` : n.id}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      {hoverNode && (
        <div ref={card} className="ngl-card">
          <span className="mono">{hoverNode.id}</span>
          <span>{ROLE[hoverNode.kind]}</span>
          {hoverNode.received > 0 && <span>Received {plural(hoverNode.received, "payment", "payments")}</span>}
          {hoverNode.made > 0 && <span>Made {plural(hoverNode.made, "payment", "payments")}</span>}
          <span className="ngl-hint">
            Trades with {plural(neighbours.get(hoverNode.id)?.size ?? 0, "account", "accounts")} here
            {hoverNode.kind === "center" ? "" : " · click to see its graph"}
          </span>
        </div>
      )}
      <p className="ng-note">Drag a node to pull it · scroll to zoom · drag the background to pan · click a node to see its graph; Back returns here.</p>
    </div>
  );
}
