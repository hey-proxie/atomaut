// @ts-check
import { open, stat } from "node:fs/promises";

import { lastSaidInTail, LIMIT_UNREADABLE_HOLD_MS, spentIn, spentOnPane, TRANSCRIPT_TAIL_BYTES } from "../../accounts/account-limit-message.ts";
import type { SpentAllowance } from "../../accounts/account-limit-message.types.ts";
import { atRefusalLevel, isWaitingRefusal } from "../../herdr-agents/prompt-refusals.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { log, runMembers, updateEach } from "../pool/pool-state.ts";
import { findTranscript } from "../pool/pool-transcripts.ts";
import { agentTargetAsync, offerToAgentAsync, readScreen } from "../pool-resume/pool-resume.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { isStillSpent } from "../queue-store/queue.ts";
import type { AllowanceHold, AllowanceRead, ResumeDue, RunSeen, SpentHold, TranscriptMemory, TranscriptRead, TranscriptSearch } from "./allowance.types.ts";

/** The two lines of Claude Code's limit menu that say it is the limit menu, not another dialog (captured 2026-10-14, Claude Code 2.1.299). */
const MENU_LINES = [/stop and wait for limit to reset/i, /switch to usage credits/i];

/**
 * Whether a pane shows Claude Code's limit menu. PURE.
 *
 * @param pane the pane's visible text
 */
export const isShowingLimitMenu = (pane: string): boolean => MENU_LINES.every((line) => line.test(pane));

/** What a hold read from a limit menu whose message has scrolled away says it was refused with. */
const MENU_ONLY = "Claude Code's limit menu";

const CLEAR: AllowanceRead = { state: "clear" };
const UNKNOWN: AllowanceRead = { state: "unknown" };
const spentRead = (spent: SpentAllowance): AllowanceRead => ({ state: "spent", spent });

/** How many transcripts each pool remembers, found and last read: the oldest is forgotten first, so a board that runs for months holds no more than this. */
const REMEMBERED = 200;
/** How long a session whose transcript was not found is not looked for again: finding one lists every project, and it is not done on every pass. */
const MISS_RETRY_MS = 60_000;

/**
 * Log, as an error, a run whose hold is dropped after herdr refused to take the word that its allowance is back: nothing tells it again (HEY-426). A run that is working went on by itself, so it needed no telling.
 * @param context the pool's context
 * @param entry the run whose hold is dropped
 * @param seen the agent's status as herdr reads it
 */
export function reportUntoldReset(context: PoolContext, entry: Entry, seen: string): void {
  if (seen === "working" || entry.allowance?.untold !== true) return;
  log(levelLine(`${entry.batch ?? entry.ticket.key}: its agent was never told that its Claude allowance is back, and is not told now`, "error"));
}

/** Each pool's memory of its transcripts, kept with the pool and dropped with it. */
const memories = new WeakMap<PoolContext, TranscriptMemory>();

/**
 * What a running run's worker's allowance is, on the status herdr reads for it (`seen`). A working agent is clear, and nothing is read for it. The transcript decides first; a
 * `blocked` agent whose transcript has not said it has its pane read for the limit menu, and a pane read that shows another dialog is clear. So does a `blocked` agent whose
 * transcript's reset has passed: the message is then the last one said, not what holds the agent now, and a dialog on its pane is a person's to see, not hidden behind the
 * hold. It is judged on the message's own reset, not on the hold, so a hold dropped for the dialog is not taken again from the same message on the next pass.
 * A worker out of allowance is not a worker that stopped: Claude Code ends its turn with the limit message as the session's own reply, and often shows the limit menu on the pane, so the run waits for the reset.
 * The transcript is read first because it is the only place the message has a time, so a short-form reset is fixed to the right day; both reads run without holding the loop.
 *
 * @param context the pool's context, which reads the transcripts and the panes
 * @param entry the run's entry on the queue
 * @param options the run's agent and its status
 * @param options.place where the run's agent is in herdr
 * @param options.seen the agent's status as herdr reads it, such as `working`, `blocked` or `idle`
 */
export async function readAllowance(context: PoolContext, entry: Entry, options: RunSeen): Promise<AllowanceRead> {
  const { place, seen } = options;
  if (seen === "working") return CLEAR;
  const said = await transcriptAllowance(context, entry);
  if (seen === "idle" || seen === "done" || isSaidStillSpent(said, context.now())) return said;
  const shown = await paneAllowance(context, entry, place);
  return shown.state === "unknown" ? said : shown;
}

/**
 * What the run's pane says of its allowance: spent on the limit menu, or clear. A pane that cannot be read is unknown.
 *
 * @param context the pool's context, which reads the pane
 * @param entry the run's entry on the queue
 * @param place where the run's agent is in herdr
 */
async function paneAllowance(context: PoolContext, entry: Entry, place: RunPlace): Promise<AllowanceRead> {
  try {
    return readOfSpent(spentOnLimitMenu(await visiblePane(context, place), context.now(), entry.allowance));
  } catch {
    return UNKNOWN;
  }
}

function readOfSpent(spent: SpentAllowance | null): AllowanceRead {
  return spent === null ? CLEAR : spentRead(spent);
}

async function visiblePane(context: PoolContext, place: RunPlace): Promise<string> {
  return context.herdrCall(["--session", context.settings.herdrSession, "agent", "read", await agentTargetAsync(context, place), "--source", "visible"], HERDR_CALL_MS);
}

/**
 * The allowance a pane shows spent, or null: the message on a line of its own above the limit menu, with its reset fixed from `now`. A pane has no time, so the same short-form
 * message read again after its reset would name the next day's: a message the run is already held on keeps the reset it was held with. A menu whose message has scrolled away is
 * still the limit: it is held {@link LIMIT_UNREADABLE_HOLD_MS} from `now`, or for as long as the hold already recorded says. PURE.
 *
 * @param pane the pane's visible text
 * @param now the clock, in milliseconds
 * @param held the hold the run already has, if any
 */
export function spentOnLimitMenu(pane: string, now: number, held?: AllowanceHold): SpentAllowance | null {
  if (!isShowingLimitMenu(pane)) return null;
  const shown = spentOnPane(pane, now);
  if (shown === null) return { text: MENU_ONLY, until: held?.until ?? now + LIMIT_UNREADABLE_HOLD_MS };
  return held?.text === shown.text ? { ...shown, until: held.until } : shown;
}

/**
 * What the run's transcript says of its allowance. A limit said before the run started is not this run's, so it reads clear. One that cannot be found or read, or whose tail holds no entry that
 * can be read, is unknown: it neither starts a hold nor drops one. A round that resumes a session which ended on the limit has not been refused yet.
 *
 * @param context the pool's context, which finds the transcript
 * @param entry the run's entry on the queue
 */
async function transcriptAllowance(context: PoolContext, entry: Entry): Promise<AllowanceRead> {
  try {
    const path = transcriptOf(context, entry);
    return path === null ? UNKNOWN : allowanceSaid(entry, await readTranscript(context, path));
  } catch {
    return UNKNOWN;
  }
}

function allowanceSaid(entry: Entry, { said }: TranscriptRead): AllowanceRead {
  if (said === null) return UNKNOWN;
  return said.spent !== null && said.at >= (entry.startedAt ?? 0) ? spentRead(said.spent) : CLEAR;
}

/**
 * What the end of a transcript says: its last conversation entry, with the allowance it said was spent, or null when there is none to read. Read again only when the file changed.
 *
 * @param context the pool's context, which keeps what was last read
 * @param path the transcript's file
 */
async function readTranscript(context: PoolContext, path: string): Promise<TranscriptRead> {
  const { size, mtimeMs } = await stat(path);
  const { reads } = memoryOf(context);
  const last = reads.get(path);
  if (last !== undefined && last.size === size && last.mtimeMs === mtimeMs) return last;
  const said = lastSaidInTail(await tailOf(path, size));
  const read = { size, mtimeMs, said: said === null ? null : { spent: said.role === "assistant" ? spentIn(said) : null, at: said.at } };
  remember(reads, path, read);
  return read;
}

async function tailOf(path: string, size: number): Promise<string> {
  const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
  await using file = await open(path, "r");
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, size - length);
  return buffer.toString("utf8", 0, bytesRead);
}

/**
 * Remember `value` under `key`, forgetting the oldest entry past {@link REMEMBERED}.
 *
 * @param map the map to remember in
 * @param key the key the value is kept under
 * @param value the value to keep
 */
export function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > REMEMBERED) map.delete(map.keys().next().value as string);
}

function memoryOf(context: PoolContext): TranscriptMemory {
  const held = memories.get(context) ?? { paths: new Map(), misses: new Map(), reads: new Map() };
  memories.set(context, held);
  return held;
}

/** The transcript of the run's Claude session, or null when herdr names none or Claude Code has not written one yet. A session not found is looked for again after {@link MISS_RETRY_MS}.
 *
 * @param context the pool's context, which names each run's session
 * @param entry the run's entry on the queue
 */
export function transcriptOf(context: PoolContext, entry: Entry): string | null {
  const id = entry.workspace === undefined ? undefined : context.claudeSessions.get(entry.workspace);
  if (id === undefined) return null;
  const { paths, misses } = memoryOf(context);
  const known = paths.get(id);
  if (known !== undefined) return known;
  const missed = misses.get(id);
  if (missed !== undefined && context.now() - missed < MISS_RETRY_MS) return null;
  return searchTranscript({ context, id, paths, misses });
}

function searchTranscript({ context, id, paths, misses }: TranscriptSearch): string | null {
  const found = findTranscript(context.transcripts, id);
  if (found === null) remember(misses, id, context.now());
  else remember(paths, id, found);
  return found;
}

/**
 * Whether a read of the transcript says the allowance is spent, with its reset not yet passed by {@link ALLOWANCE_GRACE_MS}. PURE.
 *
 * @param said what the transcript read says of the allowance
 * @param now the clock, in milliseconds
 */
const isSaidStillSpent = (said: AllowanceRead, now: number): boolean => said.state === "spent" && isStillSpent(said.spent.until, now);

/** Whether holding `entry` on `spent` would change it: a run already held on the same message and reset, with no dialog marked, is left as it is, so a pass writes nothing for it. PURE. */
export const isHoldChanging = (entry: Entry, spent: SpentAllowance): boolean =>
  entry.allowance?.until !== spent.until || entry.allowance.text !== spent.text || entry.waiting === true || entry.prompt !== undefined;

/**
 * Hold the run `key` as Waiting: allowance, until the reset `spent` names, from `now` or from when it was first held. A run held on the allowance is not
 * waiting on a person, so a dialog it was marked waiting on (the limit menu) is cleared. PURE.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run to hold
 * @param options the message and the reset the run is held until, and the clock
 * @param options.spent the message and the reset the run is held until
 * @param options.now the clock, in milliseconds, which dates a new hold
 */
export const holdAllowance = (queue: Queue, key: string, options: SpentHold): Queue => {
  const { spent, now } = options;
  return replace(queue, key, ({ prompt: _menu, ...entry }) => ({ ...entry, waiting: false, allowance: { ...entry.allowance, until: spent.until, text: spent.text, since: entry.allowance?.since ?? now } }));
};

/**
 * The run `key` is no longer out of allowance: its hold is dropped. PURE.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run whose hold is dropped
 */
export const releaseAllowance = (queue: Queue, key: string): Queue =>
  replace(queue, key, ({ allowance: _held, ...entry }) => entry);

/** What the board tells a held run once its allowance is back (A11-434): carry on where the limit stopped it, and check a declared wait before declaring it again. */
export const ALLOWANCE_BACK_PROMPT = "Your Claude allowance has reset, so the board is resuming you. The limit stopped your last turn, so the step you were on may not have run: "
  + "check where your work stands, carry on from there, and check any wait you declared before you declare it again.";

/** How long Claude Code is given to redraw after the Esc that closes its limit menu: the message that follows is not sent while the screen still shows the menu (HEY-427). */
const MENU_CLOSE_MS = 2000;

/** How long after the board resumed a held run it may resume it again: one refused again was resumed before its allowance was back, and is not prompted on every pass. */
export const ALLOWANCE_RETRY_MS = 15 * 60_000;

/** When the board last resumed each run out of allowance, by its herdr name and pool: kept apart from the hold, so a run that worked a moment and was refused again is not prompted at once. */
const resumes = new WeakMap<PoolContext, Map<string, number>>();

/**
 * Resume a run held on the allowance once its reset has passed: its limit menu is cancelled, and it is told to carry on. Its hold stays until its agent is read working or its transcript
 * clear, so a run refused again is held again on what it was refused with. A run with a person at its terminal (a talk session) is theirs to resume, and a run on a dialog other than the limit menu
 * is left to the watch. The time is recorded before herdr is asked, so a pass that overlaps this one does not tell the run twice; a run that ended or was stopped while its pane was read is not told.
 *
 * @param context the pool's context, which sends the prompt
 * @param entry the run's entry on the queue
 * @param options the run's agent and its status
 * @param options.place where the run's agent is in herdr
 * @param options.seen the agent's status as herdr reads it
 */
export async function resumeAfterReset(context: PoolContext, entry: Entry, options: RunSeen): Promise<void> {
  const { place, seen } = options;
  const now = context.now();
  if (entry.allowance === undefined || !isDueForResume({ entry, hold: entry.allowance, seen, now, last: resumesOf(context).get(place.name) })) return;
  remember(resumesOf(context), place.name, now);
  if (seen !== "idle" && seen !== "done" && !(await cancelLimitMenu(context, place))) return;
  if (context.store.get().entries.find((queued) => queued.ticket.key === entry.ticket.key)?.phase !== "running") return;
  const refused = await offerToAgentAsync(context, place, ALLOWANCE_BACK_PROMPT);
  noteTelling(context, entry, refused);
  const who = entry.batch ?? entry.ticket.key;
  log(refused === null ? `${who}: its Claude allowance was due back at ${new Date(entry.allowance.until).toISOString()}, so it was told to carry on` : atRefusalLevel(`${who} could not be told its Claude allowance is back: ${refused}`, refused));
}

/** Record on `context` for each ticket of the run of `entry` whether it is still not told: herdr's answer `refused` waits for the agent. Any other refusal has had its error line. */
function noteTelling(context: PoolContext, entry: Entry, refused: string | null): void {
  const mark = refused !== null && isWaitingRefusal(refused) ? markUntold : markTold;
  updateEach(context, runMembers(context, entry), mark);
}

/** The run `key` on `queue`, its hold marked as not yet told. PURE. */
const markUntold = (queue: Queue, key: string): Queue =>
  replace(queue, key, (entry) => (entry.allowance === undefined ? entry : { ...entry, allowance: { ...entry.allowance, untold: true } }));

/** The run `key` on `queue`, its hold no longer marked as not yet told. PURE. */
const markTold = (queue: Queue, key: string): Queue =>
  replace(queue, key, (entry) => (entry.allowance === undefined ? entry : { ...entry, allowance: withoutKeys(entry.allowance, "untold") }));

function resumesOf(context: PoolContext): Map<string, number> {
  const held = resumes.get(context) ?? new Map<string, number>();
  resumes.set(context, held);
  return held;
}

/**
 * Whether a held run is due to be told its allowance is back at `now`: its reset has passed by {@link ALLOWANCE_GRACE_MS}, no person is at its terminal, its agent is not working, and the board did not tell it within
 * {@link ALLOWANCE_RETRY_MS} (`last`). PURE.
 *
 * @param slot the run's entry on the queue, the allowance it is held on, the agent's status as herdr reads it, the clock in milliseconds, and when the board last told the run, if it has
 */
function isDueForResume(slot: ResumeDue): boolean {
  if (slot.entry.talk === true || slot.seen === "working" || isStillSpent(slot.hold.until, slot.now)) return false;
  return slot.last === undefined || slot.now - slot.last >= ALLOWANCE_RETRY_MS;
}

/**
 * Cancel the limit menu on a run's pane, as its own `Esc to cancel` line says, so a prompt reaches the agent. False when the pane shows no limit menu, or herdr would not take the key.
 *
 * @param context the pool's context, which reads and sends keys to the pane
 * @param place where the run's agent is in herdr
 */
async function cancelLimitMenu(context: PoolContext, place: RunPlace): Promise<boolean> {
  const screen = await readScreen(context, place);
  if (screen === null || !isShowingLimitMenu(screen) || !(await escapeLimitMenu(context, place))) return false;
  await context.wait(MENU_CLOSE_MS);
  return true;
}

async function escapeLimitMenu(context: PoolContext, place: RunPlace): Promise<boolean> {
  try {
    await context.herdrCall(["--session", context.settings.herdrSession, "agent", "send-keys", await agentTargetAsync(context, place), "esc"], HERDR_CALL_MS);
    return true;
  } catch {
    return false;
  }
}
