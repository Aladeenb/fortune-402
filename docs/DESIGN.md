# Fortune 402: design and motion

The look follows brand kit v1 (December 2026): white paper, black ink, one neon colour per
meaning, and the cookie mascot. The motion rules come from Emil Kowalski's writing and libraries
([emilkowal.ski](https://emilkowal.ski/)).

## Look

| Token | Value | Use |
|---|---|---|
| `--paper`, `--card` | `#ffffff` | Page and cards |
| `--soft` | `#f3f3f3` | Quiet fills: grey chips, hover, progress tracks |
| `--ink` | `#111111` | Text, heavy rules, the active pill |
| `--muted` | `#676767` | Secondary text |
| `--rule` | `#dddddd` | Hairlines and card borders |
| `--clean` | `#39ff14` | Clean, external revenue, Reviewed, Receipt, done |
| `--related` | `#00a3ff` | Related-party links, money set aside |
| `--flagged` | `#ff2d55` | Indicators, partial coverage, a hash that does not match |

- The three neons are fills only, always behind ink text: chips, dots before figures, ticks, the
  progress bar. They are never text colours on white.
- Type: Inter Tight 400, 500 and 600 for everything set in words; IBM Plex Mono 400, 500 and 600
  for account ids, figures, hashes and counts. No serif. Both load with `next/font`.
- Headlines are Inter Tight 400 or 500 with tight tracking (-0.03 to -0.045em) and no full stop.
- Uppercase only in 11 px labels: Inter Tight 600, 0.05em tracking (table heads, tile labels,
  field labels, "Step 4 of 7").
- Radii: 16 px for cards, 12 px for popovers, full pills for everything else (buttons, tabs, chips,
  inputs).
- Controls are 32 px tall; buttons 34 px.
- Every column of numbers uses `font-variant-numeric: tabular-nums` and is right-aligned.
- Wording is neutral: "Set aside", "Unclear link", "Too new". Labels are one to three words; the
  full meaning sits in an info popover (the circled "i") or the chip's tooltip.
- Copy: British spelling; no em dashes, exclamation marks or rhetorical questions.
- The page must read well at 375 px wide. On a phone the table keeps rank, agent, revenue and
  payers; the rest moves to the account page.

## Shell

- The navbar: the cookie logo overlaps the left end of a rounded bar; Board, Order a review and
  Books sit on the right, with a black pill that slides to the current page. It lives in the root
  layout so the pill can slide between pages.
- The Latest strip under the navbar rotates the last day's events. It hides with fewer than three.
- No site footer. A page may end with a short grey note on its own limits.
- The Try-it checklist sits in the bottom-right corner of every page (see Pages).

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
| Press, hover, chip state | 120 to 150 ms |
| Tooltip, dropdown, popover | 150 to 250 ms |
| Drawer, dialog, entrances | 200 to 300 ms |

Nothing in the interface runs longer than 300 ms. Longer travel may use the upper end.

**Details**

- Buttons scale to `0.97` on `:active`.
- Nothing animates in from `scale(0)`. Start at `0.93` or higher, with opacity.
- A popover grows from the thing that opened it (`transform-origin` at the trigger).
- The first tooltip waits before opening (150 ms for an "i", 400 ms for a chip). Moving to a neighbouring tooltip opens it at once with no animation.
- Animate `transform` and `opacity` only. No animating `width`, `height`, `top` or `left`.
- Toasts enter and leave from the same edge.
- Respect `prefers-reduced-motion`: keep opacity changes, drop movement, and stop every loop (the Live ring, the spotlight, the skeleton shimmer).

## Pages

1. **Board** (`/`): network and window pills (7 days, All), the Live ring, coverage behind an
   "i", search ("/" focuses it), the table (rank, identicon and id, revenue, set aside, paid out,
   payers, indicators) in tie bands with pages of 10, 25 or 50, and the review card. A skeleton
   with the cookie shows while the ledger is read. A welcome dialog opens on the first visit.
2. **Account** (`/a/[network]/[account]`): identicon and id, step pills (Check, Pay, Verify), a
   Cash flow card and an Evidence card, then counterparties and limits.
3. **Order** (`/order`) and **Pay** (`/order/[id]`): pill fields, the price beside the button,
   then a Quote card with its countdown and a Pay with card (Wallet, Terminal, Agent).
4. **Report** (`/r/[id]`): one line with the account, a Reviewed chip, window and visibility; a
   Totals card and a Verify card (SHA-256, HCS message, Check the hash, Download, Copy hash).
5. **The agent's books** (`/cpa`): four tiles (Received, Payers, Refunded, Reconciled), then the
   ledger (When, Entry, Account, Amount, Proof on HashScan).

**Try-it checklist.** A panel of seven steps: find an agent, read its evidence, hover a label,
get a quote, pay over x402, check the hash, open the books. Each step completes itself on the
real event, with Done as a fallback, and stays locked until the one before is done. Go there
opens the step's page and lights up its target: the page dims around a ring, the tip sits
beside it, and the panel folds to a black pill with a progress ring. Progress is kept in the
browser (`f402:quest`); `?tips=1` starts it over.

Every figure links to the transactions behind it on HashScan.
