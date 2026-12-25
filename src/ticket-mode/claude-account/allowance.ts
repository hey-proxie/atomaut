// @ts-check
import { open, stat } from "node:fs/promises";
import { LIMIT_UNREADABLE_HOLD_MS, TRANSCRIPT_TAIL_BYTES, lastSaidInTail, spentIn, spentOnPane } from "../../accounts/account-limit-message.ts";
import type { SpentAllowance } from "../../accounts/account-limit-message.types.ts";
import { replace, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { stillSpent } from "../queue-store/queue.ts";
import { findTranscript } from "../pool/pool-transcripts.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.ts";
import { agentTargetAsync, readScreen, sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { log } from "../pool/pool-state.ts";

/** A run held on a spent Claude allowance: the message, when the allowance returns (ms), and when the board first held the run (ms). */
export type AllowanceHold = NonNullable<Entry["allowance"]>;

/** The two lines of Claude Code's limit menu that say it is the limit menu, not another dialog (captured 2026-10-14, Claude Code 2.1.299). */
const MENU_LINES = [/stop and wait for limit to reset/i, /switch to usage credits/i];

/**
 * Whether a pane shows Claude Code's limit menu. PURE.
 *
 * @param pane the pane's visible text
 */
export const showsLimitMenu = (pane: string): boolean => MENU_LINES.every((line) => line.test(pane));

/** What a hold read from a limit menu whose message has scrolled away says it was refused with. */
const MENU_ONLY = "Claude Code's limit menu";

/**
 * What the board can tell of a run's allowance: `spent`, with the message and its reset; `clear`, read and not out of allowance; or `unknown`, because what it would be read from
 * cannot be read. `unknown` is not `clear`: a hold is kept through it, and dropped only on a read that says the allowance is not spent.
 */
export type AllowanceRead = Readonly<{ state: "spent"; spent: SpentAllowance }> | Readonly<{ state: "clear" }> | Readonly<{ state: "unknown" }>;

const CLEAR: AllowanceRead = { state: "clear" };
const UNKNOWN: AllowanceRead = { state: "unknown" };
const spentRead = (spent: SpentAllowance): AllowanceRead => ({ state: "spent", spent });

/** How many transcripts each pool remembers, found and last read: the oldest is forgotten first, so a board that runs for months holds no more than this. */
const REMEMBERED = 200;
/** How long a session whose transcript was not found is not looked for again: finding one lists every project, and it is not done on every pass. */
const MISS_RETRY_MS = 60_000;

/**
 * What was last read of one transcript: its size and time, and what its last conversation entry said, the allowance it said was spent and when, or null when its tail holds no entry
 * that can be read (a cut or half-written line, or bookkeeping alone), which says nothing either way.
 */
type TranscriptRead = Readonly<{ size: number; mtimeMs: number; said: Readonly<{ spent: SpentAllowance | null; at: number }> | null }>;
/** What one pool remembers of its workers' transcripts: where each session's is (a session's file does not move), when one was last looked for and not found, and what was last read of each. */
type TranscriptMemory = Readonly<{ paths: Map<string, string>; misses: Map<string, number>; reads: Map<string, TranscriptRead> }>;
type TranscriptSearch = Readonly<{ ctx: PoolContext; id: string; paths: Map<string, string>; misses: Map<string, number> }>;
type ResumeDue = Readonly<{ entry: Entry; hold: AllowanceHold; seen: string; now: number; last: number | undefined }>;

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
 * @param ctx the pool's context, which reads the transcripts and the panes
 * @param entry the run's entry on the queue
 * @param options the run's agent and its status
 * @param options.place where the run's agent is in herdr
 * @param options.seen the agent's status as herdr reads it, such as `working`, `blocked` or `idle`
 */
export async function readAllowance(ctx: PoolContext, entry: Entry, options: { place: RunPlace; seen: string }): Promise<AllowanceRead> {
  const { place, seen } = options;
  if (seen === "working") return CLEAR;
  const said = await transcriptAllowance(ctx, entry);
  if (seen === "idle" || seen === "done" || saidStillSpent(said, ctx.now())) return said;
  const shown = await paneAllowance(ctx, entry, place);
  return shown.state === "unknown" ? said : shown;
}

/**
 * What the run's pane says of its allowance: spent on the limit menu, or clear. A pane that cannot be read is unknown.
 *
 * @param ctx the pool's context, which reads the pane
 * @param entry the run's entry on the queue
 * @param place where the run's agent is in herdr
 */
async function paneAllowance(ctx: PoolContext, entry: Entry, place: RunPlace): Promise<AllowanceRead> {
  try {
    return readOfSpent(spentOnLimitMenu(await visiblePane(ctx, place), ctx.now(), entry.allowance));
  } catch {
    return UNKNOWN;
  }
}

function readOfSpent(spent: SpentAllowance | null): AllowanceRead {
  return spent === null ? CLEAR : spentRead(spent);
}

async function visiblePane(ctx: PoolContext, place: RunPlace): Promise<string> {
  return ctx.herdrCall(["--session", ctx.settings.herdrSession, "agent", "read", await agentTargetAsync(ctx, place), "--source", "visible"], HERDR_CALL_MS);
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
  if (!showsLimitMenu(pane)) return null;
  const shown = spentOnPane(pane, now);
  if (shown === null) return { text: MENU_ONLY, until: held?.until ?? now + LIMIT_UNREADABLE_HOLD_MS };
  return held?.text === shown.text ? { ...shown, until: held.until } : shown;
}

/**
 * What the run's transcript says of its allowance. A limit said before the run started is not this run's, so it reads clear. One that cannot be found or read, or whose tail holds no entry that
 * can be read, is unknown: it neither starts a hold nor drops one. A round that resumes a session which ended on the limit has not been refused yet.
 *
 * @param ctx the pool's context, which finds the transcript
 * @param entry the run's entry on the queue
 */
async function transcriptAllowance(ctx: PoolContext, entry: Entry): Promise<AllowanceRead> {
  try {
    const path = transcriptOf(ctx, entry);
    return path === null ? UNKNOWN : allowanceSaid(entry, await readTranscript(ctx, path));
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
 * @param ctx the pool's context, which keeps what was last read
 * @param path the transcript's file
 */
async function readTranscript(ctx: PoolContext, path: string): Promise<TranscriptRead> {
  const { size, mtimeMs } = await stat(path);
  const { reads } = memoryOf(ctx);
  const last = reads.get(path);
  if (last !== undefined && last.size === size && last.mtimeMs === mtimeMs) return last;
  const said = lastSaidInTail(await tailOf(path, size));
  const read = { size, mtimeMs, said: said === null ? null : { spent: said.role === "assistant" ? spentIn(said) : null, at: said.at } };
  remember(reads, path, read);
  return read;
}

async function tailOf(path: string, size: number): Promise<string> {
  const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
  const file = await open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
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

function memoryOf(ctx: PoolContext): TranscriptMemory {
  const held = memories.get(ctx) ?? { paths: new Map(), misses: new Map(), reads: new Map() };
  memories.set(ctx, held);
  return held;
}

/** The transcript of the run's Claude session, or null when herdr names none or Claude Code has not written one yet. A session not found is looked for again after {@link MISS_RETRY_MS}.
 *
 * @param ctx the pool's context, which names each run's session
 * @param entry the run's entry on the queue
 */
export function transcriptOf(ctx: PoolContext, entry: Entry): string | null {
  const id = entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace);
  if (id === undefined) return null;
  const { paths, misses } = memoryOf(ctx);
  const known = paths.get(id);
  if (known !== undefined) return known;
  const missed = misses.get(id);
  if (missed !== undefined && ctx.now() - missed < MISS_RETRY_MS) return null;
  return searchTranscript({ ctx, id, paths, misses });
}

function searchTranscript({ ctx, id, paths, misses }: TranscriptSearch): string | null {
  const found = findTranscript(ctx.transcripts, id);
  if (found === null) remember(misses, id, ctx.now());
  else remember(paths, id, found);
  return found;
}

/**
 * Whether a read of the transcript says the allowance is spent, with its reset not yet passed by {@link ALLOWANCE_GRACE_MS}. PURE.
 *
 * @param said what the transcript read says of the allowance
 * @param now the clock, in milliseconds
 */
const saidStillSpent = (said: AllowanceRead, now: number): boolean => said.state === "spent" && stillSpent(said.spent.until, now);

/** Whether holding `entry` on `spent` would change it: a run already held on the same message and reset, with no dialog marked, is left as it is, so a pass writes nothing for it. PURE. */
export const holdChanges = (entry: Entry, spent: SpentAllowance): boolean =>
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
export const holdAllowance = (queue: Queue, key: string, options: { spent: SpentAllowance; now: number }): Queue => {
  const { spent, now } = options;
  return replace(queue, key, ({ prompt: _menu, ...entry }) => ({ ...entry, waiting: false, allowance: { until: spent.until, text: spent.text, since: entry.allowance?.since ?? now } }));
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

/** How long after the board resumed a held run it may resume it again: one refused again was resumed before its allowance was back, and is not prompted on every pass. */
export const ALLOWANCE_RETRY_MS = 15 * 60_000;

/** When the board last resumed each run out of allowance, by its herdr name and pool: kept apart from the hold, so a run that worked a moment and was refused again is not prompted at once. */
const resumes = new WeakMap<PoolContext, Map<string, number>>();

/**
 * Resume a run held on the allowance once its reset has passed: its limit menu is cancelled, and it is told to carry on. Its hold stays until its agent is read working or its transcript
 * clear, so a run refused again is held again on what it was refused with. A run with a person at its terminal (a talk session) is theirs to resume, and a run on a dialog other than the limit menu
 * is left to the watch. The time is recorded before herdr is asked, so a pass that overlaps this one does not tell the run twice; a run that ended or was stopped while its pane was read is not told.
 *
 * @param ctx the pool's context, which sends the prompt
 * @param entry the run's entry on the queue
 * @param options the run's agent and its status
 * @param options.place where the run's agent is in herdr
 * @param options.seen the agent's status as herdr reads it
 */
export async function resumeAfterReset(ctx: PoolContext, entry: Entry, options: { place: RunPlace; seen: string }): Promise<void> {
  const { place, seen } = options;
  const now = ctx.now();
  if (entry.allowance === undefined || !dueForResume({ entry, hold: entry.allowance, seen, now, last: resumesOf(ctx).get(place.name) })) return;
  remember(resumesOf(ctx), place.name, now);
  if (seen !== "idle" && seen !== "done" && !(await cancelLimitMenu(ctx, place))) return;
  if (ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key)?.phase !== "running") return;
  const refused = await sendToAgentAsync(ctx, place, ALLOWANCE_BACK_PROMPT);
  const who = entry.batch ?? entry.ticket.key;
  log(refused === null ? `${who}: its Claude allowance was due back at ${new Date(entry.allowance.until).toISOString()}, so it was told to carry on` : `${who} could not be told its Claude allowance is back: ${refused}`);
}

function resumesOf(ctx: PoolContext): Map<string, number> {
  const held = resumes.get(ctx) ?? new Map<string, number>();
  resumes.set(ctx, held);
  return held;
}

/**
 * Whether a held run is due to be told its allowance is back at `now`: its reset has passed by {@link ALLOWANCE_GRACE_MS}, no person is at its terminal, its agent is not working, and the board did not tell it within
 * {@link ALLOWANCE_RETRY_MS} (`last`). PURE.
 *
 * @param slot the run's entry on the queue, the allowance it is held on, the agent's status as herdr reads it, the clock in milliseconds, and when the board last told the run, if it has
 */
function dueForResume(slot: ResumeDue): boolean {
  if (slot.entry.talk === true || slot.seen === "working" || stillSpent(slot.hold.until, slot.now)) return false;
  return slot.last === undefined || slot.now - slot.last >= ALLOWANCE_RETRY_MS;
}

/**
 * Cancel the limit menu on a run's pane, as its own `Esc to cancel` line says, so a prompt reaches the agent. False when the pane shows no limit menu, or herdr would not take the key.
 *
 * @param ctx the pool's context, which reads and sends keys to the pane
 * @param place where the run's agent is in herdr
 */
async function cancelLimitMenu(ctx: PoolContext, place: RunPlace): Promise<boolean> {
  const screen = await readScreen(ctx, place);
  if (screen === null || !showsLimitMenu(screen)) return false;
  return escapeLimitMenu(ctx, place);
}

async function escapeLimitMenu(ctx: PoolContext, place: RunPlace): Promise<boolean> {
  try {
    await ctx.herdrCall(["--session", ctx.settings.herdrSession, "agent", "send-keys", await agentTargetAsync(ctx, place), "esc"], HERDR_CALL_MS);
    return true;
  } catch {
    return false;
  }
}
