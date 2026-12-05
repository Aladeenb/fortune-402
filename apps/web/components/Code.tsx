import { CopyButton } from "./CopyButton";

/** A command or address to copy, shown exactly as it will be pasted. */
export function Code({ text, done, label = "Copy" }: { text: string; done: string; label?: string }) {
  return (
    <div className="snippet cmd">
      <pre>
        <code>{text}</code>
      </pre>
      <CopyButton value={text} done={done} className="btn on-dark">
        {label}
      </CopyButton>
    </div>
  );
}
