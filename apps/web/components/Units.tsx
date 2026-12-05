/** "2.00 HBAR" with the unit set the way the board sets it: small, monospace. */
export function Units({ text }: { text: string | null }) {
  if (!text) return <>unknown</>;
  const at = text.lastIndexOf(" ");
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span className="unit"> {text.slice(at + 1)}</span>
    </>
  );
}
