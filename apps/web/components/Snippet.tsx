import type { WindowKey } from "@/lib/data";
import { CopyButton } from "./CopyButton";

export function orderSnippet(subject: string, window: WindowKey): string {
  return [
    'const o = await post("/orders", {',
    `  subject: "${subject}",`,
    `  window: "${window}"`,
    "});",
    "// your x402 client pays the quote",
    "const report = await pay(o.payUrl);",
  ].join("\n");
}

export function Snippet({ subject, window }: { subject: string; window: WindowKey }) {
  const code = orderSnippet(subject, window);
  return (
    <div className="snippet">
      <pre>
        <code>{code}</code>
      </pre>
      <CopyButton value={code} done="Snippet copied" className="btn on-dark">
        Copy
      </CopyButton>
    </div>
  );
}
