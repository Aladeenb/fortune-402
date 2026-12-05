"use client";

import { Drawer } from "@base-ui/react/drawer";
import Link from "next/link";
import { useEffect, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type { Network } from "@fortune402/shared";
import type { AccountView, BoardRow, Money, WindowKey } from "@/lib/data";
import { accountHref, cleanName, formatCount, hashscanAccount, hashscanTx, isZero, moneyParts, sameMoney } from "@/lib/format";
import { rowChips } from "@/lib/labels";
import { AccountDetail } from "./AccountDetail";
import { Amount, AmountText, Count } from "./Amount";
import { ChipTip, ChipTipGroup } from "./ChipTip";
import { CopyButton } from "./CopyButton";
import { Ext } from "./Ext";
import { Tip } from "./Tips";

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
}

export function BoardTable({ network, window: win, rows }: Props) {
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
  }

  // Rows are ranked by external revenue from unclustered payers, then by clustered revenue.
  // Equal on both shares a rank: 1, 2, 2, 4.
  const clusteredOf = (row: BoardRow): Money => ({ raw: row.books.clusteredRaw ?? {}, usd: null });
  const ranks: number[] = [];
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    const tied =
      prev !== undefined &&
      sameMoney(
        { raw: prev.books.externalRaw, usd: prev.books.externalUsd },
        { raw: row.books.externalRaw, usd: row.books.externalUsd },
      ) &&
      sameMoney(clusteredOf(prev), clusteredOf(row));
    ranks.push(tied ? (ranks[i - 1] ?? i + 1) : i + 1);
  });
  const tiedRanks = new Set(ranks.filter((r, i) => ranks.indexOf(r) !== i));
  const rankText = (i: number) => {
    const rank = ranks[i] ?? i + 1;
    return `${formatCount(rank)}${tiedRanks.has(rank) ? "=" : ""}`;
  };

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
      <ChipTipGroup>
        <div className="table-wrap">
          <table className="board">
            <thead>
              <tr>
                <th className="l">#</th>
                <th className="l">Agent</th>
                <th>External revenue</th>
<th className="wide-only">Related-party or self-test</th>
                <th className="wide-only mid-hide">Paid out</th>
                <th title="Independent payers: a cluster of payers created by one account counts as one">
                  {/* The long word sets this column's width; it goes where Paid out goes. */}
                  <span className="wide-only mid-hide">Independent </span>payers
                </th>
<th className="l wide-only">Indicators</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const { books } = row;
                const name = cleanName(row.name);
                // Rolling digits cost a custom element each. Past the first screens, plain text.
                const rolls = i < ROLLING_ROWS;
                const Figure = rolls ? Amount : AmountText;
                const external: Money = { raw: books.externalRaw, usd: books.externalUsd };
                const related: Money = { raw: books.relatedRaw, usd: books.relatedUsd };
                const clustered = clusteredOf(row);
                // The creation transaction behind the largest payer cluster.
                const clusterEvidence = books.indicators.find((ind) => ind.rule === "R6" && ind.evidenceTs)?.evidenceTs;
                // The creation transaction behind the first link that set revenue aside.
                const evidence = row.links.find((l) => l.kind === "related");
                // The first row carries the board's tips: what its figure means, and how to open an agent.
                const first = (id: "agent" | "revenue", node: ReactNode) => (i === 0 ? <Tip id={id}>{node}</Tip> : node);
                return (
                  <tr key={books.accountId}>
                    <td className="l rank">{rankText(i)}</td>
                    <td className="l agent-cell">
                      {first("agent", agentLink(
                        row,
                        "agent",
                        <>
                          {/* An account with no claimed name is known by its id; a bold "unclaimed"
                              on every row said nothing and hid the one thing that tells rows apart. */}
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
                        </>,
                      ))}
                      <span className="id">
                        {/* Reports do not exist yet, so only a bought one is worth a word. */}
                        {row.reviewed ? "reviewed · " : ""}
                        <Ext href={hashscanAccount(network, books.accountId)}>HashScan ↗</Ext>
                      </span>
                    </td>
                    <td className="pos">
                      {first("revenue", <Figure parts={moneyParts(network, external)} />)}
                      {!isZero(clustered) && (
                        <span className="sub-line" title="Part of the external revenue above: paid by payers created by one account.">
                          {/* Each asset stays whole; two of them may take two lines on a phone. */}
                          {moneyParts(network, clustered).map((part, n) => (
                            <span key={part.key}>
                              <span className="amt">{n > 0 ? `+ ${part.text}` : part.text}</span>{" "}
                            </span>
                          ))}
                          clustered
                        </span>
                      )}
                      {/* The related-party column does not fit a phone; what it says still must. */}
                      {!isZero(related) && (
                        <span className="sub-line aside narrow-only" title="Paid by related parties or self-tests. Not counted above.">
                          {moneyParts(network, related).map((part, n) => (
                            <span key={part.key}>
                              <span className="amt">{n > 0 ? `+ ${part.text}` : part.text}</span>{" "}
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
                          const all = unfolded.has(books.accountId) || chips.length <= CHIPS_SHOWN + 1;
                          return (
                            <>
                              {(all ? chips : chips.slice(0, CHIPS_SHOWN)).map((chip) => (
                                <ChipTip key={chip.key} chip={chip} />
                              ))}
                              {!all && (
                                <button
                                  type="button"
                                  className="chip more"
                                  aria-label={`Show ${chips.length - CHIPS_SHOWN} more indicators`}
                                  onClick={() => setUnfolded((u) => new Set(u).add(books.accountId))}
                                >
                                  +{chips.length - CHIPS_SHOWN} more
                                </button>
                              )}
                            </>
                          );
                        })()}
                        {evidence && (
                          <Ext href={hashscanTx(network, evidence.evidenceTs)} className="quiet">
                            creation evidence ↗
                          </Ext>
                        )}
                        {clusterEvidence && (
                          <Ext href={hashscanTx(network, clusterEvidence)} className="quiet">
                            cluster evidence ↗
                          </Ext>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </ChipTipGroup>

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
