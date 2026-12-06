"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

export interface LiveNode {
  id: string;
  /** Start position from the server layout, in the drawing's own px. */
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
  fixed: boolean;
}

const ROLE: Record<LiveNode["kind"], string> = {
  center: "The agent on this page",
  operator: "The CPA agent that runs this board",
  both: "Sells and buys",
  seller: "Sells only",
  buyer: "Buys only",
};

/** Pixels per frame. */
const MAX_SPEED = 9;

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * The agent's trading graph as a live picture. It starts from the server's layout, springs
 * out from the agent, and settles. Drag a node and the others follow; scroll to zoom, drag
 * the background to move around; hover a node to light up who it trades with; click it to
 * open its page. Under reduced motion it starts settled and never animates by itself.
 */
export function AgentGraphLive({ size, nodes, edges, creations }: Props) {
  const router = useRouter();
  const svg = useRef<SVGSVGElement>(null);
  const bodies = useRef<Map<string, Body>>(new Map());
  const alpha = useRef(1);
  const frame = useRef<number | null>(null);
  const [, setTick] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ id: string | null; moved: boolean; sx: number; sy: number; vx: number; vy: number } | null>(null);
  const [still, setStill] = useState(false);

  const centerId = nodes.find((n) => n.kind === "center")?.id ?? null;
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
  const springs = useMemo(
    () => [...edges.map((e) => [e.payer, e.payee] as const), ...creations.map((c) => [c.creator, c.account] as const)],
    [edges, creations],
  );

  // Bodies start bunched at the agent, so the graph springs out on first paint.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setStill(reduce);
    const mid = size / 2;
    const map = new Map<string, Body>();
    for (const n of nodes) {
      const s = reduce ? 1 : 0.08;
      map.set(n.id, { x: mid + (n.x - mid) * s, y: mid + (n.y - mid) * s, vx: 0, vy: 0, fixed: n.kind === "center" });
    }
    bodies.current = map;
    alpha.current = reduce ? 0 : 1;
    setTick((t) => t + 1);
    if (!reduce) start();
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, size]);

  function step() {
    const list = [...bodies.current.entries()];
    const a = alpha.current;
    const mid = size / 2;
    const ideal = Math.max(40, size / (2.2 * Math.sqrt(Math.max(1, list.length))));
    // Pull toward the server layout: it keeps the picture readable and stable.
    for (const [id, b] of list) {
      const home = byId.get(id)!;
      b.vx += (home.x - b.x) * 0.012 * a;
      b.vy += (home.y - b.y) * 0.012 * a;
      b.vx += (mid - b.x) * 0.002 * a;
      b.vy += (mid - b.y) * 0.002 * a;
    }
    for (let i = 0; i < list.length; i += 1) {
      const [, p] = list[i]!;
      for (let j = i + 1; j < list.length; j += 1) {
        const [, q] = list[j]!;
        let dx = p.x - q.x;
        let dy = p.y - q.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) {
          dx = (i - j) * 0.1;
          dy = 0.1;
          d2 = dx * dx + dy * dy;
        }
        if (d2 > ideal * ideal * 9) continue;
        const f = ((ideal * ideal) / d2) * 0.06 * a;
        p.vx += dx * f;
        p.vy += dy * f;
        q.vx -= dx * f;
        q.vy -= dy * f;
      }
    }
    for (const [from, to] of springs) {
      const p = bodies.current.get(from);
      const q = bodies.current.get(to);
      if (!p || !q) continue;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - ideal) / d) * 0.04 * a;
      p.vx += dx * f;
      p.vy += dy * f;
      q.vx -= dx * f;
      q.vy -= dy * f;
    }
    for (const [, b] of list) {
      if (b.fixed) {
        b.vx = 0;
        b.vy = 0;
        continue;
      }
      b.vx *= 0.82;
      b.vy *= 0.82;
      // A speed limit, so the first frames grow out of the agent instead of exploding.
      const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (v > MAX_SPEED) {
        b.vx *= MAX_SPEED / v;
        b.vy *= MAX_SPEED / v;
      }
      b.x += b.vx;
      b.y += b.vy;
    }
    alpha.current = Math.max(0, a * 0.985 - 0.0005);
  }

  function start() {
    if (frame.current !== null) return;
    const loop = () => {
      step();
      setTick((t) => t + 1);
      frame.current = alpha.current > 0.004 || drag.current?.id ? requestAnimationFrame(loop) : null;
    };
    frame.current = requestAnimationFrame(loop);
  }

  function reheat(to: number) {
    if (still) return;
    alpha.current = Math.max(alpha.current, to);
    start();
  }

  /** Pointer position in the drawing's own px. */
  function toWorld(clientX: number, clientY: number) {
    const el = svg.current!;
    const rect = el.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * size;
    const sy = ((clientY - rect.top) / rect.height) * size;
    return { x: (sx - view.x) / view.k, y: (sy - view.y) / view.k, sx, sy };
  }

  function onNodeDown(e: React.PointerEvent, id: string) {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { id, moved: false, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    const b = bodies.current.get(id);
    if (b) b.fixed = true;
    reheat(0.3);
  }

  function onBackgroundDown(e: React.PointerEvent) {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { id: null, moved: false, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
  }

  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 4) d.moved = true;
    if (d.id) {
      const b = bodies.current.get(d.id);
      if (!b) return;
      const w = toWorld(e.clientX, e.clientY);
      b.x = w.x;
      b.y = w.y;
      reheat(0.2);
      if (still) setTick((t) => t + 1);
    } else {
      const rect = svg.current!.getBoundingClientRect();
      const scale = size / rect.width;
      setView((v) => ({ ...v, x: d.vx + (e.clientX - d.sx) * scale, y: d.vy + (e.clientY - d.sy) * scale }));
    }
  }

  function onUp() {
    const d = drag.current;
    drag.current = null;
    if (!d?.id) return;
    const b = bodies.current.get(d.id);
    if (b && d.id !== centerId) b.fixed = false;
    if (!d.moved) router.push(byId.get(d.id)!.href);
    else reheat(0.15);
  }

  // A wheel listener that is not passive, so the page does not scroll while zooming.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const sx = ((e.clientX - rect.left) / rect.width) * size;
      const sy = ((e.clientY - rect.top) / rect.height) * size;
      setView((v) => {
        const k = Math.min(4, Math.max(0.5, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: sx - ((sx - v.x) / v.k) * k, y: sy - ((sy - v.y) / v.k) * k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size]);

  const zoom = (by: number) =>
    setView((v) => {
      const k = Math.min(4, Math.max(0.5, v.k * by));
      const m = size / 2;
      return { k, x: m - ((m - v.x) / v.k) * k, y: m - ((m - v.y) / v.k) * k };
    });

  const lit = hover ? new Set([hover, ...(neighbours.get(hover) ?? [])]) : null;
  const pos = (id: string) => bodies.current.get(id) ?? { x: size / 2, y: size / 2 };
  const hoverNode = hover ? byId.get(hover) : null;
  const hoverPos = hover ? pos(hover) : null;

  function seg(from: string, to: string, offset: number) {
    const a = pos(from);
    const b = pos(to);
    const ra = byId.get(from)?.r ?? 3;
    const rb = (byId.get(to)?.r ?? 3) + 3;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    return {
      x1: a.x + ux * ra - uy * offset,
      y1: a.y + uy * ra + ux * offset,
      x2: b.x - ux * rb - uy * offset,
      y2: b.y - uy * rb + ux * offset,
    };
  }

  return (
    <div className="ngl">
      <div className="ngl-tools" role="group" aria-label="Graph controls">
        <button type="button" onClick={() => zoom(1.25)} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => zoom(0.8)} aria-label="Zoom out">
          −
        </button>
        <button type="button" onClick={() => setView({ x: 0, y: 0, k: 1 })}>
          Reset
        </button>
        {!still && (
          <button
            type="button"
            onClick={() => {
              for (const b of bodies.current.values()) {
                if (b.fixed) continue;
                b.vx += (Math.random() - 0.5) * 14;
                b.vy += (Math.random() - 0.5) * 14;
              }
              reheat(0.6);
            }}
          >
            Shake
          </button>
        )}
      </div>
      <svg
        ref={svg}
        className="ngl-svg"
        viewBox={`0 0 ${size} ${size}`}
        onPointerDown={onBackgroundDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={`Live graph of ${plural(nodes.length, "account", "accounts")} and ${plural(edges.length, "payment link", "payment links")}. Drag to move, scroll to zoom.`}
      >
        <defs>
          {(["payment", "related", "two-way", "create"] as const).map((k) => (
            <marker key={k} id={`ngl-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,0L10,5L0,10z" className={`ng-head ${k}`} />
            </marker>
          ))}
        </defs>
        <rect x={-size * 4} y={-size * 4} width={size * 9} height={size * 9} fill="transparent" />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {creations.map((c) => {
            const s = seg(c.creator, c.account, 0);
            const on = !lit || (lit.has(c.creator) && lit.has(c.account));
            return (
              <line key={`c${c.creator}>${c.account}`} {...s} className={`ng-create${on ? "" : " dim"}`} markerEnd="url(#ngl-create)" />
            );
          })}
          {edges.map((e) => {
            const on = !lit || (lit.has(e.payer) && lit.has(e.payee) && (e.payer === hover || e.payee === hover));
            return (
              <line
                key={`${e.payer}>${e.payee}`}
                {...seg(e.payer, e.payee, e.kind === "two-way" ? 2.5 : 0)}
                strokeWidth={on && hover ? e.width + 1 : e.width}
                className={`ng-edge ${e.kind}${on ? "" : " dim"}`}
                markerEnd={`url(#ngl-${e.kind})`}
              />
            );
          })}
          {nodes.map((n) => {
            const p = pos(n.id);
            const on = !lit || lit.has(n.id);
            return (
              <g
                key={n.id}
                className={`ng-node ${n.kind === "operator" ? "op" : n.kind}${on ? "" : " dim"}${hover === n.id ? " hot" : ""}`}
                transform={`translate(${p.x} ${p.y})`}
                onPointerDown={(e) => onNodeDown(e, n.id)}
                onPointerEnter={() => setHover(n.id)}
                onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                style={{ cursor: "grab" }}
              >
                <circle r={n.r} />
              </g>
            );
          })}
          {nodes
            .filter((n) => n.label || n.id === hover || (lit?.has(n.id) && n.kind !== "buyer"))
            .map((n) => {
              const p = pos(n.id);
              return (
                <g key={`l${n.id}`} className={`ng-node ${n.kind === "operator" ? "op" : n.kind}`} aria-hidden="true">
                  <text x={p.x + n.r + 4} y={p.y + 4} fontSize={12 / Math.sqrt(view.k)}>
                    {n.kind === "operator" ? `CPA ${n.id}` : n.id}
                  </text>
                </g>
              );
            })}
        </g>
      </svg>
      {hoverNode && hoverPos && (
        <div
          className="ngl-card"
          style={{
            left: `${((hoverPos.x * view.k + view.x) / size) * 100}%`,
            top: `${((hoverPos.y * view.k + view.y) / size) * 100}%`,
          }}
        >
          <span className="mono">{hoverNode.id}</span>
          <span>{ROLE[hoverNode.kind]}</span>
          {hoverNode.received > 0 && <span>Received {plural(hoverNode.received, "payment", "payments")}</span>}
          {hoverNode.made > 0 && <span>Made {plural(hoverNode.made, "payment", "payments")}</span>}
          <span className="ngl-hint">Trades with {plural(neighbours.get(hoverNode.id)?.size ?? 0, "account", "accounts")} here · click to open</span>
        </div>
      )}
      <p className="ng-note">Drag a node to pull it around · scroll to zoom · drag the background to move · click a node to open it.</p>
    </div>
  );
}
