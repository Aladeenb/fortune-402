"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// A short guided tour of the board for a first visit: one part of the page at a time, lit
// up, with a sentence or two beside it. Offered once (a small prompt that can be closed),
// never forced. `?tour=1` in the address starts it at once, for demos.

export interface TourStep {
  /** The `data-tour` value of the element to light up. A step whose element is missing or hidden is skipped. */
  target: string;
  title: string;
  body: string;
}

const SEEN_KEY = "f402-tour-seen";
const PAD = 6;
const GAP = 12;
const NARROW = "(max-width: 720px)";

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

function visibleTarget(step: TourStep): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? el : null;
}

export function Tour({ steps, label = "Take the 30-second tour" }: { steps: TourStep[]; label?: string }) {
  /** null: not running. Otherwise the index into the steps that can be shown. */
  const [at, setAt] = useState<number | null>(null);
  const [shown, setShown] = useState<TourStep[]>([]);
  const [offer, setOffer] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [cardPos, setCardPos] = useState<{ top: number; left: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const start = useCallback(() => {
    const available = steps.filter((s) => visibleTarget(s) !== null);
    if (available.length === 0) return;
    opener.current = document.activeElement as HTMLElement | null;
    setShown(available);
    setOffer(false);
    setAt(0);
  }, [steps]);

  const stop = useCallback(() => {
    setAt(null);
    setBox(null);
    setCardPos(null);
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // Private windows may refuse storage; the offer then comes back next time, which is fine.
    }
    opener.current?.focus?.();
  }, []);

  // Offer the tour once, or start it when the address asks.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("tour") === "1";
    if (asked) {
      start();
      return;
    }
    let seen = false;
    try {
      seen = localStorage.getItem(SEEN_KEY) === "1";
    } catch {
      seen = false;
    }
    if (!seen) setOffer(true);
  }, [start]);

  const step = at === null ? null : shown[at] ?? null;

  // Bring the step's element into view when the step changes.
  useEffect(() => {
    if (!step) return;
    const el = visibleTarget(step);
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: reduced ? "auto" : "smooth" });
    next.current?.focus({ preventScroll: true });
  }, [step]);

  // Follow the element while the page scrolls or resizes.
  useEffect(() => {
    if (!step) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = visibleTarget(step);
        if (!el) return;
        const r = el.getBoundingClientRect();
        setBox({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
      });
    };
    measure();
    window.addEventListener("scroll", measure, { capture: true, passive: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", measure, { capture: true });
      window.removeEventListener("resize", measure);
    };
  }, [step]);

  // Place the card below the element when it fits, else above. On a phone it sits at the bottom.
  useLayoutEffect(() => {
    if (!box || !card.current) return;
    if (window.matchMedia(NARROW).matches) {
      setCardPos(null);
      return;
    }
    const w = card.current.offsetWidth;
    const h = card.current.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const below = box.top + box.height + GAP;
    const top = below + h <= vh - GAP ? below : Math.max(GAP, box.top - GAP - h);
    const left = Math.min(Math.max(GAP, box.left), vw - w - GAP);
    setCardPos({ top, left });
  }, [box]);

  // Keyboard: arrows move, Escape closes.
  useEffect(() => {
    if (at === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stop();
      else if (e.key === "ArrowRight") setAt((i) => (i === null ? i : Math.min(i + 1, shown.length - 1)));
      else if (e.key === "ArrowLeft") setAt((i) => (i === null ? i : Math.max(i - 1, 0)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [at, shown.length, stop]);

  if (offer && at === null) {
    return (
      <div className="tour-offer" role="region" aria-label="Guided tour">
        <button type="button" className="tour-offer-go" onClick={start}>
          New here? <strong>{label}</strong>
        </button>
        <button
          type="button"
          className="tour-offer-close"
          aria-label="No thanks"
          onClick={() => {
            setOffer(false);
            try {
              localStorage.setItem(SEEN_KEY, "1");
            } catch {
              // See stop().
            }
          }}
        >
          ×
        </button>
      </div>
    );
  }

  if (!step || at === null) return null;
  const last = at === shown.length - 1;

  return (
    <>
      {box && (
        <div
          className="tour-spot"
          aria-hidden="true"
          style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
        />
      )}
      <div
        ref={card}
        key={step.target}
        className="tour-card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        style={cardPos ? { top: cardPos.top, left: cardPos.left } : undefined}
      >
        <p className="tour-count">
          {at + 1} of {shown.length}
        </p>
        <h2 id="tour-title" className="tour-title">
          {step.title}
        </h2>
        <p id="tour-body" className="tour-body">
          {step.body}
        </p>
        <div className="tour-actions">
          <button type="button" className="link-btn" onClick={stop}>
            {last ? "Close" : "Skip the tour"}
          </button>
          <span className="push" />
          {at > 0 && (
            <button type="button" className="btn quiet" onClick={() => setAt(at - 1)}>
              Back
            </button>
          )}
          <button ref={next} type="button" className="btn primary" onClick={() => (last ? stop() : setAt(at + 1))}>
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </>
  );
}
