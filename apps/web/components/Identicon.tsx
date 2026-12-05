/**
 * A 5 × 5 icon drawn from an account id, mirrored left to right: ink on white in a framed
 * square. Bits are FNV-1a 32-bit of the id string; cell (x, y) uses bit y * 3 + min(x, 4 - x).
 */
export function fnv1a(text: string): number {
  let h = 2166136261;
  for (const ch of text) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function Identicon({ id, cell = 5 }: { id: string; cell?: number }) {
  const h = fnv1a(id);
  const cells: boolean[] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) cells.push(((h >>> (y * 3 + Math.min(x, 4 - x))) & 1) === 1);
  return (
    <span className="identicon" aria-hidden="true" style={{ gridTemplateColumns: `repeat(5, ${cell}px)`, gridAutoRows: `${cell}px` }}>
      {cells.map((on, i) => (
        <span key={i} className={on ? "on" : undefined} />
      ))}
    </span>
  );
}
