/**
 * Says in the job log when a closure is made on the body's word rather than GitHub's.
 * Imports are relative: the close job runs with no install or build.
 */

import type { BodyPlanFacts } from "./plan-announcement.types.ts";

/**
 * #2822: the FIFTH reported outcome, distinct from NONE DECLARED and from `declared and closed`: GitHub resolved
 * nothing and the plan is the body's own declaration. A declared row that could not be read is named here too.
 * Says nothing for a plan GitHub made.
 * @param number the pull request's number
 * @param given the closure's basis and its rows
 * @param given.basis whose word the closure is made on
 * @param given.declared the rows the body declares
 * @param given.unreadable the declared rows that could not be read
 */
export function announceBodyPlan(number: string, { basis, declared, unreadable }: BodyPlanFacts) {
  if (basis === "closes-none") {
    announceClosesNone(number, declared, unreadable);
    return;
  }
  if (basis !== "body") return;
  console.log(`CLOSE-ROWS: #${number} GitHub resolved NO closing reference, but the body declares `
    + `#${declared.join(", #")} -- closing FROM THE BODY'S DECLARATION (#2822).`);
  for (const n of unreadable) console.log(`CLOSE-ROWS: #${n} COULD NOT BE READ -- declared, not closed.`);
}

function announceClosesNone(number: string, declared: number[], unreadable: number[]): void {
  console.log(`CLOSE-ROWS: #${number} GitHub resolved NO closing reference and the body lists none, but its \`Closes: none\` reason names #${declared.join(", #")}, `
    + "the row this branch was built for -- closing it as built and filing what is left (agent-org#750).");
  for (const n of unreadable) console.log(`CLOSE-ROWS: #${n} COULD NOT BE READ -- declared, not closed.`);
}
