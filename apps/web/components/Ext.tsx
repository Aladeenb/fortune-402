import type { ReactNode } from "react";

/** A link that leaves the site (HashScan). With no address, the content is shown unlinked. */
export function Ext({ href, className, children }: { href: string | null; className?: string; children: ReactNode }) {
  if (!href) return <>{children}</>;
  return (
    <a className={className ? `ext ${className}` : "ext"} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
