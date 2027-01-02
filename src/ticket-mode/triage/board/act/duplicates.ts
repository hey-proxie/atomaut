// @ts-check
/**
 * Adding duplicates to the open tickets that cover them (HEY-675), as `add_decision` with `findings` does. Only a ticket with no run on the board: a changed Decisions section starts a round.
 */
import { find } from "../../../queue/queue-entries-and-outcomes.ts";
import type { Acting, Step } from "../act.types.ts";
import { toAdd } from "../pending.ts";
import type { Standing } from "../standing.types.ts";
import { isStillWhole } from "../still-whole.ts";
import { cut, withNotes } from "../ticket-text.ts";
import { errorOf, leaveToOwner } from "./answer.ts";
import type { Addition } from "./duplicates.types.ts";

/** Who the Decisions entry is headed by: the board's own name for what it wrote itself, so that no reader takes it for a person's decision (HEY-52). */
const WHO = "automatic answer";

const TEXT = "The board's triage judged the notes below duplicates of this ticket. They add to what is known, and decide nothing.";

export const actOnDuplicates: Step = async (acting, { standing }) => {
  const byKey = toAdd(standing);
  if (byKey.size === 0) return;
  const tickets = await acting.dependencies.openTickets();
  const open = new Set(tickets.map(({ key }) => key));
  for (const [key, members] of byKey) {
    if (acting.hold.ask()) return;
    await addOrLeave(acting, { key, members, isOpen: open.has(key) });
  }
};

async function addOrLeave(acting: Acting, { key, members, isOpen }: Addition): Promise<void> {
  const { stateDir, queue } = acting.dependencies;
  if (!isOpen) await leaveToOwner(stateDir, members, `${key} is no open ticket`);
  else if (find(queue(), key) === undefined) await addTo(acting, key, members);
}

async function addTo(acting: Acting, key: string, members: readonly Standing[]): Promise<void> {
  const { runs, tooLong } = cut(members, (run) => withNotes(TEXT, run.map(({ note }) => note)));
  await leaveToOwner(acting.dependencies.stateDir, tooLong, `it is too long to add to ${key}`);
  for (const run of runs) if (isStillWhole(acting.dependencies.stateDir, run)) await addRun(acting, key, run.map(({ kept }) => kept.id));
}

async function addRun({ dependencies: { post }, acted, failures }: Acting, key: string, ids: readonly string[]): Promise<void> {
  const [status, answer] = await post(`/api/queue/${key}/decision`, { text: TEXT, who: WHO, findings: ids });
  if (status === 200) acted.added.push(...ids);
  else failures.push(`${ids.length} duplicates were not added to ${key}: ${errorOf(answer)}`);
}
