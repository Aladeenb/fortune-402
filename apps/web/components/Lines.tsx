/** Amount lines from moneyLines(). A unit after the number ("12.50 HBAR") is set small. */
export function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line) => {
        const cut = line.lastIndexOf(" ");
        return (
          <span className="line" key={line}>
            {cut === -1 ? line : line.slice(0, cut)}
            {cut !== -1 && <span className="unit"> {line.slice(cut + 1)}</span>}
          </span>
        );
      })}
    </>
  );
}
