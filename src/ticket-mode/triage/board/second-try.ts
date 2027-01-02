// @ts-check
/**
 * The second try at unsure notes (HEY-675): each is handed to the judge once more with what it said would settle it. One whose words name nothing the board can fetch is left to the owner.
 */
import { attemptAsync } from "../../../lib/attempt.ts";
import type { TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { Note } from "../triage.types.ts";
import type { SecondTry, SecondTryAsk, Tried } from "./second-try.types.ts";

/**
 * `ask.notes` with their evidence where they are to be tried again, the ids of those, and the verdicts that get no second try. One whose evidence cannot be fetched now is left for a later run.
 * @param ask the run's notes, the kept verdicts, the ids to try again and how the evidence is fetched
 */
export async function secondTry(ask: SecondTryAsk): Promise<SecondTry> {
  const { notes, verdicts, retrying, evidence } = ask;
  const kept = new Map(verdicts.map((each) => [each.id, each]));
  const tried = await Promise.all(notes.map((note): Promise<Tried> | Tried => (retrying.has(note.id) ? withEvidence(note, kept.get(note.id) as TriageVerdict, evidence) : { note })));
  return {
    notes: tried.flatMap(({ note }) => note ?? []),
    retried: new Set(tried.flatMap(({ note }) => (note !== undefined && retrying.has(note.id) ? note.id : []))),
    unfetchable: tried.flatMap(({ unfetchable }) => unfetchable ?? []),
  };
}

/** `note` with what its `verdict` said would settle it, as `evidence` fetches it, or the verdict as one that gets no second try, or neither when it cannot be fetched now. */
async function withEvidence(note: Note, verdict: TriageVerdict, evidence: SecondTryAsk["evidence"]): Promise<Tried> {
  const found = await attemptAsync(() => evidence(verdict.verdict.settledBy as string));
  if (!found.ok) return {};
  return found.value === null ? { unfetchable: { ...verdict, isRetried: true } } : { note: { ...note, evidence: found.value } };
}
