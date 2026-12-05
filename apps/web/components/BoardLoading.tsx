/** While the board reads the ledger: skeleton rows, and the cookie looking through its glass. */
export function BoardLoading() {
  return (
    <div className="wrap">
      <div className="board-bar">
        <span className="sk" style={{ width: 160, height: 34 }} />
        <span className="sk" style={{ width: 120, height: 34 }} />
      </div>
      <div className="grid">
        <main>
          <div className="table-wrap loading-board" aria-busy="true">
            <table className="board">
              <tbody>
                {Array.from({ length: 7 }, (_, i) => (
                  <tr key={i}>
                    <td className="rank">
                      <span className="sk" style={{ width: 22, margin: "0 auto" }} />
                    </td>
                    <td className="l">
                      <span className="sk-row">
                        <span className="sk" style={{ width: 35, height: 35, borderRadius: 8 }} />
                        <span className="sk" style={{ width: 120 }} />
                      </span>
                    </td>
                    <td>
                      <span className="sk" style={{ width: 90, marginLeft: "auto" }} />
                    </td>
                    <td className="wide-only">
                      <span className="sk" style={{ width: 50, marginLeft: "auto" }} />
                    </td>
                    <td>
                      <span className="sk" style={{ width: 24, marginLeft: "auto" }} />
                    </td>
                    <td className="l wide-only">
                      <span className="sk-row">
                        <span className="sk" style={{ width: 84, height: 24 }} />
                        <span className="sk" style={{ width: 96, height: 24 }} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Reading label="Reading the ledger" />
          </div>
        </main>
        <aside>
          <span className="sk" style={{ height: 240, borderRadius: 16 }} />
        </aside>
      </div>
    </div>
  );
}

/** The cookie looking through its glass, over a skeleton, with what is being waited for. */
export function Reading({ label }: { label: string }) {
  return (
    <div className="reading" role="status">
        <svg className="bob" width="127" height="134" viewBox="96 125 270 284" aria-hidden="true">
          <g transform="translate(240 240) scale(1.12) translate(-290 -217)">
            <g transform="translate(36 -10)" fill="none" stroke="#111111" strokeLinecap="round" strokeLinejoin="round">
              <path strokeWidth="8.4" d="M 222 300 C 218 322, 210 338, 206 352" />
              <path strokeWidth="8.4" d="M 264 300 C 268 322, 276 338, 280 352" />
              <ellipse fill="#111111" stroke="none" cx="196" cy="360" rx="26" ry="12" />
              <ellipse fill="#111111" stroke="none" cx="290" cy="360" rx="26" ry="12" />
              <path strokeWidth="8.4" d="M 160 282 C 124 282, 120 318, 156 312" />
              <g transform="translate(240 228) scale(1.3) translate(-100 -105)">
                <path fill="#FFFFFF" strokeWidth="5.6" d="M 30 48 L 92 88 L 143 34 Q 151 26 158 32 C 178 50, 190 86, 182 118 C 172 152, 140 170, 108 168 C 70 166, 36 150, 24 118 C 16 96, 16 64, 20 52 Q 23 44 30 48 Z" />
                <path strokeWidth="4.2" d="M 92 88 Q 108 96 124 94" />
                <path strokeWidth="4.9" d="M 68 116 Q 76 108 85 115" />
                <path strokeWidth="4.2" d="M 80 140 Q 97 151 114 140" />
                <path strokeWidth="3.5" d="M 114 137 L 116.5 142" />
              </g>
              <circle fill="#FFFFFF" strokeWidth="5.6" cx="158" cy="311" r="12" />
              <g className="scan">
                <path strokeWidth="8.4" d="M 340 262 C 374 270, 366 306, 324 290" />
                <path strokeWidth="12.6" d="M 291 259 L 314 284" />
                <circle fill="#FFFFFF" fillOpacity="0.55" strokeWidth="7" cx="274" cy="242" r="24" />
                <ellipse fill="#111111" stroke="none" cx="274" cy="242" rx="9" ry="13" />
                <path fill="#FFFFFF" stroke="none" d="M 274 242 L 280 229 L 283 237 Z" />
                <circle fill="#FFFFFF" strokeWidth="5.6" cx="320" cy="288" r="12" />
              </g>
            </g>
          </g>
        </svg>
        <span>{label}</span>
      </div>
  );
}
