import { HBAR, USDC } from "@fortune402/shared";
import type { ReportBody } from "@fortune402/shared";

// The check on the model's note (docs/ARCHITECTURE.md section 9, step 3): every number
// and every account id in the note must appear in the evidence object. A note that fails
// is dropped and the report ships without one.

export const NOTE_MAX_CHARS = 800;

export type NoteCheck =
  | { ok: true }
  | { ok: false; reason: "empty" | "too_long" | "has_link" | "unknown_account" | "unknown_number"; offending: string[] };

const ID = /\b\d+\.\d+\.\d+\b/g;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const RULE = /\bR\d[a-z]?\b/g;

/** "1,200.50" -> "1200.5"; "2.0" -> "2". */
function normaliseNumber(text: string): string {
  let s = text.replace(/,/g, "");
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  s = s.replace(/^0+(?=\d)/, "");
  return s;
}

/** An integer amount in the smallest unit as an exact decimal in whole units. */
function wholeUnits(raw: string, decimals: number): string {
  const padded = raw.padStart(decimals + 1, "0");
  return normaliseNumber(`${padded.slice(0, -decimals)}.${padded.slice(-decimals)}`);
}

interface Allowed {
  accounts: Set<string>;
  numbers: Set<string>;
  rules: Set<string>;
}

function collect(evidence: ReportBody): Allowed {
  const accounts = new Set<string>();
  const numbers = new Set<string>();
  const rules = new Set<string>();
  const decimals: Record<string, number> = { [HBAR]: 8, [USDC[evidence.network]]: 6 };

  const visit = (value: unknown, key?: string): void => {
    if (key !== undefined && /^\d+\.\d+\.\d+$/.test(key)) accounts.add(key);
    if (typeof value === "number") {
      numbers.add(String(value));
    } else if (typeof value === "string") {
      if (/^\d+\.\d+\.\d+$/.test(value)) accounts.add(value);
      else if (/^\d+$/.test(value)) {
        numbers.add(normaliseNumber(value));
        // An amount keyed by a valued asset may also be quoted in whole units.
        const d = key !== undefined ? decimals[key] : undefined;
        if (d !== undefined) numbers.add(wholeUnits(value, d));
      } else if (/^\d+\.\d{9}$/.test(value)) {
        numbers.add(normaliseNumber(value));
        numbers.add(value.slice(0, value.indexOf(".")));
      } else if (/^R\d[a-z]?$/.test(value)) rules.add(value);
    } else if (Array.isArray(value)) {
      for (const v of value) visit(v);
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        if (k === "note" || k === "limits") continue;
        visit(v, k);
      }
    }
  };
  visit(evidence);
  return { accounts, numbers, rules };
}

/**
 * Accept a note only when it is short, carries no link, and every account id and number
 * in it is in the evidence. Amounts in HBAR or USDC may be quoted in whole units; a
 * percentage or any other figure the note worked out by itself is refused.
 */
export function checkNote(note: string, evidence: ReportBody): NoteCheck {
  const text = note.trim();
  if (!text) return { ok: false, reason: "empty", offending: [] };
  if (text.length > NOTE_MAX_CHARS) return { ok: false, reason: "too_long", offending: [String(text.length)] };
  const links = text.match(/https?:\/\/\S+|\bwww\.\S+/gi);
  if (links) return { ok: false, reason: "has_link", offending: links };

  const allowed = collect(evidence);
  const badAccounts = (text.match(ID) ?? []).filter((id) => !allowed.accounts.has(id));
  if (badAccounts.length > 0) return { ok: false, reason: "unknown_account", offending: [...new Set(badAccounts)] };

  const rest = text
    .replace(ID, " ")
    .replace(RULE, (code) => (allowed.rules.has(code) ? " " : code))
    .replace(/\bx402\b/gi, " ");
  const badNumbers = (rest.match(NUMBER) ?? []).map(normaliseNumber).filter((n) => !allowed.numbers.has(n));
  if (badNumbers.length > 0) return { ok: false, reason: "unknown_number", offending: [...new Set(badNumbers)] };
  return { ok: true };
}
