// @ts-check
/**
 * The rest of stage 3 (HEY-675): the second reader's look at every verdict that would close a note, one note at a time. A proof the board can check need not be one that bears on the note, and a judge reads every note of its
 * batch, so no note is closed on the judge's word alone, whatever its severity.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { secondLookIn } from "./answers.ts";
import { inTurn } from "./in-turn.ts";
import { secondPrompt } from "./prompts.ts";
import { isClosingVerdict } from "./proof.ts";
import type { Looked, LookedAgain, RunContext } from "./run.types.ts";
import type { Checked, Note } from "./triage.types.ts";

/**
 * Every second look the run owes, and the tokens they took: null when one did not say.
 * @param context the run
 * @param verdicts the checked verdicts of all batches
 */
export async function lookedAgain(context: RunContext, verdicts: readonly Checked[]): Promise<LookedAgain> {
  const notes = new Map(context.ask.notes.map((note) => [note.id, note]));
  const looked = await inTurn(verdicts, async (verdict): Promise<Looked> => {
    const note = notes.get(verdict.id) as Note;
    return isClosingVerdict(verdict) ? lookAgain(context, note, verdict) : { verdict, tokens: 0 };
  });
  return { verdicts: looked.map(({ verdict }) => verdict), tokens: sumOf(looked.map(({ tokens }) => tokens)) };
}

/** The second look at `verdict` on `note` of the run `ask`, by the reader of `seams` in `folder`. One that cannot run leaves the note held. */
async function lookAgain({ ask, seams, folder }: RunContext, note: Note, verdict: Checked): Promise<Looked> {
  const read = await attemptAsync(() => seams.secondRead(secondPrompt({ goal: ask.goal, note, verdict }), folder));
  if (!read.ok) return { verdict: { ...verdict, secondLook: { answer: "not-run", reason: messageOf(read.error) } }, tokens: null };
  return { verdict: { ...verdict, secondLook: secondLookIn(read.value.text) }, tokens: read.value.tokens };
}

/** The sum of `counts`, or null when one is not known. */
function sumOf(counts: readonly (number | null)[]): number | null {
  let total = 0;
  for (const count of counts) {
    if (count === null) return null;
    total += count;
  }
  return total;
}
