/**
 * Pairs each session's transcript wakes with the wake ledger's lines, which name the cause each wake was typed for, and reads the ledger's text.
 */
import type { LedgerEntry, SessionWake, Transcript, Wake } from "./wakes-types.ts";

/** The ledger stamps a wake when `wake` TYPES it; the transcript stamps it when the harness DELIVERS it (34s later after a `/compact` in the measured case). */
const LEDGER_LEAD_MS = 10 * 60 * 1000;
const LEDGER_SKEW_MS = 2000;

/**
 * A ledger line typed long before any wake this reading can see is old news, not a wake that went missing.
 * @param transcripts the Claude transcripts read
 * @param ledger the wake ledger's entries
 */
export function wakesBySession(transcripts: Transcript[], ledger: LedgerEntry[]) {
  const earliest = Math.min(...transcripts.flatMap((transcript) => (transcript.ok ? transcript.wakes.map((wake) => wake.at) : [])));
  const raw = wakesOfEachSession(transcripts);
  const wakes: Map<string, SessionWake[]> = new Map();
  let ledgerOnly = 0;
  for (const [session, list] of raw) ledgerOnly += recordSessionWakes({ wakes, session, list, ledger, earliest });
  return { wakes, ledgerOnly };
}

function wakesOfEachSession(transcripts: Transcript[]) {
  const raw: Map<string, Wake[]> = new Map();
  for (const transcript of transcripts) {
    if (!transcript.ok || !transcript.session) continue;
    raw.set(transcript.session, [...(raw.get(transcript.session) ?? []), ...transcript.wakes]);
  }
  return raw;
}

function recordSessionWakes({ wakes, session, list, ledger, earliest }: { wakes: Map<string, SessionWake[]>; session: string; list: Wake[]; ledger: LedgerEntry[]; earliest: number; }): number {
  const matched = matchLedger(list, ledger.filter((entry) => entry.session === session && entry.at >= earliest - LEDGER_LEAD_MS));
  wakes.set(session, matched.wakes.map((wake) => ({ ...wake, session })));
  return matched.unmatched.length;
}

/**
 * Pair each wake of ONE session with the nearest unused ledger line typed at or before it. A paired line is the same wake, so it is consumed and never counted
 * again; a line left over is reported by the caller as ledger-only (emitted, not seen delivered).
 * @param wakes the wakes of one session
 * @param entries the ledger lines of that session
 */
export function matchLedger(wakes: Wake[], entries: LedgerEntry[]): { wakes: (Wake & { cause: string; typedAt: number; })[]; unmatched: LedgerEntry[]; } {
  const free = [...entries].sort((a, b) => a.at - b.at);
  const labelled = [...wakes].sort((a, b) => a.at - b.at).map((wake) => {
    const found = free.findLastIndex((entry) => entry.at <= wake.at + LEDGER_SKEW_MS && entry.at >= wake.at - LEDGER_LEAD_MS);
    if (found === -1) return { ...wake, cause: "unknown", typedAt: wake.at };
    const [entry] = free.splice(found, 1);
    return { ...wake, cause: entry.cause, typedAt: entry.at };
  });
  return { wakes: labelled, unmatched: free };
}

/**
 * `ts<TAB>key[<TAB>session...]`. `RESET` and `ESCALATED` lines are bookkeeping about an earlier line, not a delivery. A key under the `engineers` group names its
 * session in the third field (the first order of a row).
 * @param text the ledger's text, one line per entry
 */
export function parseLedger(text: string): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  for (const line of text.split("\n")) {
    const entry = parseLedgerLine(line);
    if (entry) entries.push(entry);
  }
  return entries;
}

function parseLedgerLine(line: string): LedgerEntry | null {
  const [stamp, key, third] = line.split("\t");
  const at = Number(stamp);
  const isUnusableKey = !key || key === "RESET" || key === "ESCALATED" || !Number.isFinite(at);
  if (isUnusableKey) return null;
  const [group, cause = ""] = key.split("/");
  const session = group === "engineers" ? third : group;
  return session ? { at, key, session, cause } : null;
}
