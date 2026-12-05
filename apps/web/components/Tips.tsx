"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { REPO_URL } from "@/lib/format";
import { STEPS, TIPS, type TipId } from "@/lib/tips";

// First-visit tips, after the CipherPhi demo: one bubble at a time, under the thing to use
// next. Of the tips whose target is on the page, the earliest unseen one shows. Using the
// target or pressing "Got it" moves on; "Skip tips" turns them off for good. A short notice
// comes first, once, and the tips wait for it. `?tips=1` in the address starts them over.

const SEEN = "f402:tips";
const OFF = "off";
const INTRO = "f402:intro";
const DONE = "f402:demo-done";
/** Report ids this browser paid for and saw delivered; the closing message shows on those. */
export const PAID_REPORTS = "f402:paid-reports";
const STEP_KEY = "f402:steps-v2";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  } catch {
    // Storage refused (a private window): the tips simply come back next time.
  }
}

interface Tips {
  active: TipId | null;
  mount: (id: TipId) => () => void;
  dismiss: (id: TipId) => void;
  skip: () => void;
  replay: () => void;
}
const TipsContext = createContext<Tips | null>(null);

interface State {
  ready: boolean;
  off: boolean;
  seen: TipId[];
}

export function TipsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ ready: false, off: true, seen: [] });
  const [mounted, setMounted] = useState<TipId[]>([]);
  const [intro, setIntro] = useState(false);

  useEffect(() => {
    const restart = new URLSearchParams(window.location.search).get("tips") === "1";
    if (restart) {
      save(SEEN, "[]");
      save(INTRO, "1");
    }
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(SEEN);
    } catch {
      raw = null;
    }
    const off = raw === OFF;
    const seen = off ? [] : load<TipId[]>(SEEN, []);
    const introDone = load<string | number>(INTRO, "0") === 1 || restart;
    setState({ ready: introDone, off, seen });
    if (!introDone) setIntro(true);
  }, []);

  const mount = useCallback((id: TipId) => {
    setMounted((m) => [...m, id]);
    return () =>
      setMounted((m) => {
        const i = m.indexOf(id);
        return i < 0 ? m : [...m.slice(0, i), ...m.slice(i + 1)];
      });
  }, []);

  const dismiss = useCallback((id: TipId) => {
    setState((s) => {
      if (s.off || s.seen.includes(id)) return s;
      const seen = [...s.seen, id];
      save(SEEN, seen);
      return { ...s, seen };
    });
  }, []);

  const skip = useCallback(() => {
    save(SEEN, OFF);
    setState((s) => ({ ...s, off: true }));
  }, []);

  const replay = useCallback(() => {
    save(SEEN, "[]");
    setState((s) => ({ ...s, ready: true, off: false, seen: [] }));
  }, []);

  const closeIntro = useCallback((withTips: boolean) => {
    save(INTRO, "1");
    if (!withTips) save(SEEN, OFF);
    setIntro(false);
    setState((s) => ({ ...s, ready: true, off: !withTips || s.off }));
  }, []);

  const active = useMemo(() => {
    if (!state.ready || state.off) return null;
    const due = (t: (typeof TIPS)[number]) =>
      mounted.includes(t.id) &&
      !state.seen.includes(t.id) &&
      (!("after" in t) || state.seen.includes(t.after as TipId));
    return TIPS.find(due)?.id ?? null;
  }, [state, mounted]);

  const value = useMemo(() => ({ active, mount, dismiss, skip, replay }), [active, mount, dismiss, skip, replay]);
  return (
    <TipsContext.Provider value={value}>
      {children}
      {intro && <Intro onClose={closeIntro} />}
    </TipsContext.Provider>
  );
}

/** The notice before anything else, once per browser. */
function Intro({ onClose }: { onClose: (withTips: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="notice"
      aria-labelledby="intro-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose(true);
      }}
    >
      <p className="notice-kicker">ETHGlobal hackathon entry · Hedera</p>
      <h2 id="intro-title">Who really earns from x402 on Hedera?</h2>
      <p>
        This board reads every x402 payment settled on Hedera and sets aside the money agents paid themselves,
        with the evidence attached. The figures are real, read from the Hedera mirror node.
      </p>
      <p>
        Ordering a review runs on Hedera testnet, so it costs test HBAR, which has no value. Short tips show you
        around: find an agent, check its evidence, pay for a review, verify the report.
      </p>
      <div className="dialog-actions">
        <button type="button" className="btn primary" autoFocus onClick={() => onClose(true)}>
          Show me around
        </button>
        <button type="button" className="link-btn" onClick={() => onClose(false)}>
          Skip the tips
        </button>
      </div>
    </dialog>
  );
}

const GAP = 14;
const EDGE = 12;
const RING = 6;

interface Placed {
  ring: { top: number; left: number; width: number; height: number };
  top: number;
  left: number;
  arrow: number;
  above: boolean;
}

/**
 * Wraps the thing a tip points at. Using it counts as reading the tip. The bubble and its ring
 * are drawn above the page, so a table that scrolls sideways cannot clip them.
 */
export function Tip({ id, children, block }: { id: TipId; children: ReactNode; block?: boolean }) {
  const tips = useContext(TipsContext);
  const mount = tips?.mount;
  useEffect(() => mount?.(id), [mount, id]);
  const open = tips?.active === id;
  const label = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const revealed = useRef(false);

  const gotIt = useCallback(() => {
    tips?.dismiss(id);
    anchor.current?.querySelector<HTMLElement>("button:not([disabled]), a[href], input")?.focus({ preventScroll: true });
  }, [tips, id]);

  // Measure where the target is and put the bubble under it, or above when there is no room.
  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    if (!a) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = bubble.current?.offsetWidth ?? Math.min(360, vw - EDGE * 2);
    const h = bubble.current?.offsetHeight ?? 180;
    const below = a.bottom + RING + GAP;
    const above = below + h > vh - EDGE && a.top - RING - GAP - h > EDGE;
    const left = Math.min(Math.max(EDGE, a.left), vw - w - EDGE);
    const arrow = Math.min(Math.max(16, a.left + Math.min(28, a.width / 2) - left), w - 24);
    setPlaced({
      ring: { top: a.top - RING, left: a.left - RING, width: a.width + RING * 2, height: a.height + RING * 2 },
      top: above ? a.top - RING - GAP - h : below,
      left,
      arrow,
      above,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPlaced(null);
      revealed.current = false;
      return;
    }
    place();
  }, [open, place]);

  // Keep it in place while the page scrolls, resizes or loads content above the target.
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener("scroll", again, { capture: true, passive: true });
    window.addEventListener("resize", again);
    const watch = new ResizeObserver(again);
    watch.observe(document.body);
    if (anchor.current) watch.observe(anchor.current);
    // Behind an open dialog, focus waits for it to close.
    const focus = () => ok.current?.focus({ preventScroll: true });
    const modal = document.querySelector("dialog[open]");
    if (modal) modal.addEventListener("close", focus, { once: true });
    else focus();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", again, { capture: true });
      window.removeEventListener("resize", again);
      watch.disconnect();
    };
  }, [open, place]);

  // Once per opening, scroll only as far as needed to show the target and the bubble together.
  useEffect(() => {
    if (!open || !placed || revealed.current || !bubble.current) return;
    revealed.current = true;
    const b = bubble.current.getBoundingClientRect();
    const top = Math.min(placed.ring.top, b.top) - 16;
    const bottom = Math.max(placed.ring.top + placed.ring.height, b.bottom) + 16;
    const vh = window.innerHeight;
    const dy = bottom - top <= vh ? (bottom > vh ? bottom - vh : top < 0 ? top : 0) : b.top - 16;
    if (Math.abs(dy) < 1) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: dy, behavior: still ? "auto" : "smooth" });
  }, [open, placed]);

  const index = TIPS.findIndex((t) => t.id === id);
  const tip = TIPS[index];
  const Wrap = block ? "div" : "span";

  return (
    <Wrap
      ref={anchor as React.Ref<HTMLDivElement & HTMLSpanElement>}
      className={block ? "tip-anchor block" : "tip-anchor"}
      onClickCapture={(e) => {
        if (open && !(e.target as HTMLElement).closest(".tip")) tips?.dismiss(id);
      }}
    >
      {children}
      {open &&
        tip &&
        createPortal(
          <>
            {placed && <div className="tip-ring" aria-hidden="true" style={placed.ring} />}
            <div
              ref={bubble}
              className={placed?.above ? "tip above" : "tip"}
              role="dialog"
              aria-modal="false"
              aria-labelledby={`${label}-t`}
              aria-describedby={`${label}-b`}
              style={
                placed
                  ? ({ top: placed.top, left: placed.left, "--arrow": `${placed.arrow}px` } as React.CSSProperties)
                  : { visibility: "hidden" }
              }
              onKeyDown={(e) => e.key === "Escape" && gotIt()}
            >
              <p className="tip-count">
                Tip {index + 1} of {TIPS.length}
              </p>
              <p className="tip-title" id={`${label}-t`}>
                {tip.title}
              </p>
              <p id={`${label}-b`}>{tip.body}</p>
              <div className="tip-actions">
                <button ref={ok} type="button" className="btn tip-ok" onClick={gotIt}>
                  Got it
                </button>
                <button type="button" className="link-btn" onClick={() => tips?.skip()}>
                  Skip tips
                </button>
              </div>
            </div>
          </>,
          document.body,
        )}
    </Wrap>
  );
}

/**
 * The four steps: Find, Check, Pay, Verify. Steps reached before link back to the page where
 * this browser last was for them; the current one carries aria-current; the rest are text.
 */
export function DemoSteps({ step }: { step: 0 | 1 | 2 }) {
  const [memory, setMemory] = useState<{ furthest: number; href: (string | null)[] }>({
    furthest: step,
    href: [null, null, null],
  });

  useEffect(() => {
    const before = load<{ furthest: number; href: (string | null)[] }>(STEP_KEY, { furthest: 0, href: [null, null, null] });
    const href = [...before.href].slice(0, 3);
    href[step] = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const next = { furthest: Math.max(Math.min(before.furthest, 2), step), href };
    save(STEP_KEY, next);
    setMemory(next);
  }, [step]);

  return (
    <ol className="step-pills" aria-label="Progress">
      {STEPS.map((name, i) => {
        const state = i === step ? "current" : i <= memory.furthest && memory.href[i] ? "done" : "todo";
        return (
          <li key={name} className={state} aria-current={state === "current" ? "step" : undefined}>
            {state === "done" ? (
              <Link href={memory.href[i]!}>
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M2 6.5 L5 9 L10 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {name}
                <span className="sr-only">, done, go back</span>
              </Link>
            ) : (
              <span>
                {i + 1} {name}
                {state === "todo" && <span className="sr-only">, not reached yet</span>}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Remembers that this browser saw its own order delivered, so its report closes the demo. */
export function rememberPaidReport(reportId: string) {
  const ids = load<string[]>(PAID_REPORTS, []);
  if (!ids.includes(reportId)) save(PAID_REPORTS, [...ids, reportId].slice(-20));
}

const ARCHITECTURE = `${REPO_URL}/blob/main/docs/ARCHITECTURE.md`;

/** The closing message, once per browser, on the report of an order this browser paid for. */
export function DemoEnd({ reportId }: { reportId: string }) {
  const tips = useContext(TipsContext);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const done = load<string | number>(DONE, "0") === 1;
    if (!done && load<string[]>(PAID_REPORTS, []).includes(reportId)) ref.current?.showModal();
  }, [reportId]);
  const remember = () => save(DONE, "1");
  return (
    <dialog ref={ref} className="notice" aria-labelledby="demo-end-title" onClose={remember}>
      <p className="notice-kicker">Demo complete</p>
      <h2 id="demo-end-title">You followed one paid review from start to finish</h2>
      <p>
        You found an agent, checked the evidence behind its revenue, paid the review agent over x402 with your
        wallet, and got a report whose fingerprint anyone can check on Hedera.
      </p>
      <ul>
        <li>
          <Link href="/cpa" onClick={() => ref.current?.close()}>
            The agent&rsquo;s own books, published to HCS
          </Link>
        </li>
        <li>
          <a href={ARCHITECTURE} target="_blank" rel="noreferrer">
            How it works: the architecture ↗
          </a>
        </li>
        <li>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            The source code ↗
          </a>
        </li>
      </ul>
      <form method="dialog" className="dialog-actions">
        <button className="btn primary" autoFocus onClick={remember}>
          Keep exploring
        </button>
        <button
          type="submit"
          className="link-btn"
          onClick={() => {
            remember();
            tips?.replay();
          }}
        >
          Replay the tips
        </button>
      </form>
    </dialog>
  );
}
