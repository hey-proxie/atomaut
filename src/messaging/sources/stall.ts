import { describeError } from "../ledger/ledger.ts";
import type { AnnotationAnswer, AnswerCheck, CommentAnswer, IssueAnswer, JobsAnswer, LabelAnswer, ListedRow, PullAnswer, ReleaseAnswer, RunAnswer, RunsAnswer } from "./answers.types.ts";
import type { EventsReader, FixReading, LineLogger, MaybeProgressing, MeaningOptions, Observation, ProgressMark } from "./stall.types.ts";

const MINUTE_MS = 60_000;
/** The measured work-tick period (2.1 minutes), the unit "a tick is old" is counted in. */
export const TICK_INTERVAL_MS = 126_000;
const MINUTES_PER_HOUR = 60;

/**
 * There is something to read: every answer but `null` and `undefined`, whose fields could not be asked for.
 * @param value what was answered
 */
const isAnswered = (value: unknown): boolean => value !== null && value !== undefined;

export const isIssueAnswer = (value: unknown): value is IssueAnswer => isAnswered(value);
export const isPullAnswer = (value: unknown): value is PullAnswer => isAnswered(value);
export const isRunAnswer = (value: unknown): value is RunAnswer => isAnswered(value);
export const isRunsAnswer = (value: unknown): value is RunsAnswer => isAnswered(value);
export const isJobsAnswer = (value: unknown): value is JobsAnswer => isAnswered(value);
export const isCommentAnswer = (value: unknown): value is CommentAnswer => isAnswered(value);
export const isAnnotationAnswer = (value: unknown): value is AnnotationAnswer => isAnswered(value);
export const isLabel = (value: unknown): value is LabelAnswer => typeof value === "object" && value !== null;
export const isReleaseAnswer = (value: unknown): value is ReleaseAnswer => isAnswered(value);
export const isListedRow = (value: unknown): value is ListedRow => isAnswered(value);

/**
 * A label's name, whether the listing gives a label or its name.
 * @param label the label as listed
 */
export const labelName = (label: unknown): string => String((isLabel(label) ? label.name : null) ?? label);

/**
 * The message of one annotation, empty when it has none.
 * @param note the annotation as listed
 */
export const annotationMessage = (note: unknown): string => String((isAnnotationAnswer(note) ? note.message : null) ?? "");

/**
 * An answer of GitHub's, by the shape `isShape` names.
 * @param value what was answered
 * @param isShape the check of its shape
 * @throws {TypeError} when nothing was answered
 */
export function answerOf<Shape>(value: unknown, isShape: AnswerCheck<Shape>): Shape {
  if (!isShape(value)) throw new TypeError(`GitHub answered ${String(value)} where an object was expected`);
  return value;
}

/** A reader throws this to say the project HAS NO SUCH SOURCE (no workflow, no fleet file): nothing to ask, so nothing failed. */
export class NotApplicableError extends Error {
  override name = "NotApplicableError";
}

/**
 * What a reader throws while it works through a backlog and gets further at each run: the source is unread this time, and nothing is broken.
 * @param message how far the backlog is
 */
export const stillReading = (message: string): RangeError => Object.assign(new RangeError(message), { progressing: true });

/**
 * Run ONE reader. A throw is `cannot-ask`: no event, one log line, and the result says which source and why. A {@link NotApplicableError} is no failure to ask: it is
 * returned apart and not logged here, since the caller says it once.
 * It never returns `resolved: true` for a failed read, since a false all clear would have the chairman told "cleared" about something nobody looked at, and never an event, since that is a false alarm.
 * Absence is not proof, so "could not ask" and "asked, and it is fine" are different values.
 * @param source the name of the source being read
 * @param read the reader, which returns its events or a promise of them
 * @param log writes the one line a failed read leaves
 */
export async function observe(source: string, read: EventsReader, log: LineLogger): Promise<Observation> {
  try {
    return { events: await read(), cannotAsk: [] };
  } catch (error) {
    return unreadSource(source, error, log);
  }
}

function unreadSource(source: string, error: unknown, log: LineLogger): Observation {
  if (error instanceof NotApplicableError) return { events: [], cannotAsk: [], notApplicable: [{ source, reason: error.message }] };
  const reason = describeError(error);
  log(`cannot-ask ${source}: ${reason}`);
  return { events: [], cannotAsk: [{ source, reason, ...progressOf(error) }] };
}

/** The mark of a {@link stillReading} `error`, and nothing for any other. */
function progressOf(error: unknown): ProgressMark {
  return (error as MaybeProgressing | null)?.progressing === true ? { progressing: true } : {};
}

export function requireReader<Readers extends object, Name extends keyof Readers & string>(readers: Readers, name: Name): NonNullable<Readers[Name]> {
  const read = readers[name];
  if (typeof read !== "function") throw new TypeError(`no reader named \`${name}\` is wired`);
  return read;
}

/**
 * WHAT A SENT INCIDENT MEANS, as a fixed table keyed by the event's own key (chairman point 2, #3424): the chairman who reads "main is red"
 * should not have to open anything to learn whether he must act. A TABLE AND NOT A COMPUTATION so the sentence cannot drift into a guess, and a key
 * with no entry says `not known` rather than a plausible sentence.
 */
export const IMPACT = Object.freeze({
  "incident:trunk-red": "Nothing can merge.",
  "incident:gate-crash": "No worker can be woken.",
  "incident:fleet-down": "Captures are paused.",
  "incident:fleet-drift": "A box off the pins manifest is out of capture until it reads as the manifest again.",
  "incident:ci-permission": "Pull requests waiting on the named workflows cannot get a passing check.",
});

const NOT_KNOWN = "not known";
const QUOTE_LIMIT = 200;
const ELLIPSIS = "\u{2026}";

/**
 * Append Impact and Being done to every event that says something STARTED, and Lasted to every one that says it ENDED. The key, `firstSeenAt` and
 * everything else the core reads are not touched, so the hold-down and the dedupe see the same event as before. A failed read is said on its own line
 * (`I could not read it`, `not known`) and never costs the event.
 * @param events the events to annotate
 * @param readers the readers the two lines are read through
 * @param options the clock and the writer of failed reads
 * @param options.log writes a line for a failed read
 * @param options.now the clock, in epoch milliseconds, that durations are counted to
 */
export async function withMeaning(events: Record<string, unknown>[], readers: Record<string, unknown>, { log, now }: MeaningOptions): Promise<Record<string, unknown>[]> {
  return Promise.all(events.map(async (event) => {
    const key = String(event.key);
    const more = event.resolved === true ? await lastedLine(readers, key, { now, log }) : meaningLines(key, await readFix(readers, key, log), now);
    return { ...event, text: `${event.text}\n${more}` };
  }));
}

/**
 * How long a sent event stood. `readEpisodeStart(key)` answers with when the chairman was TOLD (the ledger's first send of the open episode), because the
 * source keeps no state of its own and a resolved reading no longer holds when the thing began. So it is a floor, and the line says `at least`.
 * `null` or a throw is `not known`: a duration nobody could read is never a short one.
 * @param readers the readers, which may hold `readEpisodeStart`
 * @param key the event key whose episode is read
 * @param options the clock and the writer of failed reads
 * @param options.now the clock, in epoch milliseconds
 * @param options.log writes a line for a failed read
 */
async function lastedLine(readers: Record<string, unknown>, key: string, { now, log }: MeaningOptions): Promise<string> {
  try {
    return await readLastedLine(readers, key, now);
  } catch (error) {
    log(`cannot-ask episode-start ${key}: ${describeError(error)}`);
    return `Lasted: ${NOT_KNOWN}.`;
  }
}

async function readLastedLine(readers: Record<string, unknown>, key: string, now: number): Promise<string> {
  if (typeof readers.readEpisodeStart !== "function") return `Lasted: ${NOT_KNOWN}.`;
  const told = await readers.readEpisodeStart(key);
  if (told === null) return `Lasted: ${NOT_KNOWN}.`;
  return `Lasted: at least ${span(now - instant(told, "episode start"))} (counted from the message that told you).`;
}

/**
 * Anything a reader hands over as a time, as epoch milliseconds. A reader that cannot give one is a reader that could not ask.
 * @param value the time as a reader handed it, in epoch milliseconds or as an ISO string
 * @param field the name of the field it came from, which an error names
 */
export function instant(value: unknown, field: string): number {
  const ms = typeof value === "number" ? value : (typeof value === "string" ? Date.parse(value) : NaN);
  if (!Number.isFinite(ms)) throw new TypeError(`${field}: ${JSON.stringify(value)} is not a time (epoch ms or an ISO string)`);
  return ms;
}

/**
 * `6h 01m`, `42m`: how long a thing has stood, for a line a person reads.
 * @param ms the length of the time, in milliseconds
 */
export function span(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS);
  return minutes < MINUTES_PER_HOUR ? `${minutes}m` : `${Math.floor(minutes / MINUTES_PER_HOUR)}h ${String(minutes % MINUTES_PER_HOUR).padStart(2, "0")}m`;
}

/**
 * The two lines a SENT event carries beyond what started. A pure function of the key, one reading and the clock, so a test hands it a fixture.
 * @param key the event key, which selects its impact sentence
 * @param fix the reading of the org's fix row for the event
 * @param now the clock, in epoch milliseconds
 */
export function meaningLines(key: string, fix: FixReading, now: number): string {
  return `Impact: ${IMPACT[key as keyof typeof IMPACT] ?? NOT_KNOWN}\nBeing done: ${beingDoneLine(fix, now)}.`;
}

function beingDoneLine(fix: FixReading, now: number): string {
  if (fix.status === "none") return "nobody has picked this up yet";
  if (fix.status === "unknown") return "I could not read it";
  const { number, comment } = fix.row;
  if (comment === undefined) return `row #${number} is open for this and the org has not commented on it yet`;
  return `row #${number}, ${comment.author} ${span(now - (comment.at as number))} ago: "${quoted(comment.text)}"`;
}

/**
 * The comment on one line, cut where a message must stop: a quote, not the comment.
 * @param text the comment text as the org wrote it
 */
function quoted(text: string): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length <= QUOTE_LIMIT ? line : `${line.slice(0, QUOTE_LIMIT - 1)}${ELLIPSIS}`;
}

/**
 * What the org has done about an event, read once from the row the incident points at. `null` from the reader is the ONLY thing that says no row is
 * open: a reader that is not wired, throws or hands back something that is not a row is `unknown`, because absence is not proof.
 *
 * `readers.readFixRow(key)` is optional.
 * @param readers the readers, which may hold `readFixRow`
 * @param key the event key whose fix row is read
 * @param log writes a line for a failed read
 */
async function readFix(readers: Record<string, unknown>, key: string, log: LineLogger): Promise<FixReading> {
  try {
    return await fixRowReading(readers, key);
  } catch (error) {
    log(`cannot-ask fix-row ${key}: ${describeError(error)}`);
    return { status: "unknown" };
  }
}

async function fixRowReading(readers: Record<string, unknown>, key: string): Promise<FixReading> {
  if (typeof readers.readFixRow !== "function") return { status: "unknown" };
  const row = await readers.readFixRow(key);
  if (row === null) return { status: "none" };
  const isMalformedRow = row === undefined || typeof row !== "object" || !Number.isSafeInteger(row.number) || row.number <= 0;
  if (isMalformedRow) throw new TypeError(`not a row: ${JSON.stringify(row)?.slice(0, 80)}`);
  if (row.comment === undefined) return { status: "row", row: { number: row.number } };
  const { author, at, text } = row.comment;
  return { status: "row", row: { number: row.number, comment: { author: String(author), at: instant(at, "comment.at"), text: String(text) } } };
}
