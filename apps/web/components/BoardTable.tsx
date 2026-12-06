"use client";

import { Drawer } from "@base-ui/react/drawer";
import { Ago } from "./Ago";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as KeyboardEvent_,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { Network } from "@fortune402/shared";
import type { AccountView, BoardRow, Money, WindowKey } from "@/lib/data";
import { CopyId } from "./CopyId";
import { orderHref } from "@/lib/paid";
import { accountHref, cleanName, formatCount, formatTs, hashscanAccount, hashscanTx, isZero, moneyParts, sameMoney } from "@/lib/format";
import { rowChips } from "@/lib/labels";
import { AccountDetail } from "./AccountDetail";
import { Amount, AmountText, Count } from "./Amount";
import { ChipTip, ChipTipGroup } from "./ChipTip";
import { CopyButton } from "./CopyButton";
import { Ext } from "./Ext";
import { Identicon } from "./Identicon";
import { Info, InfoGroup } from "./Info";
import { Tip, useQuest } from "./Tips";

/** Rows whose figures roll when they change. A 300-row board froze for seconds with all of them rolling. */
const ROLLING_ROWS = 40;
/** Indicator chips shown before "+N more". */
const CHIPS_SHOWN = 2;

/** Below this width the account detail opens in a drawer instead of a new page. */
const NARROW = "(max-width: 720px)";

// Account views already fetched in this tab. A press starts the fetch, so by the time the
// drawer has opened its content is usually there and nothing has to arrive late.
const cache = new Map<string, AccountView>();
const pending = new Map<string, Promise<AccountView>>();

function load(key: string, url: string): Promise<AccountView> {
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  let request = pending.get(key);
  if (!request) {
    request = fetch(url)
      .then((res) => (res.ok ? (res.json() as Promise<AccountView>) : Promise.reject(new Error(String(res.status)))))
      .then((view) => {
        cache.set(key, view);
        return view;
      })
      .finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

type Detail = { key: string; view: AccountView; late: boolean } | { key: string; error: true };

interface Props {
  network: Network;
  window: WindowKey;
  rows: BoardRow[];
  /** The network and window pills, left of the search field. */
  controls?: ReactNode;
  /** The live mark, right of the search field. */
  live?: ReactNode;
  /** The column beside the table. */
  aside?: ReactNode;
}

/** Page buttons: the first, the last, and the ones around the current page; gaps as null. */
function pageList(count: number, current: number): (number | null)[] {
  const keep = new Set([0, count - 1, current - 1, current, current + 1].filter((p) => p >= 0 && p < count));
  const out: (number | null)[] = [];
  [...keep].sort((a, b) => a - b).forEach((p, i, all) => {
    if (i > 0 && p - all[i - 1]! > 1) out.push(null);
    out.push(p);
  });
  return out;
}

export function BoardTable({ network, window: win, rows, controls, live, aside }: Props) {
  const [selected, setSelected] = useState<BoardRow | null>(null);
  const [open, setOpen] = useState(false);
  /** Rows whose chips were all opened. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const [detail, setDetail] = useState<Detail | null>(null);

  const keyOf = (accountId: string) => `${network}/${accountId}/${win}`;
  const urlOf = (accountId: string) => {
    const params = new URLSearchParams({ window: win });
    return `/api/account/${network}/${encodeURIComponent(accountId)}?${params.toString()}`;
  };

  const selectedId = selected?.books.accountId ?? null;
  const key = selectedId ? keyOf(selectedId) : null;

  useEffect(() => {
    if (!open || !selectedId || !key) return;
    let stale = false;
    const hit = cache.get(key);
    if (hit) {
      setDetail({ key, view: hit, late: false });
      return;
    }
    load(key, urlOf(selectedId))
      .then((view) => {
        if (!stale) setDetail({ key, view, late: true });
      })
      .catch((err: unknown) => {
        console.error(err);
        if (!stale) setDetail({ key, error: true });
      });
    return () => {
      stale = true;
    };
    // urlOf depends only on the values listed here.
  }, [open, selectedId, key]);

  function isNarrow() {
    return globalThis.matchMedia(NARROW).matches;
  }

  const quest = useQuest();

  function onAgentPress(event: PointerEvent<HTMLAnchorElement>, row: BoardRow) {
    if (event.button !== 0 || !isNarrow()) return;
    const id = row.books.accountId;
    void load(keyOf(id), urlOf(id)).catch(() => undefined);
  }

  function onAgentClick(event: MouseEvent<HTMLAnchorElement>, row: BoardRow) {
    // Wide screens, and any modified click, follow the link as usual.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (!isNarrow()) return;
    event.preventDefault();
    setSelected(row);
    setOpen(true);
    // On a phone the id opens this sheet, not the account page. Opening it is the checklist's
    // first step, and the next step's "Go there" leads to the full page.
    const id = row.books.accountId;
    quest?.remember({ account: accountHref(network, id, win), order: orderHref(id, network, win) });
    quest?.complete("find");
  }

  // Rows are ranked by external revenue from unclustered payers, then by clustered revenue.
  // Rows equal on both share a band, as in university rankings: 4–6.
  const clusteredOf = (row: BoardRow): Money => ({ raw: row.books.clusteredRaw ?? {}, usd: null });
  const bands = useMemo(() => {
    const out: { first: number; last: number }[] = [];
    rows.forEach((row, i) => {
      const prev = rows[i - 1];
      const tied =
        prev !== undefined &&
        sameMoney(
          { raw: prev.books.externalRaw, usd: prev.books.externalUsd },
          { raw: row.books.externalRaw, usd: row.books.externalUsd },
        ) &&
        sameMoney(clusteredOf(prev), clusteredOf(row));
      out.push(tied ? out[i - 1]! : { first: i + 1, last: i + 1 });
      out[i]!.last = i + 1;
    });
    return out;
  }, [rows]);
  const rankText = (i: number) => {
    const band = bands[i];
    if (!band) return formatCount(i + 1);
    return band.first === band.last ? formatCount(band.first) : `${formatCount(band.first)}–${formatCount(band.last)}`;
  };

  // Search filters as you type; a full account id that is on the board opens its page.
  const router = useRouter();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const q = query.trim();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      search.current?.focus();
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, []);
  const shown = useMemo(
    () => rows.map((row, i) => ({ row, i })).filter(({ row }) => !q || row.books.accountId.includes(q) || (row.name ?? "").toLowerCase().includes(q.toLowerCase())),
    [rows, q],
  );
  function onSearchKey(e: KeyboardEvent_<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    const hit = rows.find((r) => r.books.accountId === q);
    if (hit) router.push(accountHref(network, hit.books.accountId, win));
  }

  // Pages of 10, 25 or 50 rows. A band of tied rows stays on one page when it fits on one;
  // a longer band runs over several pages, and each row still shows the band's rank.
  const [size, setSize] = useState<number>(10);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [q, size, network, win]);
  const pages = useMemo(() => {
    const out: { from: number; to: number }[] = [];
    let from = 0;
    while (from < shown.length) {
      let to = Math.min(from + size, shown.length);
      const band = bands[shown[to - 1]?.i ?? -1];
      const fits = band !== undefined && band.last - band.first + 1 <= size;
      while (to < shown.length && !q && fits && bands[shown[to]!.i] === band) to++;
      out.push({ from, to });
      from = to;
    }
    return out;
  }, [shown, size, bands, q]);
  const at = pages[Math.min(page, Math.max(0, pages.length - 1))] ?? { from: 0, to: 0 };
  const pageRows = shown.slice(at.from, at.to);

  const agentLink = (row: BoardRow, className: string, children: ReactNode) => (
    <Link
      className={className}
      href={accountHref(network, row.books.accountId, win)}
      onPointerDown={(e) => onAgentPress(e, row)}
      onClick={(e) => onAgentClick(e, row)}
    >
      {children}
    </Link>
  );

  const current = detail && detail.key === key ? detail : null;
  const selectedName = selected ? cleanName(selected.name) : null;

  return (
    <>
      <div className="board-bar">
        {controls}
        <label className="search">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M11 11 L14.5 14.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <span className="sr-only">Search agents</span>
          <input
            ref={search}
            type="search"
            placeholder="Search account id"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd aria-hidden="true">/</kbd>
        </label>
        {live}
      </div>

      <div className="grid">
      <main>
      <InfoGroup>
      <ChipTipGroup>
        <div className="table-wrap">
          <table className="board">
            <thead>
              <tr>
                <th className="rank-h">Rank</th>
                <th className="l">Agent</th>
                <th>Revenue</th>
                <th className="wide-only">
                  <Info label="Set aside" content="Revenue from related parties or self-tests. It does not count towards rank.">
                    Set aside
                  </Info>
                </th>
                <th className="wide-only mid-hide">Paid out</th>
                <th>
                  <Info label="Payers" content="Independent payers. A cluster of payers created by one account counts as one.">
                    Payers
                  </Info>
                </th>
                <th className="l wide-only">Indicators</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="l dim">
                    No agent on this board matches &ldquo;{q}&rdquo;.
                  </td>
                </tr>
              )}
              {pageRows.map(({ row, i }, n) => {
                const { books } = row;
                const name = cleanName(row.name);
                // Rolling digits cost a custom element each. Past the first screens, plain text.
                const rolls = i < ROLLING_ROWS;
                const Figure = rolls ? Amount : AmountText;
                const external: Money = { raw: books.externalRaw, usd: books.externalUsd };
                const related: Money = { raw: books.relatedRaw, usd: books.relatedUsd };
                // The first row's id is what the checklist's first step lights up.
                const first = (node: ReactNode) => (i === 0 ? <Tip id="agent">{node}</Tip> : node);
                return (
                  <tr key={books.accountId} className="rise" style={{ animationDelay: `${n * 40}ms` }}>
                    <td className="rank">{rankText(i)}</td>
                    <td className="l agent-cell">
                      <div className="agent-row">
                      {first(agentLink(
                        row,
                        "agent",
                        <>
                          <Identicon id={books.accountId} />
                          <span className="agent-name">
                            {/* An account with no claimed name is known by its id. */}
                            {name ? (
                              <>
                                <strong dir="auto" title={name}>
                                  {name}
                                </strong>
                                <span className="id">{books.accountId}</span>
                              </>
                            ) : (
                              <strong className="acct">{books.accountId}</strong>
                            )}
                          </span>
                        </>,
                      ))}
                      <CopyId id={books.accountId} />
                      </div>
                      {row.lastPaidTs && (
                        <a
                          className="last-paid"
                          href={hashscanTx(network, row.lastPaidTs) ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          title={`Last x402 payment received: ${formatTs(row.lastPaidTs)}. Opens HashScan.`}
                        >
                          <Ago ts={row.lastPaidTs} prefix="Last paid " />
                        </a>
                      )}
                    </td>
                    <td className="pos">
                      <Figure parts={moneyParts(network, external)} />
                      {/* The set-aside column does not fit a phone; what it says still must. */}
                      {!isZero(related) && (
                        <span className="sub-line narrow-only" title="Paid by related parties or self-tests. Not counted above.">
                          {moneyParts(network, related).map((part, k) => (
                            <span key={part.key}>
                              <span className="amt">{k > 0 ? `+ ${part.text}` : part.text}</span>{" "}
                            </span>
                          ))}
                          set aside
                        </span>
                      )}
                    </td>
                    <td className={isZero(related) ? "dim wide-only" : "neg wide-only"}>
                      <Figure parts={moneyParts(network, related)} />
                    </td>
                    <td className="wide-only mid-hide">
                      <Figure parts={moneyParts(network, { raw: books.paidOutRaw, usd: books.paidOutUsd })} />
                    </td>
                    <td className="payers">
                      {rolls ? <Count value={books.payerCount} /> : formatCount(books.payerCount)}
                    </td>
                    <td className="l wide-only">
                      <span className="chips">
                        {(() => {
                          // Two chips and a count keep every row one line high; the rest open on request.
                          const chips = rowChips(row);
                          const folds = chips.length > CHIPS_SHOWN + 1;
                          const all = !folds || unfolded.has(books.accountId);
                          const toggle = () =>
                            setUnfolded((u) => {
                              const next = new Set(u);
                              if (next.has(books.accountId)) next.delete(books.accountId);
                              else next.add(books.accountId);
                              return next;
                            });
                          return (
                            <>
                              {(all ? chips : chips.slice(0, CHIPS_SHOWN)).map((chip) => (
                                <ChipTip key={chip.key} chip={chip} />
                              ))}
                              {folds && (
                                <button
                                  type="button"
                                  className="chip more"
                                  aria-expanded={all}
                                  aria-label={all ? "Show fewer indicators" : `Show ${chips.length - CHIPS_SHOWN} more indicators`}
                                  onClick={toggle}
                                >
                                  {all ? "Less" : `+${chips.length - CHIPS_SHOWN}`}
                                </button>
                              )}
                            </>
                          );
                        })()}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <nav className="pager" aria-label="Pages">
            <span className="pager-count">
              {shown.length === 0 ? "0" : `${formatCount(at.from + 1)}–${formatCount(at.to)}`} of {formatCount(shown.length)}
            </span>
            <div className="pager-pages">
              <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>
                ←
              </button>
              {pageList(pages.length, page).map((p, k) =>
                p === null ? (
                  <span key={`gap-${k}`} className="pager-gap">
                    …
                  </span>
                ) : (
                  <button key={p} type="button" aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>
                    {p + 1}
                  </button>
                ),
              )}
              <button
                type="button"
                aria-label="Next page"
                disabled={page >= pages.length - 1}
                onClick={() => setPage(page + 1)}
              >
                →
              </button>
            </div>
            <label className="pager-size">
              Rows
              <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
                {[10, 25, 50].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </nav>
        </div>
      </ChipTipGroup>
      </InfoGroup>
      </main>
      {aside && <aside>{aside}</aside>}
      </div>

      <Drawer.Root open={open} onOpenChange={setOpen}>
        <Drawer.Portal>
          <Drawer.Backdrop className="drawer-backdrop" />
          <Drawer.Viewport className="drawer-viewport">
            <Drawer.Popup className="drawer">
              <div className="drawer-handle" aria-hidden="true" />
              {selected && (
                <Drawer.Content className="drawer-content">
                  <div className="drawer-head">
                    <Drawer.Title className="drawer-title" dir="auto">
                      {selectedName ?? selected.books.accountId}
                    </Drawer.Title>
                    <Drawer.Description className="drawer-sub">
                      {network} ·{" "}
                      <Ext href={hashscanAccount(network, selected.books.accountId)}>{selected.books.accountId} ↗</Ext> ·{" "}
                      {selected.reviewed ? "reviewed" : "unreviewed"}
                    </Drawer.Description>
                    <div className="actions">
                      <CopyButton value={selected.books.accountId} done="Account id copied" className="btn quiet">
                        Copy id
                      </CopyButton>
                      <Link className="btn quiet" href={accountHref(network, selected.books.accountId, win)}>
                        Open full page
                      </Link>
                      <Drawer.Close className="btn quiet push">Close</Drawer.Close>
                    </div>
                  </div>
                  <div className="drawer-body">
                    {current === null && <p className="note loading">Loading the account…</p>}
                    {current !== null && "error" in current && (
                      <p className="note">Could not load this account. Open the full page instead.</p>
                    )}
                    {current !== null && "view" in current && (
                      // Content that was ready when the drawer opened rides in with it.
                      // Only content that arrives after it fades in, so it does not pop.
                      <div className={current.late ? "arrive" : undefined}>
                        <AccountDetail view={current.view} />
                      </div>
                    )}
                  </div>
                </Drawer.Content>
              )}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    </>
  );
}
