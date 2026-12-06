"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";

const LINKS = [
  { href: "/", label: "Board", match: (p: string) => p === "/" || p.startsWith("/a/") },
  { href: "/network", label: "Network", match: (p: string) => p.startsWith("/network") },
  { href: "/order", label: "Order a review", match: (p: string) => p.startsWith("/order") || p.startsWith("/r/") },
  { href: "/cpa", label: "Books", match: (p: string) => p.startsWith("/cpa") },
] as const;

/**
 * The bar on every page. It lives in the root layout, so it stays mounted between pages and
 * the black pill can slide from the old link to the new one (about 200 ms). Under reduced
 * motion the pill only changes place.
 */
export function Navbar() {
  const path = usePathname() ?? "/";
  const current = LINKS.findIndex((l) => l.match(path));
  const nav = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const link = nav.current?.querySelectorAll<HTMLAnchorElement>("a")[current];
      setPill(link ? { x: link.offsetLeft, w: link.offsetWidth } : null);
    };
    place();
    const ro = new ResizeObserver(place);
    if (nav.current) ro.observe(nav.current);
    return () => ro.disconnect();
  }, [current]);

  return (
    <header className="navbar">
      <Link href="/" className="nav-logo" aria-label="Fortune 402, the board">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/fortune402-nav-full.svg" alt="" width={127} height={134} />
      </Link>
      <div className="nav-bar">
        <Link href="/" className="nav-name">
          Fortune 402
        </Link>
        <nav ref={nav} className="nav-links" aria-label="Sections">
          {pill && <span className="nav-pill" aria-hidden="true" style={{ width: pill.w, transform: `translateX(${pill.x}px)` }} />}
          {LINKS.map((l, i) => (
            <Link key={l.href} href={l.href} aria-current={i === current ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
