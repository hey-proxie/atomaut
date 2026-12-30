/** Items are checked for shape only: whether a job, run, pull request or ticket exists is the board's reading, later. */
import type { CiRunWait, SessionWait, TicketUntil, TicketWait, Wait } from "./index.types.ts";
import type { ItemRead, WaitParser } from "./wait-parse.types.ts";
import { waitKey } from "./wait-types.ts";

/** The most items one wait may declare. */
export const MAX_WAITS = 40;

/** The item keys a declaration may carry, and the keys that go with each subject: a subject is exactly one of them, and `until` goes with `pullRequest` and `ticket` only. */
const SUBJECTS = ["fleetJob", "ciRun", "pullRequest", "ticket", "session", "fleetLease", "fleet", "fleetBoxes", "file"] as const;

/** The longest ask a `session` item may write. */
export const MAX_ASK_CHARS = 1000;
/** The longest lease name (a holder or a label) a `fleetLease` item may write. */
export const MAX_LEASE_NAME_CHARS = 200;
const UNTIL_VALUES: Readonly<Record<string, readonly string[]>> = { pullRequest: ["merged", "reviewed"], ticket: ["done", "opened", "merged"] };

/** The longest job or artifact name a `ciRun` item may write. */
export const MAX_CI_NAME_CHARS = 300;

/** A fleet job ID: it starts with a letter or digit, so it can never be read as an option of the program it is handed to. */
const FLEET_JOB = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * Whether a string is a fleet job ID: the one place that decides it, for the parse and again before the ID is handed to the `fleet` program.
 * @param id the text to check
 */
export const isFleetJobId = (id: string): boolean => FLEET_JOB.test(id);
const CI_RUN = /^([\w.-]+\/[\w.-]+)#([1-9][0-9]{0,14})$/;
/** A GitHub pull request's address. */
export const PULL_REQUEST_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9][0-9]*(?:[/?#]\S*)?$/;
/** A path in a repository, as the card and the wake prompt name it. */
const REPOSITORY_PATH = /^[\w.-]+:[^\n\r]*$/;
const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$/;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** The longest string a refusal quotes back. */
const QUOTED_CHARS = 80;

/**
 * The items a `working` outcome's `waitingOn` declares, in the order written with a repeat dropped, or why the value is not a declared wait: it must be a list of 1 to {@link MAX_WAITS} items, each with exactly one of `fleetJob`,
 * `ciRun`, `pullRequest`, `ticket`, `session`, `fleetLease`, `fleet`, `fleetBoxes` and `file`, and `until` on `pullRequest` and `ticket` only. A string `waitingOn` is not a declared wait (it names background work the worker's own shell holds), so the caller never hands one here. PURE.
 * @param value the `waitingOn` value the outcome wrote
 */
export function parseWaits(value: unknown): readonly Wait[] | string {
  if (!Array.isArray(value)) return `waitingOn needs a list of events to wait on, you wrote ${wrote(value)}`;
  if (value.length === 0) return "waitingOn needs at least one event, you wrote an empty list";
  if (value.length > MAX_WAITS) return `waitingOn takes up to ${MAX_WAITS} events, you wrote ${value.length}`;
  const items = value.map((item, index) => itemOf(item, `waitingOn[${index}]`));
  const refusal = items.find((item): item is string => typeof item === "string");
  if (refusal !== undefined) return refusal;
  const waits = items.filter((item): item is Wait => typeof item !== "string");
  const once = onePerTicket(new Map(waits.map((wait): [string, Wait] => [waitKey(wait), wait])).values().toArray());
  return once.filter(isBoxWait).length > 1 ? "waitingOn takes one fleetBoxes item: ask for every box in it, or two items could be given the same box" : once;
}

/** The ends of a ticket wait, the one that lasts longest first: of two waits on one ticket, the board keeps the first of these. */
const TICKET_UNTILS: readonly TicketUntil[] = ["done", "merged", "opened"];

/** Where the end `until` of a ticket wait stands in {@link TICKET_UNTILS}: the lower, the longer it lasts. PURE. */
const rankOf = ({ until }: TicketWait): number => TICKET_UNTILS.indexOf(until);

/** `waits` with one item for each ticket (HEY-557): a ticket named twice keeps the wait that {@link TICKET_UNTILS} lists first. PURE. */
function onePerTicket(waits: readonly Wait[]): readonly Wait[] {
  const kept = new Map<string, TicketWait>();
  const tickets = waits.filter((item) => item.kind === "ticket");
  for (const wait of tickets) {
    const held = kept.get(wait.key.toUpperCase());
    if (held === undefined || rankOf(wait) < rankOf(held)) kept.set(wait.key.toUpperCase(), wait);
  }
  return waits.filter((wait) => wait.kind !== "ticket" || kept.get(wait.key.toUpperCase()) === wait);
}

const isBoxWait = (wait: Wait): boolean => wait.kind === "fleetFree" && wait.boxes !== undefined;

/**
 * What a value is, as a refusal names it.
 * @param value the value to name
 */
function wrote(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length === 0 ? "an empty list" : "a list";
  if (typeof value === "string") return value.trim() === "" ? "an empty string" : JSON.stringify(value.length > QUOTED_CHARS ? `${value.slice(0, QUOTED_CHARS)}...` : value);
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

/**
 * One declared item as a {@link Wait}, or why it is not one.
 * @param item the declared item, as the outcome wrote it
 * @param at where the item sits in the declaration, such as `waitingOn[0]`, for a refusal
 */
function itemOf(item: unknown, at: string): Wait | string {
  if (!isObject(item)) return `${at} needs an object with one of ${SUBJECTS.join(", ")}, you wrote ${wrote(item)}`;
  const subject = subjectKeyOf(item, at);
  if (!(SUBJECTS as readonly string[]).includes(subject)) return subject;
  const value = item[subject];
  if (subject === "fleetBoxes") return boxWaitOf(value, at);
  if (typeof value !== "string") return `${at} ${subject} needs a string, you wrote ${wrote(value)}`;
  const until = item.until;
  if (Object.hasOwn(UNTIL_VALUES, subject) && !hasKnownUntil(until, UNTIL_VALUES[subject])) return `${at} ${subject} needs until: one of ${UNTIL_VALUES[subject].join(" or ")}, you wrote ${wrote(until)}`;
  const wait = waitOf({ subject, value, until, at });
  return typeof wait === "string" ? wait : withExtraKeys(wait, item, at);
}

/**
 * The box wait a `fleetBoxes` value names: a whole number of boxes from 1, or a list of box names, or why it is neither.
 * @param value the value written for `fleetBoxes`
 * @param at where the item sits in the declaration, for a refusal
 */
function boxWaitOf(value: unknown, at: string): Wait | string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 1) return { kind: "fleetFree", boxes: value };
  if (!Array.isArray(value) || value.length === 0) return `${at} fleetBoxes needs a whole number of boxes from 1, or a list of box names, you wrote ${typeof value === "number" ? value : wrote(value)}`;
  const names = value.map((name: unknown) => (typeof name === "string" ? name.trim() : ""));
  if (names.some((name) => name === "" || name.length > MAX_LEASE_NAME_CHARS)) return `${at} fleetBoxes needs box names of 1 to ${MAX_LEASE_NAME_CHARS} characters`;
  return new Set(names).size === names.length ? { kind: "fleetFree", boxes: names } : `${at} fleetBoxes names a box more than once`;
}

/**
 * Whether `until` is one of the values `values` accepts, written as a string. PURE.
 * @param until the value written for `until`, as it was read
 * @param values the values the subject accepts
 * @returns whether `until` is one the subject accepts
 */
function hasKnownUntil(until: unknown, values: readonly string[]): boolean {
  return typeof until === "string" && values.includes(until);
}

/**
 * A subject's wait with what its item's other keys add to it.
 * @param wait the event the subject names
 * @param item the declared item
 * @param at where the item sits in the declaration, for a refusal
 * @returns the wait, or why a key's value is not one
 */
function withExtraKeys(wait: Wait, item: Record<string, unknown>, at: string): Wait | string {
  if (wait.kind === "ciRun") return narrowedRun(wait, item, at);
  return wait.kind === "session" ? sessionExtras(wait, item, at) : wait;
}

/**
 * A `session` wait with what its item's `escalation` and `holdsMerge` add to it; `holdsMerge: true` is the default and adds nothing.
 * @param wait the session wait
 * @param item the declared item
 * @param at where the item sits in the declaration, for a refusal
 */
function sessionExtras(wait: SessionWait, item: Record<string, unknown>, at: string): Wait | string {
  const { escalation, holdsMerge } = item;
  if (holdsMerge !== undefined && typeof holdsMerge !== "boolean") return `${at} session holdsMerge needs true or false, you wrote ${wrote(holdsMerge)}`;
  const marked: SessionWait = holdsMerge === false ? { ...wait, holdsMerge } : wait;
  return escalation === undefined ? marked : sessionEscalation(marked, escalation, at);
}

/**
 * A `session` wait with the escalation id it names, as written: a string. Whether it is on the list is the Stop hook's to say, as it is for a `needs-human`.
 * @param wait the session wait the escalation belongs to
 * @param escalation the escalation the item wrote
 * @param at where the item sits in the declaration, for a refusal
 */
function sessionEscalation(wait: SessionWait, escalation: unknown, at: string): Wait | string {
  return typeof escalation === "string" && escalation.trim() !== "" ? { ...wait, escalation: escalation.trim() } : `${at} session escalation needs the id of an item of the escalation list, a string, you wrote ${wrote(escalation)}`;
}

/**
 * A `ciRun` wait narrowed to the one `job` or `artifact` its item names (HEY-264), or as it is when it names neither, or why the name is not one.
 * @param wait the whole-run wait
 * @param item the declared item
 * @param at where the item sits in the declaration, for a refusal
 * @returns the wait, or the refusal
 */
function narrowedRun(wait: CiRunWait, item: Record<string, unknown>, at: string): Wait | string {
  const [part, more] = (["job", "artifact"] as const).filter((name) => item[name] !== undefined);
  if (part === undefined) return wait;
  if (more !== undefined) return `${at} ciRun takes a job or an artifact, not both`;
  const name = typeof item[part] === "string" ? item[part].trim() : "";
  if (name === "") return `${at} ciRun ${part} needs a name, you wrote ${wrote(item[part])}`;
  return name.length > MAX_CI_NAME_CHARS ? `${at} ciRun ${part} takes a name of up to ${MAX_CI_NAME_CHARS} characters, you wrote ${name.length}` : { ...wait, [part]: name };
}

/** The keys a subject takes besides itself. */
const EXTRA_KEYS: Readonly<Record<string, readonly string[]>> = { pullRequest: ["until"], ticket: ["until"], session: ["escalation", "holdsMerge"], ciRun: ["job", "artifact"] };

/**
 * The subject key an item names (exactly one of {@link SUBJECTS}, and no key it does not take), or why it names none.
 * @param item the declared item
 * @param at where the item sits in the declaration, for a refusal
 */
function subjectKeyOf(item: Record<string, unknown>, at: string): string {
  const subjects = SUBJECTS.filter((name) => Object.hasOwn(item, name));
  if (subjects.length !== 1) return `${at} needs exactly one of ${SUBJECTS.join(", ")}, you wrote ${subjects.length === 0 ? `${Object.keys(item).join(", ") || "no keys"}` : subjects.join(" and ")}`;
  const subject = subjects[0];
  const allowed: ReadonlySet<string> = new Set([subject, ...(EXTRA_KEYS[subject] ?? [])]);
  const extra = Object.keys(item).filter((name) => !allowed.has(name));
  return extra.length === 0 ? subject : `${at} (${subject}) has ${extra.join(", ")}, which it does not take${Object.hasOwn(UNTIL_VALUES, subject) ? "" :"; until goes only with pullRequest and ticket"}`;
}

/**
 * The event a subject's value names, once its `until` (if it takes one) has been checked, or why the value is not one.
 * @param read the subject the item names, its value and `until`, and where the item sits in the declaration
 */
function waitOf(read: ItemRead): Wait | string {
  return WAIT_READERS[read.subject](read);
}

/** The reading of each subject's value, by the subject's key. */
const WAIT_READERS: Readonly<Record<string, WaitParser>> = {
  fleetJob: fleetJobOf,
  ciRun: ciRunOf,
  pullRequest: pullRequestOf,
  fleetLease: (read) => leaseWaitOf("fleetLease", read.value, read.at),
  fleet: (read) => leaseWaitOf("fleet", read.value, read.at),
  session: sessionOf,
  ticket: ticketOf,
  file: fileOf,
};

function fileOf(read: ItemRead): Wait | string {
  const path = read.value.trim();
  return REPOSITORY_PATH.test(path) && path.length <= MAX_CI_NAME_CHARS ? { kind: "file", path } : `${read.at} file needs <repo>:<path>, you wrote ${wrote(read.value)}`;
}

function fleetJobOf(read: ItemRead): Wait | string {
  return isFleetJobId(read.value) ? { kind: "fleetJob", id: read.value } : `${read.at} fleetJob needs a job ID of letters, digits, dots, dashes and underscores (up to 64), you wrote ${wrote(read.value)}`;
}

function ciRunOf(read: ItemRead): Wait | string {
  const match = CI_RUN.exec(read.value);
  return match === null ? `${read.at} ciRun needs <owner>/<repo>#<run id>, you wrote ${wrote(read.value)}` : { kind: "ciRun", repository: match[1], runId: Number(match[2]) };
}

function pullRequestOf(read: ItemRead): Wait | string {
  return PULL_REQUEST_URL.test(read.value) ? { kind: "pullRequest", url: read.value, until: read.until as "merged" | "reviewed" } : `${read.at} pullRequest needs a GitHub pull request address, you wrote ${wrote(read.value)}`;
}

function sessionOf(read: ItemRead): Wait | string {
  const ask = read.value.trim();
  if (ask === "") return `${read.at} session needs the exact ask for the person's session, you wrote ${wrote(read.value)}`;
  return ask.length > MAX_ASK_CHARS ? `${read.at} session takes an ask of up to ${MAX_ASK_CHARS} characters, you wrote ${ask.length}` : { kind: "session", ask };
}

function ticketOf(read: ItemRead): Wait | string {
  return TICKET_KEY.test(read.value) ? { kind: "ticket", key: read.value, until: read.until as TicketUntil } : `${read.at} ticket needs a ticket key such as A11-1, you wrote ${wrote(read.value)}`;
}

/**
 * The lease item a `fleetLease` name or a `fleet` value names, or why it is not one.
 * @param subject `fleetLease` or `fleet`
 * @param value the string written for it
 * @param at where the item sits in the declaration, for a refusal
 * @returns the item, or the refusal
 */
function leaseWaitOf(subject: string, value: string, at: string): Wait | string {
  if (subject === "fleet") return value === "free" ? { kind: "fleetFree" } : `${at} fleet needs "free", you wrote ${wrote(value)}`;
  const name = value.trim();
  if (name === "") return `${at} fleetLease needs the holder or the label of a lease, such as A11-794, you wrote ${wrote(value)}`;
  return name.length > MAX_LEASE_NAME_CHARS ? `${at} fleetLease takes a name of up to ${MAX_LEASE_NAME_CHARS} characters, you wrote ${name.length}` : { kind: "fleetLease", name };
}

/** An ISO time written the way a worker writes one: a date, a `T`, a time and a zone or none. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/** The deadline a `working` outcome's `until` names, in epoch milliseconds, or why it is not a time the board can read. A time with no zone is UTC, as the board's own are. PURE.
 * @param value the `until` the outcome wrote
 */
export function parseUntil(value: unknown): number | string {
  if (typeof value !== "string" || !ISO_TIME.test(value)) return `until needs an ISO time such as 2026-10-25T12:00:00Z, you wrote ${wrote(value)}`;
  const at = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`);
  return Number.isFinite(at) && isRealDay(value) ? at : `until needs an ISO time such as 2026-10-25T12:00:00Z, you wrote ${wrote(value)}`;
}

/**
 * Whether the date a time starts with is a day that exists: the date parser rolls 31 February over to 3 March, and a typo would then move the deadline by days.
 * @param time an ISO time, whose date comes first
 */
function isRealDay(time: string): boolean {
  const [year, month, day] = time.slice(0, "YYYY-MM-DD".length).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
