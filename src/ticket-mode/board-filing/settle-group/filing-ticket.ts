// @ts-check
/**
 * Filing a group as one ticket, through the write `file_ticket` makes.
 */
import type { TrackerWriteDependencies } from "../../board-routes/tracker-write-route.types.ts";
import { fileWith,LIMIT_REFUSAL } from "../../board-routes/tracker-write-route/ticket-creation.ts";
import { noteFiled, noteRefused } from "../../tracker-upkeep/sweep.ts";
import { withLine } from "../descent/line.ts";
import type { Placement } from "../descent/placement.types.ts";
import { alsoFoundLine, alsoFoundLines } from "../held/held-pass.ts";
import { withDescent, withFiled } from "../ledger.ts";
import type { FilingLedger } from "../ledger.types.ts";
import type { PassState } from "../pass-state.ts";
import { membersOf } from "../pending.ts";
import type { Filing } from "../pending.types.ts";
import type { ErrorBody } from "../route.types.ts";
import type { FiledRecord, FiledTicket, TicketGroup } from "../settle-group.types.ts";
import { withAge } from "./finding-age.ts";
import { holdToRetry } from "./holding.ts";
import { isLinkedTo, relateOrRetry } from "./relating.ts";

/**
 * File `group` as one ticket, relate its finder's ticket, and record the others under it.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param placement where the ticket stands, null for a detector's item
 */
export async function fileGroup(state: PassState, group: TicketGroup, placement: Placement | null): Promise<void> {
  const key = await fileFor(state, group, placement);
  if (key === null) return holdToRetry(state, membersOf(group), "the tracker did not file it at the last try");
  if (group.first.runKey !== null) await isLinkedTo(state, key, group.first.runKey);
  for (const other of group.others) await relateOrRetry(state, other, key);
}

/**
 * File `group` through the write `file_ticket` makes: the key filed, recorded at once, or null when the tracker refused.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param placement where the ticket stands, null for a detector's item
 */
async function fileFor(state: PassState, group: TicketGroup, placement: Placement | null): Promise<string | null> {
  const { id } = group.first;
  const filing = withAge(withAlso(state, group), group.first, { now: state.at, staleDays: state.ctx.settings.filing.staleDays });
  const description = placement === null ? filing.description : withLine(filing.description, placement.line);
  const [status, answer] = await fileWith(writeDependenciesOf(state), { ...filing, description, priority: "none", parent: null });
  if (status !== 200) return refused(state, group, (answer as ErrorBody).error);
  const { key } = answer as FiledTicket;
  state.record((ledger) => recorded(withFiled(ledger, id, { key, now: state.at, counted: true }), { key, title: group.first.title, placement, at: state.at }));
  state.say(`board filing: filed ${key} for ${id}${placement?.parked === true ? ", left in the backlog" : ""}`);
  return key;
}

/**
 * What `group` is filed with: its first member's filing, with a line for each other member and for each filing a person merged into one of them.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
export function withAlso(state: PassState, group: TicketGroup): Filing {
  const { filing } = group.first;
  const lines = [...group.others.map(alsoFoundLine), ...membersOf(group).flatMap(({ id }) => alsoFoundLines(state.marked, id))];
  return lines.length === 0 ? filing : { ...filing, description: `${filing.description.trimEnd()}\n\n${lines.join("\n")}\n` };
}

/**
 * `ledger` with the line of the filed finding `key`; unchanged for a detector's item. PURE.
 * @param ledger the ledger with the filing
 * @param filed the ticket, its title, where it stands and when it was filed
 */
function recorded(ledger: FilingLedger, filed: FiledRecord): FilingLedger {
  const { key, title, placement, at } = filed;
  if (placement === null) return ledger;
  const { line, parked, exempt } = placement;
  return withDescent(ledger, key, { line, title, at, parked, ...(exempt && { exempt: true as const }) });
}

/**
 * The write's seams: the tracker, the clock and the tracker-full report, as the write route has them.
 * @param state the pass
 */
function writeDependenciesOf(state: PassState): TrackerWriteDependencies {
  const { source, now, settings: { stateDir } } = state.ctx;
  return { source, now, noteRefused: (message) => noteRefused(stateDir, message, now()), noteFiled: () => noteFiled(stateDir) };
}

/**
 * Say that the tracker refused to file `group` with `error`, and leave it alone for a while. A refusal for the plan's limit holds the rest of the pass.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param error the tracker's words
 */
function refused(state: PassState, group: TicketGroup, error: string): null {
  if (LIMIT_REFUSAL.test(error)) state.noteFull();
  state.notFiled(group.first.id, error);
  for (const { id } of group.others) state.hush(id);
  return null;
}
