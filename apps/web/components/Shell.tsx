import Link from "next/link";
import type { ReactNode } from "react";
import type { Network } from "@fortune402/shared";
import type { WindowKey } from "@/lib/data";
import { NETWORKS, WINDOWS } from "@/lib/data";
import { WINDOW_LABEL } from "@/lib/format";
import "@/app/paid.css";

/**
 * The top of a page, under the navbar: its headline and, beside it, any step pills; the line
 * under them says what the page is. The navbar itself is in the root layout.
 */
export function Masthead({ title, aside, children }: { title?: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      {(title || aside) && (
        <div className="page-title">
          {title ? <h1>{title}</h1> : <span />}
          {aside}
        </div>
      )}
      {children && <p className="tag">{children}</p>}
    </div>
  );
}

interface TabsProps<T extends string> {
  label: string;
  items: readonly T[];
  current: T;
  text: (item: T) => string;
  href: (item: T) => string;
}

/**
 * Network and window tabs are navigation: each is a real, fully prefetched link whose state
 * lives in the URL. They switch at once, with no indicator slide and no transition, because
 * people flip them many times a minute.
 */
function Tabs<T extends string>({ label, items, current, text, href }: TabsProps<T>) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((item) => (
        <Link
          key={item}
          href={href(item)}
          prefetch
          scroll={false}
          aria-current={item === current ? "page" : undefined}
        >
          {text(item)}
        </Link>
      ))}
    </nav>
  );
}

export function NetworkTabs({ current, href }: { current: Network; href: (n: Network) => string }) {
  return <Tabs label="Network" items={NETWORKS} current={current} text={(n) => n} href={href} />;
}

export function WindowTabs({ current, href }: { current: WindowKey; href: (w: WindowKey) => string }) {
  return <Tabs label="Time window" items={WINDOWS} current={current} text={(w) => WINDOW_LABEL[w]} href={href} />;
}

/** Notes that close a page. No rule above them and no link list: the navbar does that work. */
export function Footer({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <footer className="footer">{children}</footer>;
}
