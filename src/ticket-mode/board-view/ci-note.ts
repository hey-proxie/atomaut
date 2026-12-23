/** Like the rest of `board-view/`, this file is sent to the browser as one script with its relative imports dropped. */

/** The jobs, pushes and weighted minutes of some CI work: macOS minutes counted ten times, Windows two, as GitHub bills. */
type CiFigures = Readonly<{ pushes: number; jobs: number; weighted: number }>;

/** A run's CI as the card words it: the run's figures and its ticket's, the ticket's budget in weighted minutes (0 for none), and where the ticket stands against it: `over` the budget, or `held` at twice it. */
export type CiView = Readonly<{ run: CiFigures; ticket: CiFigures; budget: number; state: "ok" | "over" | "held" }>;

/**
 * "1 push", "3 pushes": the word is given the way it ends in the plural, `push` taking `es`.
 * @param count the number the words are counted for
 * @param word the singular word
 * @param plural the plural word, `word` with an `s` unless given
 */
const counted = (count: number, word: string, plural = `${word}s`): string => `${count} ${count === 1 ? word : plural}`;

/**
 * The CI line of a run, or null when the board has read none: the run's pushes, jobs and weighted minutes (macOS counted ten times, Windows twice), then ` (ticket ~N min)` when the ticket's total differs, which it does once an earlier run
 * of the ticket pushed. Past the ticket's budget it ends ` · over budget (300)`, and at twice the budget, where the board holds the run, ` · over twice the budget (300)`. PURE.
 * @param ci the run's CI as the card words it, or undefined when the board has read none
 */
export function ciNote(ci: CiView | undefined): string | null {
  const noPushes = ci === undefined || (ci.run.pushes === 0 && ci.ticket.pushes === 0);
  if (noPushes) return null;
  const line = `CI: ${counted(ci.run.pushes, "push", "pushes")}, ${counted(ci.run.jobs, "job")}, ~${ci.run.weighted} min`;
  return `${line}${ci.ticket.weighted === ci.run.weighted ? "" : ` (ticket ~${ci.ticket.weighted} min)`}${budgetWords(ci)}`;
}

/**
 * What the line adds about the budget: nothing while the ticket is under it, or has none.
 * @param view the run's CI as the card words it
 * @param view.state where the ticket stands against its budget: `over`, `held` at twice it, or `ok`
 * @param view.budget the ticket's budget in weighted minutes, 0 for none
 */
function budgetWords({ state, budget }: CiView): string {
  if (state === "over") return ` · over budget (${budget})`;
  return state === "held" ? ` · over twice the budget (${budget})` : "";
}
