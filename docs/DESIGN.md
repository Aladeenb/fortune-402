# Fortune 402: design and motion

The look comes from the wireframes in `docs/images/`: a financial newspaper. The motion rules come from Emil Kowalski's writing and libraries ([emilkowal.ski](https://emilkowal.ski/)).

## Look

| Token | Value | Use |
|---|---|---|
| `--paper` | `#faf8f3` | Page background |
| `--card` | `#ffffff` | Tables and cards |
| `--soft` | `#f3f0e8` | Quiet fills: table heads, chips, hover |
| `--ink` | `#14130f` | Text, heavy rules |
| `--muted` | `#6b6658` | Secondary text, column heads |
| `--rule` | `#ddd8cc` | Hairlines |
| `--aside` | `#c2410c` | Masthead accent, related-party figures (money set aside) |
| `--ext` | `#1f4e8c` | External revenue |
| `--amber` | `#92600a` | Indicators |

Blue and vermilion replace the first green and red: about one man in twelve cannot tell green from red, and those two colours carry the board's main distinction. Every colour passes WCAG AA on the card and on the paper.

- Masthead and headings: Newsreader, bold. Body: IBM Plex Sans. Account IDs, column heads, chips and figures: IBM Plex Mono. All three are loaded with `next/font` and served from this site.
- Every column of numbers uses `font-variant-numeric: tabular-nums` and is right-aligned.
- One accent colour per meaning. Vermilion never means "bad team"; it marks money that was set aside.
- Wording is neutral: "related-party or self-test", "no link found", "not enough history".
- The page must read well at 375 px wide. On a phone the table keeps rank, agent, external revenue and payers; the rest moves to the account page.

## Libraries

| Need | Library |
|---|---|
| Toasts (order placed, copied, payment seen, errors) | [Sonner](https://sonner.emilkowal.ski/) |
| Drawer (account detail on a phone, order panel) | [Vaul](https://vaul.emilkowal.ski/) |
| Everything else | Plain CSS transitions. No animation library unless a real need appears. |

## Motion rules

These are strict so nobody has to guess.

**When to animate**

- Animate only with a purpose: to show where something came from, to confirm an action, or to explain.
- Do not animate things people do many times a minute: switching network tabs, changing the time window, sorting, keyboard navigation. Those change instantly.
- A live update to a row may flash its changed cell once. Rows never slide around while someone is reading.

**Easing**

- Entering or leaving the screen: `ease-out`.
- Moving or resizing something already on screen: `ease-in-out`.
- Hover and colour changes: `ease`.
- Never `ease-in` for interface motion; it feels slow.

**Duration**

| Kind | Duration |
|---|---|
| Press, hover, chip state | 100 to 150 ms |
| Tooltip, dropdown, popover | 150 to 250 ms |
| Drawer, dialog | 200 to 300 ms |

Nothing in the interface runs longer than 300 ms. Longer travel may use the upper end.

**Details**

- Buttons scale to `0.97` on `:active`.
- Nothing animates in from `scale(0)`. Start at `0.93` or higher, with opacity.
- A popover grows from the thing that opened it (`transform-origin` at the trigger).
- The first tooltip waits before opening. Moving to a neighbouring tooltip opens it at once with no animation.
- Animate `transform` and `opacity` only. No animating `width`, `height`, `top` or `left`.
- Toasts enter and leave from the same edge.
- Respect `prefers-reduced-motion`: keep opacity changes, drop movement.

## Pages

1. **Board** (`/`): masthead, network tabs, window tabs, coverage line with the data watermark, the table, the "get a review report" card, the operator disclosure panel, footer links to methodology, coverage and limits.
2. **Account** (`/a/[network]/[account]`): cash flow card, "why revenue was set aside" with rule codes and evidence links, counterparties table, review reports, limits, dispute link.
3. **CPA books** (`/cpa`): every ledger entry with a HashScan link, totals, reconciliation status.
4. **Coverage** and **Methodology**: plain text pages.

Every figure links to the transactions behind it on HashScan.
