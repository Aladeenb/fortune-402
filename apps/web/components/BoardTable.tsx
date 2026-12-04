"use client";

import Link from "next/link";
import { useEffect, useState, type MouseEvent } from "react";
import { Drawer } from "vaul";
import type { Network } from "@fortune402/shared";
import type { AccountView, BoardRow, Money, WindowKey } from "@/lib/data";
import { accountHref, isZero, moneyLines } from "@/lib/format";
import { rowChips } from "@/lib/labels";
import { AccountDetail } from "./AccountDetail";
import { ChipTip } from "./ChipTip";
import { CopyButton } from "./CopyButton";
import { Lines } from "./Lines";

/** Below this width the account detail opens in a drawer instead of a new page. */
const NARROW = "(max-width: 720px)";

type Loaded = { key: string; view: AccountView } | { key: string; error: true };

interface Props {
  network: Network;
  window: WindowKey;
  rows: BoardRow[];
}

export function BoardTable({ network, window: win, rows }: Props) {
  const [selected, setSelected] = useState<BoardRow | null>(null);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const selectedId = selected?.books.accountId ?? null;
  const key = selectedId ? `${network}/${selectedId}/${win}` : null;

  useEffect(() => {
    if (!open || !selectedId || !key) return;
    const controller = new AbortController();
    fetch(`/api/account/${network}/${encodeURIComponent(selectedId)}?window=${win}`, { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<AccountView>) : Promise.reject(new Error(String(res.status)))))
      .then((view) => setLoaded({ key, view }))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error(err);
          setLoaded({ key, error: true });
        }
      });
    return () => controller.abort();
  }, [open, selectedId, key, network, win]);

  function onAgentClick(event: MouseEvent<HTMLAnchorElement>, row: BoardRow) {
    // Wide screens, and any modified click, follow the link as usual.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (!globalThis.matchMedia(NARROW).matches) return;
    event.preventDefault();
    setSelected(row);
    setOpen(true);
  }

  const current = loaded && loaded.key === key ? loaded : null;

  return (
    <>
      <table>
        <thead>
          <tr>
            <th className="l">#</th>
            <th className="l">Agent</th>
            <th>External revenue</th>
            <th className="wide-only">Related-party or self-test</th>
            <th className="wide-only mid-hide">Paid out</th>
            <th>
              <span className="wide-only">Independent </span>payers
            </th>
            <th className="l wide-only">Indicators</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const { books } = row;
            const related: Money = { raw: books.relatedRaw, usd: books.relatedUsd };
            return (
              <tr key={books.accountId}>
                <td className="l rank">{i + 1}</td>
                <td className="l">
                  <Link
                    className="agent"
                    href={accountHref(network, books.accountId, win)}
                    onClick={(e) => onAgentClick(e, row)}
                  >
                    <strong>{row.name ?? "unclaimed"}</strong>
                    <span className="id pair">
                      <span>{books.accountId}</span>
                      <span>{row.reviewed ? "reviewed" : "unreviewed"}</span>
                    </span>
                  </Link>
                </td>
                <td className="pos">
                  <Lines lines={moneyLines(network, { raw: books.externalRaw, usd: books.externalUsd })} />
                </td>
                <td className={isZero(related) ? "dim wide-only" : "neg wide-only"}>
                  <Lines lines={moneyLines(network, related)} />
                </td>
                <td className="wide-only mid-hide">
                  <Lines lines={moneyLines(network, { raw: books.paidOutRaw, usd: books.paidOutUsd })} />
                </td>
                <td>{books.payerCount}</td>
                <td className="l wide-only">
                  <span className="chips">
                    {rowChips(row).map((chip) => (
                      <ChipTip key={chip.key} chip={chip} />
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <Drawer.Root open={open} onOpenChange={setOpen}>
        <Drawer.Portal>
          <Drawer.Overlay className="drawer-overlay" />
          <Drawer.Content className="drawer" aria-describedby={undefined}>
            <div className="drawer-handle" aria-hidden="true" />
            {selected && (
              <>
                <div className="drawer-head">
                  <Drawer.Title>{selected.name ?? "unclaimed"}</Drawer.Title>
                  <p>
                    {network} · {selected.books.accountId} · {selected.reviewed ? "reviewed" : "unreviewed"}
                  </p>
                  <div className="actions">
                    <CopyButton value={selected.books.accountId} done="Account id copied" className="btn quiet">
                      Copy id
                    </CopyButton>
                    <Link className="btn quiet" href={accountHref(network, selected.books.accountId, win)}>
                      Open full page
                    </Link>
                  </div>
                </div>
                <div className="drawer-body">
                  {current === null && <p className="note">Loading the account…</p>}
                  {current !== null && "error" in current && (
                    <p className="note">Could not load this account. Open the full page instead.</p>
                  )}
                  {current !== null && "view" in current && <AccountDetail view={current.view} />}
                </div>
              </>
            )}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </>
  );
}
