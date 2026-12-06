"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
import { QUEST, STEPS, type QuestId, type TipId } from "@/lib/tips";

// The "Try it" checklist, after the CipherPhi demo: a panel in the corner of every page with
// seven steps. A step completes itself when the visitor does the real thing, or with "Done".
// "Go there" opens the step's page and lights up its target, with the tip beside it.
// `?tips=1` in the address starts it over.

const QUEST_KEY = "f402:quest";
const STEP_KEY = "f402:steps-v2";
const FAUCET = "https://portal.hedera.com/faucet";
const SHARE = "https://x.com/intent/post?text=I%20tried%20Fortune%20402%20end%20to%20end";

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
    // Storage refused (a private window): progress lasts until the tab closes.
  }
}

/** Pages the steps lead back to, as this browser last saw them. */
type Place = "account" | "order" | "pay" | "report";

interface Saved {
  done: QuestId[];
  /** null until the visitor opens or closes the panel: then it follows the screen width. */
  open: boolean | null;
  places: Partial<Record<Place, string>>;
}

const EMPTY: Saved = { done: [], open: null, places: {} };

interface Quest {
  done: readonly QuestId[];
  /** The target lit up, and the page it is on. */
  spot: { target: TipId; path: string } | null;
  complete: (id: QuestId) => void;
  remember: (places: Partial<Record<Place, string>>) => void;
  clearSpot: () => void;
}
const QuestContext = createContext<Quest | null>(null);

/** For components that mark a step done on their own event (a hovered label, a checked hash). */
export function useQuest() {
  return useContext(QuestContext);
}

const indexOf = (id: QuestId) => QUEST.findIndex((s) => s.id === id);

/** Where a step's "Go there" leads, from the places this browser has been. */
function hrefFor(id: QuestId, places: Saved["places"]): string {
  switch (id) {
    case "find":
      return "/";
    case "evidence":
    case "label":
      return places.account ?? "/";
    case "quote":
      return places.order ?? "/order";
    case "pay":
      return places.pay ?? places.order ?? "/order";
    case "hash":
      return places.report ?? places.pay ?? "/order";
    case "books":
      return "/cpa";
  }
}

export function TipsProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const savedRef = useRef<Saved | null>(null);
  const [spot, setSpot] = useState<Quest["spot"]>(null);

  useEffect(() => {
    const restart = new URLSearchParams(window.location.search).get("tips") === "1";
    const loaded = restart ? { ...EMPTY, open: true } : { ...EMPTY, ...load<Saved>(QUEST_KEY, EMPTY) };
    if (restart) save(QUEST_KEY, loaded);
    savedRef.current = loaded;
    setSaved(loaded);
  }, []);

  // A page's own effects run before this provider's, so a change that comes before loading
  // goes straight to storage, where loading then finds it.
  const update = useCallback((change: (s: Saved) => Saved) => {
    const base = savedRef.current ?? { ...EMPTY, ...load<Saved>(QUEST_KEY, EMPTY) };
    const next = change(base);
    if (next === base) return;
    save(QUEST_KEY, next);
    if (savedRef.current) {
      savedRef.current = next;
      setSaved(next);
    }
  }, []);

  // A step counts only in order: the steps before it must be done.
  const complete = useCallback(
    (id: QuestId) => {
      update((s) => {
        const i = indexOf(id);
        if (s.done.includes(id) || QUEST.slice(0, i).some((q) => !s.done.includes(q.id))) return s;
        return { ...s, done: [...s.done, id] };
      });
      const target = QUEST[indexOf(id)]!.target;
      setSpot((sp) => (sp?.target === target ? null : sp));
    },
    [update],
  );

  const remember = useCallback(
    (places: Partial<Record<Place, string>>) => update((s) => ({ ...s, places: { ...s.places, ...places } })),
    [update],
  );

  const clearSpot = useCallback(() => setSpot(null), []);

  const value = useMemo<Quest>(
    () => ({ done: saved?.done ?? [], spot, complete, remember, clearSpot }),
    [saved?.done, spot, complete, remember, clearSpot],
  );

  return (
    <QuestContext.Provider value={value}>
      {children}
      {saved && (
        <QuestPanel
          saved={saved}
          setOpen={(open) => update((s) => ({ ...s, open }))}
          restart={() => update((s) => ({ ...s, done: [] }))}
          complete={complete}
          go={(target, href) => setSpot({ target, path: new URL(href, window.location.origin).pathname })}
          spotting={spot !== null}
          clearSpot={clearSpot}
        />
      )}
    </QuestContext.Provider>
  );
}

const Check = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" className="q-ico">
    <circle cx="9" cy="9" r="9" fill="var(--clean)" />
    <path d="M5 9.3 L7.8 12 L13 6.5" fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function QuestPanel({
  saved,
  setOpen,
  restart,
  complete,
  go,
  spotting,
  clearSpot,
}: {
  saved: Saved;
  setOpen: (open: boolean) => void;
  restart: () => void;
  complete: (id: QuestId) => void;
  go: (target: TipId, href: string) => void;
  /** While a target is lit up the panel folds to its pill, so it never covers the target. */
  spotting: boolean;
  clearSpot: () => void;
}) {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 900px)");
    setWide(m.matches);
  }, []);
  const open = !spotting && (saved.open ?? wide);
  const done = QUEST.filter((s) => saved.done.includes(s.id)).length;
  const current = QUEST.findIndex((s) => !saved.done.includes(s.id));
  const finished = current < 0;
  const [picked, setPicked] = useState<number | null>(null);
  const expanded = picked ?? current;
  useEffect(() => setPicked(null), [current]);

  if (!open) {
    const C = 2 * Math.PI * 10;
    return (
      <div className="quest">
        <button
          type="button"
          className="quest-pill"
          aria-expanded="false"
          onClick={() => {
            clearSpot();
            setOpen(true);
          }}
        >
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" className="quest-ring">
            <circle cx="13" cy="13" r="10" fill="none" stroke="#444" strokeWidth="3" />
            <circle
              cx="13"
              cy="13"
              r="10"
              fill="none"
              stroke="var(--clean)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C * (1 - done / QUEST.length)}
            />
          </svg>
          Try it
          <span className="quest-count">
            {done}/{QUEST.length}
          </span>
          <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true">
            <path d="M1 7 L6 2 L11 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <div className="quest">
      <section className="quest-panel" aria-label="Try it checklist">
        <button type="button" className="quest-head" aria-expanded="true" onClick={() => setOpen(false)}>
          <span className="quest-name">
            <img src="/fortune402-mark.svg" alt="" width={40} height={32} />
            Try it
          </span>
          <span className="quest-name">
            <span className="quest-count">
              {done}/{QUEST.length}
            </span>
            <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true">
              <path d="M1 1 L6 6 L11 1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
        <div className="quest-bar" aria-hidden="true">
          <div style={{ width: `${(done / QUEST.length) * 100}%` }} />
        </div>

        {finished ? (
          <div className="quest-done">
            <svg className="q-pop" width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
              <circle cx="28" cy="28" r="28" fill="var(--clean)" />
              <path d="M16 29 L24.5 37 L40 20" fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h3>All seven done</h3>
            <p>You have checked the board end to end.</p>
            <div className="quest-actions">
              <button type="button" className="q-btn" onClick={restart}>
                Try again
              </button>
              <a className="q-btn dark" href={SHARE} target="_blank" rel="noreferrer">
                Share
              </a>
            </div>
          </div>
        ) : (
          <ol className="quest-steps">
            {QUEST.map((s, i) => {
              const isDone = saved.done.includes(s.id);
              const locked = !isDone && i !== current;
              const isOpen = !locked && expanded === i;
              const href = hrefFor(s.id, saved.places);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    className={`quest-row${i === current ? " current" : ""}${locked ? " locked" : ""}`}
                    disabled={locked}
                    aria-expanded={locked ? undefined : isOpen}
                    onClick={() => setPicked(isOpen ? -1 : i)}
                  >
                    {isDone ? (
                      <Check key="done" />
                    ) : i === current ? (
                      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="q-ico">
                        <circle cx="9" cy="9" r="8" fill="none" stroke="var(--ink)" strokeWidth="2" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="q-ico">
                        <rect x="4" y="8" width="10" height="7" rx="2" fill="none" stroke="#bbb" strokeWidth="1.6" />
                        <path d="M6 8 V6 a3 3 0 0 1 6 0 V8" fill="none" stroke="#bbb" strokeWidth="1.6" />
                      </svg>
                    )}
                    <span>{s.title}</span>
                    {locked && <span className="sr-only">, locked until the step before is done</span>}
                    {isDone && <span className="sr-only">, done</span>}
                  </button>
                  {isOpen && (
                    <div className="quest-more">
                      <p>{s.tip}</p>
                      <div className="quest-actions">
                        <Link
                          className="q-btn dark"
                          href={href}
                          onClick={(e) => {
                            // Already on that page (whatever its filters): light the target up without leaving.
                            if (new URL(href, window.location.origin).pathname === window.location.pathname) e.preventDefault();
                            go(s.target, href);
                          }}
                        >
                          Go there
                        </Link>
                        {!isDone && (
                          <button type="button" className="q-btn" onClick={() => complete(s.id)}>
                            Done
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <p className="quest-foot">
          <span>Hedera testnet</span>
          <a href={FAUCET} target="_blank" rel="noreferrer">
            Free test HBAR ↗
          </a>
        </p>
      </section>
    </div>
  );
}

/** Marks a step done, and remembers this page for the steps that come back to it. */
export function QuestMark({ done, place, extra }: { done?: QuestId; place?: Place; extra?: Partial<Record<Place, string>> }) {
  const quest = useQuest();
  const complete = quest?.complete;
  const remember = quest?.remember;
  const extraKey = JSON.stringify(extra ?? {});
  useEffect(() => {
    const here = `${window.location.pathname}${window.location.search}`;
    remember?.({ ...(JSON.parse(extraKey) as Partial<Record<Place, string>>), ...(place ? { [place]: here } : {}) });
    if (done) complete?.(done);
  }, [done, place, extraKey, complete, remember]);
  return null;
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
 * Wraps the thing a step points at. When the checklist lights it up, the page dims around a
 * ring and the step's tip sits beside it. `seen` marks a step done once the target has been
 * on screen for a moment, for steps that are about reading.
 */
export function Tip({ id, children, block, seen }: { id: TipId; children: ReactNode; block?: boolean; seen?: QuestId }) {
  const quest = useQuest();
  const pathname = usePathname();
  const open = quest?.spot?.target === id && quest.spot.path === pathname;
  const step = QUEST.findIndex((s) => s.target === id);
  const info = QUEST[step];
  const label = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const revealed = useRef(false);

  // Reading steps: done after the target has been half on screen for 1.5 seconds.
  const complete = quest?.complete;
  useEffect(() => {
    const el = anchor.current;
    if (!seen || !el || !complete) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer);
        if (entry?.isIntersecting) timer = setTimeout(() => complete(seen), 1500);
      },
      { threshold: 0.5 },
    );
    watch.observe(el);
    return () => {
      clearTimeout(timer);
      watch.disconnect();
    };
  }, [seen, complete]);

  const close = useCallback(() => {
    quest?.clearSpot();
    anchor.current?.querySelector<HTMLElement>("button:not([disabled]), a[href], input")?.focus({ preventScroll: true });
  }, [quest]);

  // Measure where the target is and put the bubble under it, or above when there is no room.
  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    if (!a) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = bubble.current?.offsetWidth ?? Math.min(340, vw - EDGE * 2);
    const h = bubble.current?.offsetHeight ?? 160;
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
    const focus = () => ok.current?.focus({ preventScroll: true });
    const modal = document.querySelector("dialog[open]");
    if (modal) modal.addEventListener("close", focus, { once: true });
    else focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && quest?.clearSpot();
    window.addEventListener("keydown", key);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", again, { capture: true });
      window.removeEventListener("resize", again);
      window.removeEventListener("keydown", key);
      watch.disconnect();
    };
  }, [open, place, quest]);

  // Once per lighting, scroll only as far as needed to show the target and the bubble together.
  useEffect(() => {
    if (!open || !placed || revealed.current || !bubble.current) return;
    revealed.current = true;
    const b = bubble.current.getBoundingClientRect();
    const top = Math.min(placed.ring.top, b.top) - 16;
    const bottom = Math.max(placed.ring.top + placed.ring.height, b.bottom) + 16;
    const vh = window.innerHeight;
    const dy = bottom - top <= vh ? (bottom > vh ? bottom - vh : top < 0 ? top : 0) : placed.ring.top - 16;
    if (Math.abs(dy) < 1) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: dy, behavior: still ? "auto" : "smooth" });
  }, [open, placed]);

  const Wrap = block ? "div" : "span";

  return (
    <Wrap
      ref={anchor as React.Ref<HTMLDivElement & HTMLSpanElement>}
      className={block ? "tip-anchor block" : "tip-anchor"}
      onClickCapture={(e) => {
        if (open && !(e.target as HTMLElement).closest(".spot")) quest?.clearSpot();
      }}
    >
      {children}
      {open &&
        info &&
        createPortal(
          <>
            {placed && <div className="spot-ring" aria-hidden="true" style={placed.ring} />}
            <div
              ref={bubble}
              className={placed?.above ? "spot above" : "spot"}
              role="dialog"
              aria-modal="false"
              aria-labelledby={`${label}-t`}
              aria-describedby={`${label}-b`}
              style={
                placed
                  ? ({ top: placed.top, left: placed.left, "--arrow": `${placed.arrow}px` } as React.CSSProperties)
                  : { visibility: "hidden" }
              }
            >
              <p className="spot-count">
                Step {step + 1} of {QUEST.length}
              </p>
              <p className="spot-title" id={`${label}-t`}>
                {info.title}
              </p>
              <p id={`${label}-b`}>{info.tip}</p>
              <div className="quest-actions">
                <button
                  ref={ok}
                  type="button"
                  className="q-btn light"
                  onClick={() => {
                    quest?.complete(info.id);
                    close();
                  }}
                >
                  Done
                </button>
                <button type="button" className="q-btn ghost" onClick={close}>
                  Close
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
 * The three steps: Check, Pay, Verify. Steps reached before link back to the page where
 * this browser last was for them; the current one carries aria-current; the rest are text.
 * `links` sets where a step leads from this page, reached or not: the account page sends Pay
 * to the order form for that account.
 */
export function DemoSteps({ step, links }: { step: 0 | 1 | 2; links?: Partial<Record<0 | 1 | 2, string>> }) {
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
        const fixed = i === step ? undefined : links?.[i as 0 | 1 | 2];
        const reached = i <= memory.furthest && memory.href[i];
        const state = i === step ? "current" : reached ? "done" : fixed ? "next" : "todo";
        const href = fixed ?? memory.href[i];
        return (
          <li key={name} className={state} aria-current={state === "current" ? "step" : undefined}>
            {state === "next" && href ? (
              <Link href={href}>
                {i + 1} {name}
              </Link>
            ) : state === "done" && href ? (
              <Link href={href}>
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

