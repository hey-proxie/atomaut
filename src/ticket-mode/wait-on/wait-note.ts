import { withoutKeys } from "../../lib/values/without-keys.ts";
import { deadlineOf } from "../board-view/waits/wait-deadline.ts";
import type { WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { givenBy, isGivenTaken } from "./box-wait.ts";
import type { Wait, Woke } from "./index.types.ts";
import type { StallCheck } from "./wait-note.types.ts";
import { pendingText } from "./wait-text.ts";
import { subjectOf, waitKey } from "./wait-types.ts";
import type { Judged } from "./wait-verdict.types.ts";
export { BACKGROUND_WAIT_MS, deadlineOf } from "../board-view/waits/wait-deadline.ts";

/** The most times the board offers a wake prompt that herdr keeps refusing, before it marks the run stalled with the refusal. */
export const MAX_WAKE_TRIES = 3;

/** The start of the stall reason of a run idle past the end of its wait: the deadline and what it waited on follow. */
const WAITED_PAST = "waited past";

/**
 * Whether herdr has refused the wake prompt {@link MAX_WAKE_TRIES} times: the board stops offering it.
 * @param note the run's working note
 */
const isRefusedTooOften = (note: WorkingNote): boolean => (note.wakeTries ?? 0) >= MAX_WAKE_TRIES;

/**
 * The note of a run whose wake prompt herdr keeps refusing: stalled, with the refusal as the reason.
 * @param note the run's working note
 */
const unwakeable = (note: WorkingNote): WorkingNote => ({ ...note, stalled: true, stallReason: `could not wake the worker: ${note.wakeRefusal ?? "its prompt was refused"}` });

/**
 * The note of an idle run that waits on background work it holds itself (A11-236): its pane shows live work, or its outcome names a job. Inside the wait it is `waiting`. Past the deadline the worker is
 * prompted once (`woke` is set, and the pool sends the prompt), and the run is stalled only when it stays idle for `stallMs` after that, with the reason naming the job. PURE.
 * @param note the run's working note
 * @param now the time of this pass
 * @param stallMs how long an idle run may stay idle after its prompt before it is stalled
 */
export function undeclaredMark(note: WorkingNote, now: number, stallMs: number): WorkingNote {
  const rest = unmarked(note);
  if (isRefusedTooOften(rest)) return unwakeable(rest);
  if (now < deadlineOf(rest)) return { ...rest, waiting: true };
  if (rest.woke === undefined) return { ...rest, idleSince: now, woke: { at: now, why: "late" } };
  return afterWake(rest, now, stallMs);
}

/**
 * The note of an idle run once its worker has been prompted for a wait: stalled when it has stayed idle for `stallMs` since, with the reason a late prompt gives, and otherwise neither waiting nor stalled.
 * @param note the run's working note
 * @param now the time of this pass
 * @param stallMs how long an idle run may stay idle after its prompt before it is stalled
 */
function afterWake(note: WorkingNote, now: number, stallMs: number): WorkingNote {
  if (now - (note.idleSince ?? now) < stallMs) return note;
  const isLate = note.woke?.why === "late";
  return { ...note, stalled: true, ...(isLate && { stallReason: waitedPastReason(note) }) };
}

/**
 * The stall reason of a run that stayed idle past the end of its wait, naming what it waited on. PURE.
 * @param note the run's working note
 */
function waitedPastReason(note: WorkingNote): string {
  const deadline = new Date(deadlineOf(note)).toISOString();
  const on = waitedOn(note);
  return on === null ? `${WAITED_PAST} ${deadline} with its background work still running` : `${WAITED_PAST} ${deadline} on ${on}`;
}

/**
 * What a note's wait was on, in words: the declared items still pending when the worker was woken late, else the job it named, else nothing in particular.
 * @param note the run's working note
 */
function waitedOn(note: WorkingNote): string | null {
  return note.woke?.on ?? note.waitingOn ?? null;
}

/**
 * The note without the marks a pass recomputes: whether it waits, and whether it is stalled and why.
 * @param given the run's working note
 * @param given.waiting whether it waits, which a pass recomputes
 * @param given.stalled whether it is stalled, which a pass recomputes
 * @param given.stallReason why it is stalled, which a pass recomputes
 * @param given.rest the rest of the note, kept as it is
 */
function unmarked({ waiting: _waiting, stalled: _stalled, stallReason: _why, ...rest }: WorkingNote): WorkingNote {
  return rest;
}

/**
 * The items of a wait that are not yet over, by the verdict's own list of the ones that are: what a late prompt says is still pending. PURE.
 * @param waits the items the wait declared
 * @param ended the items that are over
 */
const pendingOf = (waits: readonly Wait[], ended: readonly Wait[]): string => waits.filter((wait) => ended.every((over) => waitKey(over) !== waitKey(wait))).map(subjectOf).join("; ");

/**
 * The note of an idle run that declared its wait (A11-245), at `now`, given the latest judged reading of it (null when none has been read). A wait whose items are over, or past its deadline with items pending, earns
 * the worker one prompt: `woke` is set here, and the pool sends the prompt and sets nothing twice. Until then the run is waiting, with the card's line for what was last read. A run whose prompt herdr refused
 * {@link MAX_WAKE_TRIES} times is stalled with the refusal. A note marked a repeat (see {@link repeatOf}) is read once: if what it declares is over already it is stalled and woken for nothing, and if not (a CI
 * run rerun under the same ID, a pull request pushed again) it is an ordinary wait, as it is when a box the run was given has been taken since (HEY-532). PURE.
 * @param note the run's working note
 * @param now the time of this pass
 * @param options the stall limit, and the latest reading of the declared wait
 * @param options.stallMs how long an idle run may stay idle after its prompt before it is stalled
 * @param options.judged the latest reading of the declared wait, or null when none has been read
 */
export function declaredMark(note: WorkingNote, now: number, options: StallCheck): WorkingNote {
  const { stallMs, judged } = options;
  const rest = unmarked(note);
  if (isRefusedTooOften(rest)) return unwakeable(rest);
  if (rest.repeat === true) return repeatMark(rest, now, options);
  if (rest.woke !== undefined) return afterWake(rest, now, stallMs);
  const wake = firstWake(rest, now, judged);
  if (wake !== null) return { ...rest, ...wake, ...boxesGivenBy(wake, now, judged), idleSince: now };
  return { ...rest, waiting: true, waitText: judged?.text ?? rest.waitText ?? pendingText(rest.waits ?? []) };
}

/**
 * The boxes this wake gives the run, kept on the note so no other run is given them. A late prompt names only what is pending, so it gives none.
 * @param wake the wake being written
 * @param now the time of this pass
 * @param judged the reading the wake is made from
 */
function boxesGivenBy(wake: Pick<WorkingNote, "woke">, now: number, judged: Judged | null): Pick<WorkingNote, "boxesGiven"> {
  const boxes = wake.woke?.why === "late" ? [] : givenBy(judged?.readings ?? []);
  return boxes.length === 0 ? {} : { boxesGiven: { boxes, at: now } };
}

/**
 * The first prompt a declared wait earns, from what was last read of it: its end (every item finished, or one failed), its deadline passing with items still pending, or null while it is still waiting.
 * A reading taken before the deadline says nothing of what is pending at it, so the next poll's is waited for. PURE.
 * @param note the run's working note
 * @param now the time of this pass
 * @param judged the latest reading of the declared wait, or null when none has been read
 */
function firstWake(note: WorkingNote, now: number, judged: Judged | null): Pick<WorkingNote, "woke" | "ended" | "stuckTold"> | null {
  if (judged === null) return null;
  const { verdict } = judged;
  if (verdict.outcome === "failed" && verdict.stuck !== undefined) return { woke: { at: now, why: "failed", stuck: verdict.stuck }, ended: verdict.ended, stuckTold: [...new Set([...(note.stuckTold ?? []), ...verdict.stuck])] };
  if (verdict.outcome !== "pending") return { woke: { at: now, why: verdict.outcome }, ended: verdict.ended };
  const deadline = deadlineOf(note);
  return now >= deadline && judged.readAt >= deadline ? { woke: { at: now, why: "late", on: pendingOf(note.waits ?? [], verdict.ended) } } : null;
}

/**
 * A repeat note before its first reading is waiting; once read, it is stalled for re-declaring what had ended, or, if that is not over or a box it was given has been taken, the ordinary wait it is. PURE.
 * @param note the repeat note
 * @param now the time of this pass
 * @param options the stall limit, and the latest reading of the declared wait
 * @param options.stallMs how long an idle run may stay idle after its prompt before it is stalled
 * @param options.judged the latest reading of the declared wait, or null when none has been read
 */
function repeatMark(note: WorkingNote, now: number, options: StallCheck): WorkingNote {
  const { stallMs, judged } = options;
  const fresh = withoutKeys(note, "repeat", "woke");
  if (judged === null) return { ...note, waiting: true, waitText: pendingText(note.waits ?? []) };
  if (isStillGoing(judged.verdict) || isGivenTaken(note.boxesGiven?.boxes ?? [], judged.readings)) return declaredMark(fresh, now, { stallMs, judged });
  return { ...note, stalled: true, stallReason: `re-declared a wait that had already ended: ${(note.ended ?? []).map(subjectOf).join("; ")}` };
}

/**
 * Whether what a repeat declares is not over: still pending, or a CI run that is stuck (HEY-264), which goes on and is news the worker has not heard of this attempt.
 * @param verdict where the declared wait stands
 * @returns whether it is an ordinary wait
 */
const isStillGoing = (verdict: Judged["verdict"]): boolean => verdict.outcome === "pending" || (verdict.outcome === "failed" && verdict.stuck !== undefined);

/**
 * Whether a note's wake told the worker that items had ended (it finished or failed), and not only that the deadline passed.
 * @param note the run's working note, when it has one
 */
const hasToldEnded = (note: WorkingNote | undefined): boolean => note?.woke !== undefined && note.woke.why !== "late";

/**
 * What a note's `woke` and `ended` become on a worker's NEW `working` outcome that declares `waits`: a repeat of the wait it was just told had ended (every item among them) is marked, so the board wakes nothing for it. PURE.
 * @param earlier the note before the new outcome, when there is one
 * @param waits the items the new outcome declares
 */
export function repeatOf(earlier: WorkingNote | undefined, waits: readonly Wait[] | undefined): Pick<WorkingNote, "repeat" | "ended" | "woke"> {
  const told = earlier?.ended;
  if (waits === undefined || told === undefined || !hasToldEnded(earlier)) return {};
  const keys = new Set(told.map(waitKey));
  return waits.every((wait) => keys.has(waitKey(wait))) ? { repeat: true, ended: told, woke: earlier?.woke } : {};
}

/**
 * The note after herdr refused the wake prompt: the wake is not recorded as sent, the try is counted and the refusal kept, so the next pass sends it again until {@link MAX_WAKE_TRIES}. PURE.
 * @param note the run's working note
 * @param refusal what herdr said when it refused the prompt
 * @param woke the wake prompt that was refused
 */
export function wakeRefused(note: WorkingNote, refusal: string, woke: Woke): WorkingNote {
  if (note.woke?.at !== woke.at) return note;
  const rest = note.boxesGiven?.at === woke.at ? withoutKeys(note, "woke", "boxesGiven") : withoutKeys(note, "woke");
  const stuckTold = note.stuckTold?.filter((key) => woke.stuck?.includes(key) !== true);
  return { ...rest, ...(stuckTold !== undefined && { stuckTold }), wakeTries: (note.wakeTries ?? 0) + 1, wakeRefusal: refusal };
}
