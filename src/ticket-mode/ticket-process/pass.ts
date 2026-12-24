// @ts-check
/**
 * What the board does for the ticket processes (HEY-261), once a minute (`keepRunsCapped`): it writes what happened to each in its ticket's run log, tells a running run of one that ended, and stops those of a ticket that has ended.
 *
 * A TICKET HAS ENDED when the queue has no entry for it, or its run is finished and nothing of it is still to come: it does not wait for a person, it did not crash, and it has no open pull request, or the tracker has settled the ticket. So a server lives
 * through review rounds, a queued next step, a park for a person and a crash's retry. A ticket must read as ended on TWO PASSES IN A ROW before anything is stopped, because a merge and the next step's requeue may be separate writes.
 *
 * THE UNITS ARE LISTED BEFORE THE RECORDS ARE READ, so a unit that ended in between has already written its last state. `board.json` holds what was last logged of each process, so a restarted board logs nothing twice.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { isParked } from "../board-view/pull-status-and-notes.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { tellFromBoard } from "../pane-screen/pool-pane-input.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { type Entry, find, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, type TicketProcessStep } from "../queue/run-log.ts";
import type { UnitSeams } from "./machine.ts";
import { lastLines } from "./output-log.ts";
import { type AllRecords, allRecords, isLiveStatus, type ProcessRecord, type ProcessStatus, processUnit, TICKET_UNIT, ticketKeysIn, unitKeyOf, writeNote } from "./record.ts";
import { listed, portsText } from "./words.ts";

/** How long a process that says it lives may have no unit: the time from its record to its unit. */
const LAUNCH_GRACE_MS = 60_000;
const TOLD_LINE_MAX = 200;

/** The outcomes that wait for a person. A run that ended with one is unparked when herdr loses its pane, and still waits. */
const ASKS_A_PERSON: ReadonlySet<string> = new Set(["needs-human", "wrong-repo"]);

/** What is said to a run of a process that ended without the run's doing. The other steps are not told. */
const TOLD: Readonly<Partial<Record<TicketProcessStep, string>>> = {
  failed: "failed and is not started again",
  ended: "ended by itself",
  limit: "was stopped at its time limit",
  lost: "is gone: its unit ended without a word, as after a reboot of the host",
};

/** What a board remembers between passes: the tickets that read as ended on the last one, and what it has said once. */
type Memory = Readonly<{ ended: Set<string>; said: Set<string> }>;

const memoryOf = new WeakMap<PoolContext, Memory>();

/** One pass: the board, the machine, the units that live, and what the board remembers. */
type Pass = Readonly<{ ctx: PoolContext; seams: UnitSeams; live: ReadonlySet<string>; memory: Memory }>;

/** Look after the ticket processes of the board `ctx`. A pool given no `processes` seam does nothing. It never throws: a pass that cannot read says so once. */
export async function keepTicketProcesses(ctx: PoolContext): Promise<void> {
  const seams = ctx.deps.runScopes?.processes;
  if (seams === undefined) return;
  const memory = memoryOf.get(ctx) ?? { ended: new Set<string>(), said: new Set<string>() };
  memoryOf.set(ctx, memory);
  const passed = await attemptAsync(async () => passOver({ ctx, seams, live: new Set(await seams.liveUnits()), memory }));
  if (!passed.ok) sayOnce(memory, `the processes of the tickets were not checked (${messageOf(passed.error)})`);
}

/** One `pass`: log what happened, then stop what ended tickets left and what has no record. */
async function passOver(pass: Pass): Promise<void> {
  const all = allRecords(pass.ctx.settings.stateDir);
  for (const [key, why] of all.unreadable) sayOnce(pass.memory, `${key}: its processes were not checked and are left as they are (${why}); tried again at the next pass`);
  for (const record of all.records) await noteChanges(pass, record);
  await stopEnded(pass, all.records);
  await stopUnrecorded(pass, all);
}

/** Log each step of `record` that the board has not, on this `pass`, and tell its run of the last one when that is an end. */
async function noteChanges(pass: Pass, record: ProcessRecord): Promise<void> {
  const steps = newSteps(record, pass.live, pass.ctx.now());
  for (const step of steps) logStep(pass.ctx, record, step);
  const last = steps.at(-1);
  if (last !== undefined) await tellRun(pass.ctx, record, last);
}

const unitOf = ({ key, spec }: ProcessRecord): string => processUnit(key, spec.name);

/** The steps of `record` since the board's last note, at `now`, when the units `live` live. A start the board has noted the end of has no more to come. PURE. */
export function newSteps(record: ProcessRecord, live: ReadonlySet<string>, now: number): TicketProcessStep[] {
  const { state, note } = record;
  const isNoted = note?.begun === state.begun;
  if (isNoted && note.step !== "started") return [];
  const started: TicketProcessStep[] = isNoted ? [] : ["started"];
  const end = endOf(state.status);
  if (end !== null) return [...started, end];
  return live.has(unitOf(record)) || now - state.begun < LAUNCH_GRACE_MS ? started : [...started, "lost"];
}

/** The step a process in `status` ended with, or null while it lives. PURE. */
const endOf = (status: ProcessStatus): TicketProcessStep | null => (status === "starting" || status === "running" || status === "retrying" ? null : status);

/** Write `step` of `record` in its ticket's run log on the board `ctx` and in the board's log, and then note that it is written. It is logged by key, so a ticket that has left the queue keeps its line. */
function logStep(ctx: PoolContext, record: ProcessRecord, step: TicketProcessStep): void {
  const { key, dir, spec, state } = record;
  const detail = step === "started" ? listed(portsText(spec.ports), `limit ${spec.limit}`) : endDetail(record, step);
  update(ctx, (queue) => logEvent(queue, key, { at: ctx.now(), body: { kind: "ticket-process", name: spec.name, step, detail } }));
  writeNote(dir, { begun: state.begun, step });
  log(`${key}: its process ${spec.name}: ${step}${detail === "" ? "" : ` (${detail})`}`);
}

/** Why a process in `state` ended with `step`: what the state says, which a process that is lost or was stopped for its ticket has not written. PURE. */
const endDetail = ({ state }: ProcessRecord, step: TicketProcessStep): string => (step === "lost" || step === "ticket-ended" ? "" : state.detail);

/** Tell the run of `record`'s ticket on the board `ctx`, when it is running, that the process ended with `step`. A run that is parked or gone is not typed to, and a prompt herdr refuses is logged and not sent again. */
async function tellRun(ctx: PoolContext, record: ProcessRecord, step: TicketProcessStep): Promise<void> {
  const said = TOLD[step];
  if (said === undefined || find(ctx.store.get(), record.key)?.phase !== "running") return;
  const told = await attemptAsync(() => tellFromBoard(ctx, record.key, endMessage(record, step, said)));
  if (!told.ok) log(`${record.key}: its run was not told that its process ${record.spec.name} ended (${messageOf(told.error)})`);
}

/** The line that tells a run that the process of `record` ended with `step`, in the words `said`, with the last line it printed. */
function endMessage(record: ProcessRecord, step: TicketProcessStep, said: string): string {
  const { dir, spec } = record;
  const why = endDetail(record, step);
  const last = printable(lastLines(dir, 1)[0] ?? "");
  return `From the board: this ticket's process ${spec.name} ${said}${why === "" ? "" : ` (${why})`}.${last === "" ? "" : ` Its last log line: "${last}".`} Read more with \`atomaut process log ${spec.name}\`.`;
}

/** `line` as it may be typed into a terminal: no control characters, and cut to a short line. PURE. */
const printable = (line: string): string => line.replace(/\p{Cc}/gu, " ").trim().slice(0, TOLD_LINE_MAX);

/** Stop, through `seams`, those of `records` whose unit is `live` and whose ticket, on the board `ctx`, read as ended on this pass and the last, which `memory` holds. */
async function stopEnded({ ctx, seams, live, memory }: Pass, records: readonly ProcessRecord[]): Promise<void> {
  const left = records.filter((record) => live.has(unitOf(record)) && hasEnded(find(ctx.store.get(), record.key)));
  const seenBefore = new Set(memory.ended);
  memory.ended.clear();
  for (const { key } of left) memory.ended.add(key);
  for (const record of left.filter(({ key }) => seenBefore.has(key))) {
    if (await isStopped({ seams, memory }, unitOf(record), record.key) && isLiveStatus(record.state.status)) logStep(ctx, record, "ticket-ended");
  }
}

/** Whether the ticket of `entry` has ended, as the header says; a ticket with no entry has. PURE. */
export function hasEnded(entry: Entry | undefined): boolean {
  if (entry === undefined) return true;
  if (entry.phase !== "finished" || isParked(entry) || entry.outcome?.kind === "crashed") return false;
  return SETTLED.has(entry.trackerState ?? "") || (openPulls(entry).length === 0 && !ASKS_A_PERSON.has(entry.outcome?.kind ?? ""));
}

/**
 * Stop, through `seams`, the `live` units that have no record among `records`, when their ticket has a folder on the board `ctx`; `memory` holds what was said. One whose ticket has none may be another instance's, and is left alone, and so is
 * one of a ticket that is `unreadable`: it may well have a record.
 */
async function stopUnrecorded({ ctx, seams, live, memory }: Pass, { records, unreadable }: AllRecords): Promise<void> {
  const recorded = new Set(records.map(unitOf));
  const keys = new Map(ticketKeysIn(ctx.settings.stateDir).map((key) => [unitKeyOf(key), key]));
  for (const unit of [...live].filter((each) => !recorded.has(each))) {
    const key = keys.get(TICKET_UNIT.exec(unit)?.[1] ?? "");
    if (key === undefined) sayOnce(memory, `${unit} is a process of a ticket this board does not have; it is left alone`);
    else if (!unreadable.has(key) && await isStopped({ seams, memory }, unit, key)) log(`${key}: stopped ${unit}, which had no record`);
  }
}

/** Stop `unit`, of the ticket `key`, through `seams`, and answer whether it stopped; a refusal is said once, as `memory` holds, and it is tried again at the next pass. */
async function isStopped({ seams, memory }: Pick<Pass, "seams" | "memory">, unit: string, key: string): Promise<boolean> {
  const asked = await attemptAsync(() => seams.stop(unit));
  if (!asked.ok) sayOnce(memory, `${key}: ${unit} was not stopped (${messageOf(asked.error)}); tried again at the next pass`);
  return asked.ok;
}

/** Say `line` once while the board that `memory` is of runs. */
function sayOnce(memory: Memory, line: string): void {
  if (memory.said.has(line)) return;
  memory.said.add(line);
  log(line);
}
