/**
 * Base module beside `src/work-gate/causes/`: shared code a cause module cannot reach by importing a sibling
 * (the work-gate-size rule). `endedSessionTest` was private to `rows-answers.ts`, and the two exported readers
 * that call it (`withoutEndedAnswerSessions`, `endedAnswerSessionTest`) stayed there, so the split that moved
 * the test out needed a home both files can reach.
 */
// @ts-check

import { ANSWER_PREFIX } from "../waiting-condition.ts";

/**
 * Has this session ENDED (see `rows-answers.ts`'s notes on `ended`)? `null` when herdr or the ledgers will not say, which classifies NOTHING as gone and says so through `say`.
 */
export function endedSessionTest({ agents, ended }: { agents: () => string[] | null; ended: () => Map<string, number>; }, say: (line: string) => void): ((session: string) => boolean) | null {
  const live = agents();
  if (live === null) {
    say(`NOTE: herdr did not answer, so no closed row's \`${ANSWER_PREFIX}\` label was classed as gone this tick -- every one `
      + "still orders (#2609).\n");
    return null;
  }
  let gone;
  try {
    gone = ended();
  } catch (err) {
    say(`NOTE: the ended-session ledgers could not be read (${String((err as any)?.message ?? err).split("\n")[0]}) -- no closed row's \`${ANSWER_PREFIX}\` label was classed as gone this tick (#2609).\n`);
    return null;
  }
  return (session) => session !== "engineers" && !live.includes(session) && gone.has(session);
}
