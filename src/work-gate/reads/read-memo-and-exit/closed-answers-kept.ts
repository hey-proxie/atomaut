/** The closed rows and pull requests that still owe an answer, kept for a few minutes between ticks when the conditional reads are on. */
import type { ConditionalReads } from "./conditional-reads.types.ts";
import type { ReadAnswers } from "./closed-answers-kept.types.ts";
import { readKept, saveKept } from "./kept-reads-store.ts";

/**
 * agent-org#1636: THE CLOSED ROWS AND PULL REQUESTS THAT STILL OWE AN ANSWER ARE KEPT FOR `KEPT_ANSWERS_MAX_AGE_MS`, when `gate.restConditional` is on. They are the dearest list the gate asks
 * (one GraphQL point per answer label per kind, every tick) and the one that moves least: a row is on it only after it was closed with an `answer:` label kept on it. `signature` is the
 * labels asked for, so a session that is new (or ended) is asked for at once; the age is the one place this makes a reading later, by at most the age, of a question nobody has answered yet.
 * `read` is what the gate always made; a `null` (refused) is never kept, and a flag off, or a run that is not `gh`, is `read()` as it was.
 */
export const KEPT_ANSWERS_MAX_AGE_MS = 5 * 60_000;
export function keptClosedAnswers(signature: string, read: ReadAnswers, conditional: ConditionalReads | null): any[] | null {
  if (conditional === null) return read();
  const { dir, now, repo } = conditional;
  const kept = readKept(dir)[repo]?.answers;
  const isKeptAnswers = kept !== undefined && Array.isArray(kept.rows) && kept.signature === signature && now >= kept.readAt && now - kept.readAt < KEPT_ANSWERS_MAX_AGE_MS;
  if (isKeptAnswers) return kept.rows;
  const rows = read();
  if (rows !== null) {
    keepAnswers(conditional, signature, rows);
  }
  return rows;
}

function keepAnswers(conditional: ConditionalReads, signature: string, rows: NonNullable<ReturnType<typeof keptClosedAnswers>>): void {
  const { dir, now, repo } = conditional;
  const all = readKept(dir);
  saveKept(dir, { ...all, [repo]: { ...all[repo], answers: { signature, readAt: now, rows } } });
}
