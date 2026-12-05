"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export interface LatestEvent {
  kind: "sold" | "agent" | "rank";
  text: string;
  account: string;
  detail: string | null;
  ago: string;
  href: string;
  external: boolean;
}

/** Fewer events than this in a day and the strip stays hidden: a near-empty ticker looks dead. */
const MIN_EVENTS = 3;
const EVERY_MS = 4000;

/**
 * "Latest": one event at a time, under the navbar on every page. Not sticky. Never a flag:
 * only good news (a review sold, a new agent, a rank gained).
 */
export function Latest() {
  const [events, setEvents] = useState<LatestEvent[]>([]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/latest")
      .then((r) => (r.ok ? (r.json() as Promise<{ events: LatestEvent[] }>) : { events: [] }))
      .then((b) => live && setEvents(b.events))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (events.length < MIN_EVENTS || paused) return;
    const t = setInterval(() => setI((n) => (n + 1) % events.length), EVERY_MS);
    return () => clearInterval(t);
  }, [events.length, paused]);

  if (events.length < MIN_EVENTS) return null;
  const e = events[i % events.length]!;
  const body = (
    <>
      {e.text} · <span className="mono">{e.account}</span>
      {e.detail && (
        <>
          {" "}
          · <span className="mono">{e.detail}</span>
        </>
      )}{" "}
      · <span className="dim">{e.ago} ago{e.external ? " ↗" : ""}</span>
    </>
  );
  return (
    <div className="latest" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <span className="latest-label">
        <span className="live-dot" aria-hidden="true" />
        Latest
      </span>
      <div className="latest-track">
        {e.external ? (
          <a key={i} className="latest-item" href={e.href} target="_blank" rel="noopener noreferrer">
            {body}
          </a>
        ) : (
          <Link key={i} className="latest-item" href={e.href}>
            {body}
          </Link>
        )}
      </div>
    </div>
  );
}
