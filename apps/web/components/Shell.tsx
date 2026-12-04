import Link from "next/link";
import type { ReactNode } from "react";
import type { Network } from "@fortune402/shared";
import type { WindowKey } from "@/lib/data";
import { NETWORKS, WINDOWS } from "@/lib/data";
import { REPO_URL, WINDOW_LABEL } from "@/lib/format";

export function SampleMarker({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="sample" role="note">
      SAMPLE DATA
    </div>
  );
}

export function Masthead({ small, children }: { small?: boolean; children: ReactNode }) {
  return (
    <header className="masthead">
      <Link href="/" className={small ? "mast small" : "mast"} aria-label="Fortune 402, the board">
        FORTUNE <span>402</span>
      </Link>
      <p className="tag">{children}</p>
    </header>
  );
}

interface TabsProps<T extends string> {
  label: string;
  items: readonly T[];
  current: T;
  text: (item: T) => string;
  href: (item: T) => string;
}

/** Tabs are plain links, fully prefetched, with no transition: they switch at once. */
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

const DOCS = `${REPO_URL}/blob/main/docs/ARCHITECTURE.md`;

export function Footer({ children }: { children?: ReactNode }) {
  return (
    <footer className="footer">
      {children}
      <nav aria-label="About this board">
        <a href={`${DOCS}#rules-version-1`}>Methodology</a>
        <a href={`${DOCS}#3-data-sources-what-was-checked-and-how`}>Coverage</a>
        <a href={`${DOCS}#6-books-and-rules`}>Limits</a>
        <a href={REPO_URL}>Source on GitHub</a>
      </nav>
    </footer>
  );
}
