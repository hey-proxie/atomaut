// @ts-check
import { ownerOf, RUNNER_PREFIX } from "../done-when.ts";
import { escalationItem } from "../escalation.ts";
import { isBoardMoved, isMovedLine } from "../after-merge-move.ts";
import type { AfterMergeLine } from "../board-view/view-types-and-filters.ts";
import { windowEnd, type ObserveSpec, type Watch } from "./observe.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** Who runs a check: the board, which watches for what the check names; an agent, in a verifier run after release; or a person, under Needs you, for an item of the escalation list. */
export type Runner = "board" | "agent" | "person";
/** A runner as a record on disk may hold it: `session` is no runner any more, since the person's session may read results as anyone can, and a record written before keeps it until the migration rewrites the record. */
export type RecordedRunner = Runner | "session";
/** Who closed a check: the board, a verifier run, a person on the ticket board, or, on an older record, the person's session. */
export type Closer = RecordedRunner;
export type CheckResult = "passed" | "failed" | "superseded";

const RUNNER_PHRASE: Readonly<Record<RecordedRunner, string>> = { board: "run by the board", agent: "run by an agent", person: "run by the person", session: "run by the session (retired)" };
/**
 * The words a row says for a check whose line names no one: who its `runner` is. PURE.
 * @param runner the check's runner
 */
export const runnerPhrase = (runner: RecordedRunner): string => RUNNER_PHRASE[runner];

/**
 * The owner a row may print: `owner` unless it is absent or the word "Runner", which older records hold for a `Runner: agent.` line and which names nobody. Null when it names no one. PURE.
 * @param owner the owner the line names, or null when it names none
 */
export const namedOwner = (owner: string | null | undefined): string | null => (owner === null || owner === undefined || owner === RUNNER_PREFIX ? null : owner);

export type CheckState = "open" | CheckResult;

export type CheckRecord = Readonly<{
  id: string;
  key: string;
  url: string | null;
  line: string;
  /** Who the line names to run it, read by `ownerOf` when the record was made; null when it names no one. */
  owner: string | null;
  runner: RecordedRunner;
  /** Why no verifier run holds an open `agent` check, as the last sweep found it (HEY-25): no place is free, or its change is not installed. Absent while a run holds it, or while it waits on something its own fields say. */
  waitingFor?: "run" | "release";
  /** The escalation item (A11-257) a person check is on, as the plan's `## After-merge checks` section names it. */
  escalation?: string;
  /** What the board watches for to pass or fail the check by itself, as the plan names it (`observe.ts`): the spec, when the board began to watch, and what it had read since. */
  observe?: Watch;
  /** What would close the check, in one line, as the plan says; not the evidence it was closed with, which is `result`. */
  evidence?: string;
  /** Why the board handed its own check to a verifier run (A11-302): its window closed without it seeing what the check names, or it could not read the source. Absent for a check that was an agent's from the plan. */
  handedOff?: string;
  /** The verifier run that checks an `agent` check (A11-302): the writer run's id once it is queued, and how many runs have been queued for it. */
  verifier?: Readonly<{ run: string | null; tries: number }>;
  /** How long after its release the check may first be run (A11-361), in milliseconds: the plan's `Window:` for an `agent` check. Absent when the plan gave none, and the line's own words are read instead (`window.ts`). */
  windowMs?: number;
  /** When the check is due (A11-361): its delay after the change was first read as installed. Until then it is shown as due and given to no verifier run. Absent while the change is not installed, or when the check has no delay. Also set when a verifier run said to read the check again (HEY-220). */
  dueAt?: number;
  /** How many times a verifier run said to read the check again, and why the last did (HEY-220). Absent until one does. */
  readAgain?: Readonly<{ times: number; why: string }>;
  /** What a verifier run said this host lacks (A11-361): the capability, in the run's words, a check that cannot run here parks on. It stays open, fails nothing and files no ticket of its own: one ticket is filed for each capability (`request`, the writer run, or null for none), and a runner that has it takes the check (`routedTo`). */
  needs?: Readonly<{ capability: string; why: string; request?: string | null; routedTo?: string }>;
  /** How many migration passes (A11-302) have been queued for a check still on the retired runner: after two, the board gives it to an agent. */
  migrating?: Readonly<{ tries: number }>;
  /** What the one-time migration (A11-302) did to the record: the runner it was read as, and when. */
  migrated?: Readonly<{ from: RecordedRunner | "unnamed"; at: number }>;
  /** When the check was listed: its run's finish, or the sweep that copied it when the run has none. */
  listedAt: number;
  /** When the check was shown to the person: the first sweep that listed it under Needs you. A record written before A11-302 may hold the time the session's queue listed it. Absent while it has not been shown. */
  sentAt?: number;
  /** When a Needs-you check fell overdue, once (7 days after it was shown). Absent while it is not overdue. */
  overdueAt?: number;
  state: CheckState;
  /** The one line of evidence a pass or a fail was closed with, or the reason a check was superseded. */
  result?: string;
  closedBy?: Closer;
  closedAt?: number;
  /** True once the close is posted on the ticket, or while it is being posted; false when the tracker cannot post it. Absent while it is still to be posted. */
  posted?: boolean;
  /** A failed check's follow-up, once decided: the writer request it was filed by, or null when none is filed. Absent while it is undecided. */
  followUp?: string | null;
}>;

/** What `after-merge-checks.json` holds: each check by its id. */
export type ChecksFile = Readonly<{ checks: Readonly<Record<string, CheckRecord>> }>;

export const emptyChecks = (): ChecksFile => ({ checks: {} });

/** The longest line of evidence a check is closed with. */
export const EVIDENCE_CHARS = 300;
/** How long a closed check is kept once its run no longer lists it, so a repeated close is answered from it. */
export const CLOSED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * A check's id: its ticket and its 1-based place in the run's After-merge list, or a place past every one taken when an earlier run's check holds that one. PURE.
 * @param key the ticket key
 * @param place the 1-based place of the line in the run's list
 */
export const checkIdOf = (key: string, place: number): string => `${key}#${place}`;

/** Whether an owner names a session or a host the session works on ("Chairman session", "On the agents host"). Such an owner runs nothing any more (A11-302): a line that names one is given a runner by the plan. */
export const SESSION_OWNER = /\bsession\b|^On\s/i;

/**
 * Who runs a line no plan names a runner for: an agent. A verifier run reads the line and does what it says, or closes it superseded with its reason; the person's session is no runner (A11-302), and a `person` runner needs an item of
 * the escalation list, which only a plan names.
 */
export const UNPLANNED_RUNNER: Runner = "agent";

/** Whether an owner names the person themself. */
const PERSON_OWNER = /^(?:the\s+)?(?:chairman|person)$/i;

/**
 * Whether a line with this owner must be given its runner by the plan: it names nobody, a session or a host the session works on, or the person, so an older check waited on the session or the person. Any other named role
 * ("The release manager") runs as an agent unless the plan says otherwise. PURE.
 * @param owner the owner the line names, or null when it names none
 */
export const needsPlannedRunner = (owner: string | null): boolean => owner === null || SESSION_OWNER.test(owner) || PERSON_OWNER.test(owner);

/** A run as the seeding reads it: its ticket, when it finished, and the After-merge lines the board listed for it. */
export type ListedRun = Readonly<{ ticket: Readonly<{ key: string; url?: string | null }>; finishedAt?: number; afterMerge?: readonly AfterMergeLine[] }>;

/**
 * Each line a run listed, with the id of the check it is.
 * @param run the run that listed the lines
 */
const listedLines = (run: ListedRun) => (run.afterMerge ?? []).map(({ line }, index) => ({ id: checkIdOf(run.ticket.key, index + 1), line }));

/** One After-merge line as a plan's `## After-merge checks` section names it (`plan-section.ts`): the line quoted, who runs it, the escalation item of a person's, what the board watches for, and what would close it. */
export type PlannedCheck = Readonly<{ line: string; runner: Runner; escalation?: string; observe?: ObserveSpec; evidence: string; window?: number }>;

/**
 * A line as it is compared: a backslash before a quote or a backtick is dropped, typographic double quotes, straight double quotes and backticks are removed, typographic single quotes become `'`, and each run of white space
 * is one space. A ticket line with inner quotes or backticks, and a plan's copy of it in any of those spellings, are therefore the same line. A record keeps the words as written; only the comparison is normalised. PURE.
 * @param text the line as the run or the plan writes it
 */
export const lineKey = (text: string): string => text.replace(/\\(["`])/g, "$1").replace(/[\u201C\u201D\u201E"`]/g, "").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();

/**
 * Whether the After-merge `line` is the Before-merge `quoted` line as the board moved it, compared by {@link lineKey} so a copy with other quotes still names it. PURE.
 * @param line the After-merge line
 * @param quoted the Before-merge line the plan quotes
 */
const movedLoosely = (line: string, quoted: string): boolean => isBoardMoved(line) && lineKey(line).startsWith(`${lineKey(quoted).replace(/\.$/, "")}. `);

/**
 * Whether a plan's `quoted` line names the After-merge `line`: it is the line, in the spelling {@link lineKey} compares, or the Before-merge line the board moved to it. PURE.
 * @param quoted the line the plan quotes
 * @param line the After-merge line
 */
export const namesLine = (quoted: string, line: string): boolean => lineKey(quoted) === lineKey(line) || isMovedLine(line, quoted) || movedLoosely(line, quoted);

/**
 * The plan's word on a listed line: the last bullet that names it. Undefined for a line the plan does not name. PURE.
 * @param line the listed line
 * @param planned the planned checks of the ticket
 */
const plannedFor = (line: string, planned: readonly PlannedCheck[]): PlannedCheck | undefined => planned.findLast((check) => namesLine(check.line, line));

/**
 * What a planned line gives its record: the plan's runner, its escalation item, what the board watches for from `now`, and what would close it. PURE.
 * @param planned the plan's word on the line
 * @param planned.runner the runner the plan names
 * @param planned.escalation the escalation item of a person's check, when the plan names one
 * @param planned.observe what the board watches for, when the plan names it
 * @param planned.evidence what would close the check
 * @param planned.window how long after release the check may first run, in milliseconds
 * @param now the time the board starts to watch
 */
const plannedFields = ({ runner, escalation, observe, evidence, window }: PlannedCheck, now: number): Pick<CheckRecord, "runner" | "escalation" | "observe" | "evidence" | "windowMs"> =>
  ({ runner, ...(escalation === undefined ? {} : { escalation }), ...(observe === undefined ? {} : { observe: { spec: observe, from: now } }), evidence, ...(window === undefined ? {} : { windowMs: window }) });

/**
 * Whether the check `existing` was closed before `run` finished, so its record is an earlier run's and not this run's line. PURE.
 * @param existing the check on record
 * @param run the run that lists the line
 */
const closedBeforeRun = (existing: CheckRecord, run: ListedRun): boolean => existing.closedAt !== undefined && run.finishedAt !== undefined && run.finishedAt > existing.closedAt;

/**
 * The record in `file` of each line `run` lists, in the run's order, or null while one of them has none of this run's: it is not copied yet. PURE.
 * @param file the checks on record
 * @param run the run whose lines are read
 */
export function recordsOfListed(file: ChecksFile, run: ListedRun): CheckRecord[] | null {
  const records = listedLines(run).map((listed) => file.checks[idOfListed(file.checks, run, listed)]);
  return records.every((record) => record !== undefined && !closedBeforeRun(record, run)) ? records : null;
}

/**
 * Whether a run lists its line anew over the check `existing`: the ticket was run again and merged after the check was closed, and that close is posted (or cannot be), so the new run's line is a new check and
 * the old close is not lost. PURE.
 * @param existing the check on record
 * @param run the run that lists the line
 */
const listsAnew = (existing: CheckRecord, run: ListedRun): boolean => existing.posted !== undefined && closedBeforeRun(existing, run);

/** A line as a run listed it, at the id of its place in the run's list. */
type ListedLine = ReturnType<typeof listedLines>[number];

const placeOf = (id: string): number => Number(id.slice(id.lastIndexOf("#") + 1));

/**
 * The id of the check in `checks` that stands for the `line` `run` lists at the place `id` names: `id`, unless a check of another line holds that place and is not replaced by this run. An earlier run's check is never written over while it
 * is open, so the line is then the ticket's check that holds it, or a new one past every place taken. PURE.
 * @param checks the checks on record, by id
 * @param run the run that lists the line
 * @param given the listed line
 * @param given.id the id of the place the run lists the line at
 * @param given.line the line as the run lists it
 */
function idOfListed(checks: ChecksFile["checks"], run: ListedRun, { id, line }: ListedLine): string {
  const there = checks[id];
  if (there === undefined || lineKey(there.line) === lineKey(line)) return id;
  const own = Object.values(checks).filter((check) => check.key === run.ticket.key);
  const held = own.find((check) => lineKey(check.line) === lineKey(line) && !closedBeforeRun(check, run));
  if (held !== undefined) return held.id;
  if (listsAnew(there, run)) return id;
  return checkIdOf(run.ticket.key, Math.max((run.afterMerge ?? []).length, ...own.map((check) => placeOf(check.id))) + 1);
}

/**
 * The ids of every check in `file` that the `runs` list, and of every place they list one at, so an earlier run's check there is not copied over once pruned. PURE.
 * @param file the checks on record
 * @param runs the runs whose lines are read
 */
export const listedIds = (file: ChecksFile, runs: readonly ListedRun[]): Set<string> =>
  new Set(runs.flatMap((run) => listedLines(run).flatMap((listed) => [listed.id, idOfListed(file.checks, run, listed)])));

/**
 * The tickets whose runs list a line {@link seedChecks} would copy: the ones whose plans it needs. PURE.
 * @param file the checks on record
 * @param runs the runs whose lines are read
 */
export const ticketsToSeed = (file: ChecksFile, runs: readonly ListedRun[]): Set<string> =>
  new Set(runs.filter((run) => listedLines(run).some((listed) => isUnseeded(file.checks, run, listed))).map((run) => run.ticket.key));

/**
 * Whether a seeding copies the line `run` lists at `listed`: `checks` holds no check for it, or only one closed and posted before this run finished. PURE.
 * @param checks the checks on record, by id
 * @param run the run that lists the line
 * @param listed the listed line
 */
function isUnseeded(checks: ChecksFile["checks"], run: ListedRun, listed: ListedLine): boolean {
  const held = checks[idOfListed(checks, run, listed)];
  return held === undefined || listsAnew(held, run);
}

/**
 * Copy every listed After-merge line that has no record yet into one, open, and every line of a run that merged again after its check was closed. Its owner is read again from the line, since an older run record
 * holds the owner its old reader gave. A line its ticket's plan names (`planned`, by ticket) takes the plan's runner, escalation item, watch and evidence; any other line runs as its owner says. Returns
 * `file` itself when nothing is new. PURE.
 * A check outlives its run: a listed line is copied once into a record of its own, which stays open until its runner closes it with one line of evidence.
 * @param file the checks on record
 * @param runs the runs whose listed lines are copied
 * @param now the time of the seeding
 * @param planned the planned checks of each ticket, by ticket key
 */
export function seedChecks(file: ChecksFile, runs: readonly ListedRun[], now: number, planned: ReadonlyMap<string, readonly PlannedCheck[]> = new Map()): ChecksFile {
  const checks: Record<string, CheckRecord> = { ...file.checks };
  let added = 0;
  for (const run of runs) {
    for (const listed of listedLines(run).filter((each) => isUnseeded(checks, run, each))) {
      const id = idOfListed(checks, run, listed);
      checks[id] = recordOf({ id, line: listed.line }, run, { now, planned });
      added += 1;
    }
  }
  return added === 0 ? file : { checks };
}

/**
 * The open record `id` that a seeding at `now` makes of the `line` `run` lists, with what its ticket's plan in `planned` says of it. PURE.
 * @param given the listed line
 * @param given.id the id of the check
 * @param given.line the line as the run lists it
 * @param run the run that lists the line
 * @param options the seeding's time and plans
 * @param options.now the time of the seeding
 * @param options.planned the planned checks of each ticket, by ticket key
 */
function recordOf({ id, line }: ListedLine, run: ListedRun, { now, planned }: Readonly<{ now: number; planned: ReadonlyMap<string, readonly PlannedCheck[]> }>): CheckRecord {
  const plan = plannedFor(line, planned.get(run.ticket.key) ?? []);
  return { id, key: run.ticket.key, url: run.ticket.url ?? null, line, owner: ownerOf(line), runner: UNPLANNED_RUNNER, ...(plan === undefined ? {} : plannedFields(plan, now)), listedAt: run.finishedAt ?? now, state: "open" };
}

/**
 * Drop the checks closed more than {@link CLOSED_KEPT_MS} ago that no run lists any more: one a run still lists would be copied again, open. Returns `file` itself when none goes. PURE.
 * @param file the checks on record
 * @param now the time of the pruning
 * @param listed the ids that a run still lists
 */
export function pruneChecks(file: ChecksFile, now: number, listed: ReadonlySet<string>): ChecksFile {
  const kept = Object.values(file.checks).filter((check) => check.closedAt === undefined || now - check.closedAt <= CLOSED_KEPT_MS || listed.has(check.id));
  return kept.length === Object.keys(file.checks).length ? file : { checks: Object.fromEntries(kept.map((check) => [check.id, check])) };
}

/** A close a runner asks for: the result, its one line of evidence (or the reason, when superseded), and who closes it. */
export type CloseRequest = Readonly<{ result: CheckResult; evidence: string; by: Runner }>;

/** What a close or a follow-up comes to: the file with the check changed, or a refusal with the HTTP status it is answered with. */
export type Transition = Readonly<{ ok: true; file: ChecksFile; check: CheckRecord }> | Readonly<{ ok: false; status: 400 | 404 | 409; error: string }>;

const refused = (status: 400 | 404 | 409, error: string): Transition => ({ ok: false, status, error });

/** The words of who closed a check, as the ticket's comment and a refusal say them. */
const CLOSER_WORDS: Readonly<Record<Closer, string>> = { board: "the board", agent: "a verifier run", session: "the person's session", person: "a person" };

/**
 * Close an open check with its result and evidence. A check closed already is refused (409), naming how it closed, and so is a check the file does not hold (404). PURE.
 * @param file the checks on record
 * @param id the id of the check
 * @param request the close the runner asks for
 * @param request.result the result the check closes with
 * @param request.evidence the one line of evidence, or the reason when superseded
 * @param request.by who closes the check
 * @param now the time of the close
 */
export function closeCheck(file: ChecksFile, id: string, { result, evidence, by }: CloseRequest, now: number): Transition {
  const check = file.checks[id];
  if (check === undefined) return refused(404, `no After-merge check ${id}`);
  if (check.state !== "open") return refused(409, `${id} is already ${check.state}, closed by ${CLOSER_WORDS[check.closedBy ?? "person"]}: ${check.result ?? ""}`);
  const refusal = evidenceRefusal(evidence);
  if (refusal !== null) return refused(400, refusal);
  const closed: CheckRecord = { ...check, state: result, result: evidence.trim(), closedBy: by, closedAt: now };
  return { ok: true, file: { checks: { ...file.checks, [id]: closed } }, check: closed };
}

/**
 * Why one line of evidence is refused, or null when it is one line of 1 to {@link EVIDENCE_CHARS} characters. PURE.
 * @param evidence the evidence the runner gives
 */
export function evidenceRefusal(evidence: string): string | null {
  const trimmed = evidence.trim();
  if (trimmed === "") return "evidence must say, in one line, what was seen";
  if (/[\r\n]/.test(trimmed)) return "evidence must be one line";
  return trimmed.length > EVIDENCE_CHARS ? `evidence must be at most ${EVIDENCE_CHARS} characters` : null;
}

/**
 * Record a failed check's follow-up: the writer request it was filed by, or null for none. Only a failed check whose follow-up is undecided takes one. PURE.
 * @param file the checks on record
 * @param id the id of the check
 * @param writer the writer request the follow-up was filed by, or null for none
 */
export function decideFollowUp(file: ChecksFile, id: string, writer: string | null): Transition {
  const check = file.checks[id];
  if (check === undefined) return refused(404, `no After-merge check ${id}`);
  if (check.state !== "failed") return refused(409, `${id} is ${check.state}, and only a failed check has a follow-up`);
  if (check.followUp !== undefined) return refused(409, `${id}'s follow-up is decided already: ${check.followUp === null ? "none" : `writer request ${check.followUp}`}`);
  const decided: CheckRecord = { ...check, followUp: writer };
  return { ok: true, file: { checks: { ...file.checks, [id]: decided } }, check: decided };
}

/**
 * The request a failed check's follow-up is filed with, pre-filled for the New ticket dialog and the session's `POST /api/writer`. PURE.
 * @param check the failed check
 */
export function followUpText(check: Pick<CheckRecord, "key" | "line" | "result">): string {
  return [`Follow-up to ${check.key}: its after-merge check failed.`, "", `The check: ${check.line}`, `What was seen: ${check.result ?? ""}`, "", `Related: ${check.key}.`].join("\n");
}

/**
 * The closed checks whose close is still to be posted on the ticket. PURE.
 * @param file the checks on record
 */
export const unpostedChecks = (file: ChecksFile): CheckRecord[] => Object.values(file.checks).filter((check) => check.state !== "open" && check.posted === undefined);

/**
 * Claim a closed check's post: marked posted when it is still to be posted, so a sweep beside this one leaves it. Returns `file` itself when it is not to be posted (any more). PURE.
 * @param file the checks on record
 * @param id the id of the check
 */
export function claimPost(file: ChecksFile, id: string): ChecksFile {
  const check = file.checks[id];
  return check === undefined || check.state === "open" || check.posted !== undefined ? file : withPosted(file, id, true);
}

/**
 * The file with `id`'s `posted` mark set to `posted`, or removed when it is undefined.
 * @param file the checks on record
 * @param id the id of the check
 * @param posted the mark to set, or undefined to remove it
 */
function withPosted(file: ChecksFile, id: string, posted: boolean | undefined): ChecksFile {
  const check = withoutKeys(file.checks[id], "posted");
  return { checks: { ...file.checks, [id]: posted === undefined ? check : { ...check, posted } } };
}

/**
 * Release a claimed post that failed, so the next sweep tries it again. PURE.
 * @param file the checks on record
 * @param id the id of the check
 */
export const releasePost = (file: ChecksFile, id: string): ChecksFile => (file.checks[id] === undefined ? file : withPosted(file, id, undefined));

/**
 * Mark a closed check's close as one this tracker cannot post: it stays on the board alone. PURE.
 * @param file the checks on record
 * @param id the id of the check
 */
export const markUnpostable = (file: ChecksFile, id: string): ChecksFile => (file.checks[id] === undefined ? file : withPosted(file, id, false));

/**
 * The comment a close is posted on its ticket with: what closed, the evidence (or the reason, for a superseded check), and who closed it. PURE.
 * @param check the closed check
 */
export function closeComment(check: CheckRecord): string {
  const label = check.state === "superseded" ? "Reason" : "Evidence";
  return [`After-merge check ${check.state}: ${check.line}`, `${label}: ${check.result ?? ""}`, `Closed by ${CLOSER_WORDS[check.closedBy ?? "person"]} on the ticket board.`].join("\n");
}



const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * How old a row is, in its largest whole unit: "12 min", "5 h", "3 d". PURE.
 * @param listedAt when the check was listed
 * @param now the time the age is read at
 */
export function ageOf(listedAt: number, now: number): string {
  const ms = Math.max(0, now - listedAt);
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)} d`;
  return ms >= HOUR_MS ? `${Math.floor(ms / HOUR_MS)} h` : `${Math.floor(ms / MINUTE_MS)} min`;
}

/** How long an open check of the org's may stand before the pool bar counts it (A11-302). */
export const ORG_STALE_MS = 3 * DAY_MS;

/**
 * Whether an open check is the org's to settle: any check that does not wait on the person for an item of the escalation list. That includes a record still on the retired `session` runner, and a `person` record naming no
 * item, which the one-time migration rewrites. PURE.
 * @param check a check record, as the file holds it
 */
export const isOrgCheck = (check: CheckRecord): boolean => check.runner !== "person" || escalationItem(check.escalation) === undefined;

/**
 * Whether an open check still has the runner an older record had: the retired `session`, or a `person` that names no item of the escalation list. The one-time migration rewrites it. PURE.
 * @param check a check record, as the file holds it
 */
export const isUnmigrated = (check: CheckRecord): boolean => check.state === "open" && check.migrated === undefined && (check.runner === "session" || (check.runner === "person" && escalationItem(check.escalation) === undefined));

/**
 * When an org check's clock started: its listing, or the migration that gave it a runner, whichever is later. PURE.
 * @param check a check record, as the file holds it
 */
const orgSince = (check: CheckRecord): number => Math.max(check.listedAt, check.migrated?.at ?? 0);

/**
 * Whether `now` is inside a check's window: the board watches it and its window is not closed, or an agent's check is scheduled for a due time that has not come. PURE.
 * @param check a check record, as the file holds it
 * @param now the time it is read at
 */
const insideWindow = (check: CheckRecord, now: number): boolean =>
  (check.observe !== undefined && check.runner === "board" && windowEnd(check.observe) > now) || (check.runner === "agent" && check.dueAt !== undefined && check.dueAt > now);

/**
 * Whether a check cannot run on this host and the ticket for what it lacks is filed: it waits on that ticket, which no sweep can hurry, so the pool bar does not count it stale. PURE.
 * @param check a check record, as the file holds it
 */
const awaitsFiledTicket = (check: CheckRecord): boolean => typeof check.needs?.request === "string";

/**
 * The open org checks older than {@link ORG_STALE_MS} and not inside their watched window, which the pool bar counts. PURE.
 * @param file the checks on record
 * @param now the time the staleness is read at
 */
export const staleOrgChecks = (file: ChecksFile, now: number): CheckRecord[] =>
  Object.values(file.checks).filter((check) => check.state === "open" && isOrgCheck(check) && now - orgSince(check) > ORG_STALE_MS && !insideWindow(check, now) && !awaitsFiledTicket(check));

/**
 * How many org checks are open, and how many of them the pool bar counts as stale. PURE.
 * @param file the checks on record
 * @param now the time the counts are read at
 */
export const orgCounts = (file: ChecksFile, now: number): Readonly<{ open: number; stale: number }> =>
  ({ open: Object.values(file.checks).filter((check) => check.state === "open" && isOrgCheck(check)).length, stale: staleOrgChecks(file, now).length });

/** What stands against "no open check names the chairman's session or no owner, and every open org check is at most 3 days old or inside its week-long window" (A11-302): the ids of the open checks still on the retired runner, and of those past three days and outside their window. */
export type CheckAudit = Readonly<{ ok: boolean; unmigrated: readonly string[]; stale: readonly string[] }>;

/**
 * The audit of a file of checks at `now`. It holds when every open check has a runner of the org's (or the person's, on an item of the list) and none of the org's is overdue. PURE.
 * @param file the checks on record
 * @param now the time of the audit
 */
export function auditChecks(file: ChecksFile, now: number): CheckAudit {
  const unmigrated = Object.values(file.checks).filter(isUnmigrated).map(({ id }) => id);
  const stale = staleOrgChecks(file, now).map(({ id }) => id);
  return { ok: unmigrated.length === 0 && stale.length === 0, unmigrated, stale };
}
