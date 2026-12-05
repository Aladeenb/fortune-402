import { checkNote } from "@fortune402/books";
import type { ReportBody } from "@fortune402/shared";
import type { AgentConfig } from "./config";

// The seam for the plain-language note (docs/ARCHITECTURE.md section 9). The report is
// complete without it: every number, bucket and link is decided before this runs.
//
// It is off unless NOTE_LLM_API_KEY is set, and no model call is wired yet. Whoever wires
// one must keep to the boundary: the model receives the evidence object and nothing else
// (no memos, names or URLs), has no tools and no access to the signer, the database or
// any secret, and its output is length-capped. Testnet reports carry no note.

export type NoteWriter = (evidence: ReportBody) => Promise<string | null>;

export function makeNoteWriter(config: Pick<AgentConfig, "noteApiKey">): NoteWriter {
  return async (evidence) => {
    if (!config.noteApiKey) return null;
    if (evidence.network === "testnet") return null;
    // No provider is chosen yet (plan task S11). Until then the report ships without a note.
    return null;
  };
}

/**
 * Run a note writer and keep its output only when it passes the check: every number and
 * account id in the note must be in the evidence. A writer that throws, or a note that
 * fails, gives null, and the report ships without a note.
 */
export async function checkedNote(writer: NoteWriter, evidence: ReportBody): Promise<string | null> {
  let note: string | null;
  try {
    note = await writer(evidence);
  } catch {
    return null;
  }
  if (note === null) return null;
  const trimmed = note.trim();
  return checkNote(trimmed, evidence).ok ? trimmed : null;
}
