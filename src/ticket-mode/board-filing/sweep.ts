// @ts-check
/**
 * The board-filing source of the board's signals (A11-554): the board files a ticket for what it would otherwise leave until a person notices. Each tracker refresh, after the other sources have written their signals, it runs
 * one pass over two kinds of candidate and files each through `fileWith`, the write `file_ticket` makes (`../board-routes/tracker-write-route.ts`): the ticket label, the Decisions line naming the filer and the tracker-full report come with it.
 *
 * 1. THE BOARD'S DETECTORS. A `workflow-not-starting`, `ticketless-pull` or `stalled` signal (`detectors.ts`) that a pass has seen for longer than `tickets.filing.afterHours` (6 by default), with no ticket naming its target, is filed
 *    once. "No ticket" is the ledger (`ledger.ts`: not filed here in the last 7 days), then the tracker's open tickets that name the target, then its tickets closed in the last 7 days that name it. A search that fails is an
 *    unknown, not a clear: nothing is filed for it this pass, and the next pass asks again. A `stalled` item that names a ticket (a run, or a pull request a run holds) is about a ticket the tracker already has, so it is never filed (`detectors.ts`): a stalled pull request that no ticket holds is.
 * 2. THE WORKERS' FINDINGS. A worker that finds a defect outside its ticket's Region writes `found-on-path.json` in its ticket's folder (`found.ts`), and the board files it, relates it to the worker's ticket, and never lets the
 *    worker call the tracker. A finding that names an existing ticket is related to it instead, and one that names an escalation item is held. A finding about another board's repository (`../repo-holds/repository-owner.ts`: the one its
 *    worker or title names, HEY-318, else one its run worked in that moved, HEY-138) is never filed or related here: it is filed on the board that owns it, the findings of one defect as one (`elsewhere.ts`, HEY-420), or held while no connection names that board.
 * 3. THE WORKERS' REQUESTS TO THE TICKET WRITER (HEY-161): each entry of a run's `writer-request.json` (`writer-requests.ts`) is queued once as a quick, auto-placed request, through the same hold (`agent-hold.ts`) as the tickets above.
 *
 * THE ORDER OF A PASS (HEY-265). It first gathers everything unsettled (`gather.ts`), the findings of runs that left the queue included, and sets aside what the daily cap does not govern, sending other boards' findings once every run is read. The rest is grouped (`held.ts`), so one defect is one
 * ticket, and put in order (`drain-order.ts`): released, then the most serious, then the oldest. Each group in turn is compared with the tracker, then merged, filed or held (`settle-group.ts`), so the cap delays a finding and never buries it.
 *
 * GUARD RAILS, for what this board's own tracker is given. At most `tickets.filing.dailyCap` tickets a UTC day, the board's and the workers' together, and the agents' ticket-writer requests (10 by default). A finding in the escalation list's areas, a candidate past the cap and every candidate past
 * the room left under the tracker's issue limit (`../tracker-upkeep/filing-room.ts`, HEY-293; A11-535) are not filed: each is a `filing-held` signal, which `needs_attention` lists, and an entry of `held-filings.json` (`held.ts`), which the filing routes and tools list. NOTHING FILED IS EVER QUEUED OR MOVED: the operator run (A11-555) or a person queues it.
 * A finding's ticket keeps its line of descent, and from the second generation on one about its parent's subject is parked (HEY-324, `descent/`): the board never queues it by itself. A finding its finder's Decisions decline is dropped.
 *
 * A PERSON'S MARKS (HEY-160). The filing routes only write `filing-marks.json` (`marks.ts`); the pass is the one filer, and reads the marks once, when it starts. A dismissed filing is neither filed nor held. A released one, and one a
 * merge named as the target, is filed past the daily cap (not past the tracker's room), and counted. A merged one is filed as the other, or as the ticket it names, with a line for it in the description and the run's ticket related.
 * What a pass knows and writes is `pass-state.ts`.
 */
import { hasFeatures } from "../../plugins/has-features.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { boardKeyPath } from "../remote-access/board-key.ts";
import type { OwningBoardDependencies } from "../repo-holds/owning-board.ts";
import { owningBoardDependencies } from "../repo-holds/owning-board.ts";
import { retired } from "./descent/chains.ts";
import { gatherPending } from "./gather.ts";
import { runOf } from "./held/held-pass.ts";
import { isTicketKey } from "./held/marks.ts";
import { isFiled, withFiled } from "./ledger.ts";
import { PassState } from "./pass-state.ts";
import type { FilingContext, Say } from "./pass-state.types.ts";
import { groupsOf } from "./pending.ts";
import { compareHeld, fileInOrder } from "./settle-group.ts";
import { holdGroup } from "./settle-group/holding.ts";
import { isRelated } from "./settle-group/relating.ts";
export { QUIET_MS } from "./pass-state.ts";


/** The boards whose pass is running now: a refresh that starts while the last one's pass is still filing leaves it to finish, rather than file a second time beside it. */
const running = new WeakSet<PoolContext>();
/** The lines each board has said, so a failure that lasts is said once, not at every refresh. */
const said = new WeakMap<PoolContext, Set<string>>();

/**
 * One filing pass of `context`'s board, unless one is running already or its tracker cannot file and search. A pass that fails (the ledger or the signals cannot be read) is said through `say`, files nothing it could not check, and is
 * tried again at the next refresh.
 * @param context the board
 * @param say where a line is said, the board's log unless a test replaces it
 * @param owning how the board that owns a moved repository is found and reached
 */
export async function syncBoardFiling(context: PoolContext, say: Say = log, owning: OwningBoardDependencies = owningBoardOf(context)): Promise<void> {
  if (!canFile(context) || running.has(context)) return;
  await passGuarded(context, say, owning);
}

/** Whether the tracker of `context` can file a ticket and search. */
const canFile = (context: PoolContext): context is FilingContext => hasFeatures(context.source, "createTicket", "search");

/**
 * One pass of `context`'s board, marked running while it lasts; a failure is said, and the board is unmarked either way.
 * @param context the board
 * @param say where a line is said
 * @param owning how the board that owns a moved repository is found and reached
 */
async function passGuarded(context: FilingContext, say: Say, owning: OwningBoardDependencies): Promise<void> {
  try {
    running.add(context);
    await runPass(context, once(context, say), owning);
  } catch (error: unknown) {
    say(`board filing: the pass failed: ${messageOf(error)}`);
  } finally {
    running.delete(context);
  }
}

/**
 * How `context`'s board finds and reaches the board that owns a moved repository.
 * @param context the board
 */
const owningBoardOf = (context: PoolContext): OwningBoardDependencies => owningBoardDependencies({ port: context.settings.port, keyPath: boardKeyPath(context.settings.stateDir) });

/**
 * One pass: everything gathered, drained in order and written, and the ledger saved, whatever failed. A pass that fails part way leaves the last pass's held filings as they were.
 * @param context the board
 * @param say where a line is said
 * @param owning how the board that owns a moved repository is reached
 */
async function runPass(context: FilingContext, say: Say, owning: OwningBoardDependencies): Promise<void> {
  const state = new PassState(context, say, owning);
  try {
    await drain(state);
    state.writeHeld();
  } finally {
    state.saveLedger();
  }
}

/**
 * File, merge or hold each group of what is unsettled, the most urgent first, then settle what a person merged into another filing.
 * @param state the pass
 */
async function drain(state: PassState): Promise<void> {
  const waiting = await fileInOrder(state, groupsOf(await gatherPending(state)));
  const stillHeld = await compareHeld(state, waiting);
  for (const held of stillHeld) holdGroup(state, held);
  await settleMerged(state);
  await retireParked(state);
}

/**
 * Each filing a person merged into another, once the other is filed (or when it is a ticket's key): recorded with that key, and its run's ticket related to it.
 * @param state the pass
 */
async function settleMerged(state: PassState): Promise<void> {
  for (const [member, into] of Object.entries(state.marked.marks.merged)) await settleMember(state, member, into);
}

/**
 * The filing `member`, merged into `into`: recorded with the ticket `into` is or was filed as, and its run's ticket related to it, unless that ticket does not exist yet or `member` is recorded already.
 * @param state the pass
 * @param member the merged filing's id
 * @param into the id or the ticket's key it was merged into
 */
async function settleMember(state: PassState, member: string, into: string): Promise<void> {
  const key = isTicketKey(into) ? into : state.ledger.filed[into]?.key;
  if (key === undefined || isFiled(state.ledger, member, state.at)) return;
  const run = runOf(member);
  if (run === null) state.record((ledger) => withFiled(ledger, member, { key, now: state.at, counted: false }));
  else await isRelated(state, { id: member, runKey: run }, key);
}

/**
 * Take out of its chain's line each parked ticket that has been on the board or has ended.
 * @param state the pass
 */
async function retireParked(state: PassState): Promise<void> {
  const { entries, runLog = {} } = state.ctx.store.get();
  const { source } = state.ctx;
  const onBoard = new Set([...entries.map(({ ticket }) => ticket.key), ...Object.keys(runLog)]);
  const next = await retired({ ledger: state.ledger, onBoard, now: state.at, ...(hasFeatures(source, "stateTypes") && { stateTypes: (keys) => source.stateTypes(keys) }) });
  state.record(() => next);
}

/**
 * `say`, but a line `context`'s board has said before is not said again.
 * @param context the board
 * @param say where a line is said
 */
function once(context: PoolContext, say: Say): Say {
  const lines = said.get(context) ?? new Set<string>();
  said.set(context, lines);
  return (line) => {
    if (lines.size >= 500) lines.clear();
    if (!lines.has(line)) say(line);
    lines.add(line);
  };
}
