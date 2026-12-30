/** What a planning run left: the plans the tracker took, and the words it was sent back with. */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import { source } from "../run-setup-fixture/default-tracker.test.support.ts";
import type { AttachedPlan } from "./planning-run.test.support.types.ts";

/** NBF-1 planned by a planning run whose one plan file says `plan`, once the run is read: the plans the tracker took, and the ticket (A11-134). `ticket` is what the queued ticket says of itself, such as its description or its labels. */
/** The board's words a planning run whose folder is `directory` was sent back to its planner with, in its send-back number `round` (A11-484); empty when none was sent. */
export function sentBackWords(directory: string, round = 1): string {
  const file = join(directory, `plan-refused-${round}.md`);
  return existsSync(file) ? readFileSync(file, "utf8").matchAll(/^The board's words: (.*)$/gm).map((match) => match[1]).toArray().join("\n") : "";
}
/** A tracker that records each plan it is asked to attach, and refuses with `refusal` when one is given. */
export function planTracker(refusal: string | null = null) {
  const attached: AttachedPlan[] = [];
  const tracker: TicketSource = { ...source, attachPlan: async (key, files, state) => {
    if (refusal !== null) throw new Error(refusal);
    attached.push({ key, files: [...files], state });
    return null;
  } };
  return { tracker, attached };
}
