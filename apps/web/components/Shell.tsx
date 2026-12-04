import Link from "next/link";
import type { ReactNode } from "react";
import type { Network } from "@fortune402/shared";
import type { Scenario, WindowKey } from "@/lib/data";
import { NETWORKS, SCENARIOS, WINDOWS } from "@/lib/data";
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

const SCENARIO_LABEL: Record<Scenario, string> = {
  demo: "Demo data",
  worst: "Worst case",
  empty: "Empty",
  one: "One",
  many: "300 rows",
};

/** Dev-only switch between the demo fixtures and the worst-case ones. Plain on purpose. */
export function StressToggle({ show, current, href }: { show: boolean; current: Scenario; href: (s: Scenario) => string }) {
  if (!show) return null;
  return (
    <nav className="stress" aria-label="Test data">
      {SCENARIOS.map((s) => (
        <Link key={s} href={href(s)} scroll={false} aria-current={s === current ? "page" : undefined}>
          {SCENARIO_LABEL[s]}
        </Link>
      ))}
    </nav>
  );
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
