// @ts-check
/**
 * The class-repeat facts: which failure classes have a second occurrence, read from the closed rows and the failure ledger.
 * The gate counts labels, so no model judges membership, and a defect pull request never edits the index.
 * A leaf: it imports no org-health or work-gate name (the signal's name and the order text live there), so both can import it.
 */
import { execFileSync, spawn } from "node:child_process";

import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FAILURE_LEDGER_FILE, parseFailureLedger, repeatsIn } from "./failure-ledger.ts";
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import { decisionLogPathFrom, decisionSwitchesPath, readSwitches } from "../decisions/decision-provider.ts";
import { matchFailureClass, recordLabelOutcome, type ClassMatch, type Incident } from "./class-match.ts";
import { homeHostConfig, stateEntryPath, type HostConfig } from "../host/host-config.ts";
import { processState } from "../routes/triage-provider.ts";
import { HOME_SETTINGS, homeProjectDeclaration } from "../project/project-config.ts";
import type { ClosedClassRowRead, ClosedRowTitled } from "../plugins/contracts/code-host-rows-classes.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";
import { attempt } from "../lib/attempt.ts";

export { CLASS_LABEL_PREFIX, FAILURE_CLASSES_PATH, parseFailureClasses } from "../class-repeat/failure-class-index.ts";
export type { FailureClass } from "../class-repeat/failure-class-index.types.ts";
import { CLASS_LABEL_PREFIX, FAILURE_CLASSES_PATH, parseFailureClasses } from "../class-repeat/failure-class-index.ts";
import type { FailureClass } from "../class-repeat/failure-class-index.types.ts";
export { CLASS_REPEAT_WINDOW_MS, CLASS_ROW_MILESTONE, classRowArgv, classRowBody, fileClassRepeats, groupByClass, guardChangedCommand, newestOccurrence, occurrencesOf } from "../class-repeat/class-row-filing.ts";
export type { ClassGroup, ClassRepeatFact, ClassRow, Filing, LedgerRepeat } from "../class-repeat/class-row-filing.types.ts";
import { CLASS_REPEAT_WINDOW_MS, CLASS_LABEL_DESCRIPTION, fileClassRepeats, firstLine, isClassRowTitle, readRemembered, writeRemembered } from "../class-repeat/class-row-filing.ts";
import type { ClassRow, LedgerRepeat, ClassRepeatFact } from "../class-repeat/class-row-filing.types.ts";

const RECENT_CLOSED_WINDOW = 100;

const CLASS_ROWS_WINDOW = 100;

/**
 * What a caller may inject. EVERY FIELD AFTER `now` IS OPT-IN AND ABSENT MEANS NOT DONE: with none of them the fact is the closed-row fact of #4126 and nothing is read or written beyond it,
 * so a test that reads a fake tracker cannot read the host's ledger or file a row. The live gate asks for all of them through `liveClassRepeatIo`.
 * `ledgerPath` is `failure-ledger` (#4450); `fileRow` runs `row-file` with an argv and returns what it printed, THROWING on a refusal; `statePath` is where a filed class is remembered.
 */
export type ClassRepeatIo = {
  root?: string, read?: (path: string) => string, now?: number,
  ledgerPath?: string, readLedger?: (path: string) => string, fileRow?: (argv: string[]) => string, statePath?: string, session?: string, log?: (line: string) => void,
  /** The labelling of rows nobody classed (#4633). OPT-IN like `fileRow`: absent means the listing is not read and nothing is asked. */
  match?: MatchIo,
};

/**
 * THE FACT FOR THE `class-repeat` SIGNAL (#4126, #4451): the closed rows (`readClosedRowRepeats`), then, when asked, the ledger's repeats beside them, then, when a filer is given, the row
 * each repeating class is filed as (`fileClassRepeats`). NEVER THROWS, as the closed-row read does not: a ledger that cannot be read is `{ unreadable }` inside the fact.
 * @param run runs the code host's listing of rows
 * @param repo the repository whose rows are read
 * @param io what the caller injects; each field after `now` is opt-in
 */
export function readClassRepeat(run: (args: string[]) => string, repo: string, io: ClassRepeatIo = {}): ClassRepeatFact {
  const closed = readClosedRowRepeats(run, repo, io);
  if ("unreadable" in closed) return closed;
  const { now = Date.now(), ledgerPath, readLedger = (path: string) => readFileSync(path, "utf8") } = io;
  const withLedger = ledgerPath === undefined ? closed : { ...closed, ledger: readLedgerRepeats({ ledgerPath, read: readLedger, now, index: closed.index }) };
  const fact = io.fileRow === undefined ? withLedger : { ...withLedger, filings: fileClassRepeats(withLedger, { run, repo, ...io, fileRow: io.fileRow, now }) };
  if (io.match !== undefined) queueUnclassedRows(run, repo, { ...io.match, now, log: io.log });
  return fact;
}

/**
 * THE FACT FOR THE `class-repeat` SIGNAL: the index, then ONE REST CALL on the core pool for the newest-updated closed rows (every tick), then ONE MORE PER
 * CLASS whose newest instance closed inside the window (`CLASS_REPEAT_WINDOW_MS`), to count that class's instances over all time. A class with no
 * recent instance cannot be offered this tick, so it is not listed: `gh` cannot filter a label PREFIX, and listing every class each tick would be one call
 * per class for nothing. NEVER THROWS: a refused call, an unparseable listing or a missing index is `{ unreadable }`, a stated unknown.
 * @param run runs the code host's listing of rows
 * @param repo the repository whose closed rows are read
 * @param io what the caller injects; `root`, `read` and `now` default to the live values
 * @param io.root the project checkout the index is read from
 * @param io.read reads a file's text from a path
 * @param io.now the time the window is measured from, in epoch ms
 */
function readClosedRowRepeats(run: RowsRun, repo: string, { root = HOME_SETTINGS, read = (path) => readFileSync(path, "utf8"), now = Date.now() }: ClassRepeatIo = {}): ClassRepeatFact {
  const text = readIndexText(root, read);
  if ("unreadable" in text) return text;
  const index = parseFailureClasses(text.text);
  if (index === null) return { unreadable: `${FAILURE_CLASSES_PATH} is not a failure-class index (no \`classes\` list of entries with an \`id\`)` };
  return closedRowRepeats({ run, repo, index, now });
}

function readIndexText(root: string, read: (path: string) => string): { text: string } | { unreadable: string } {
  try {
    return { text: read(join(root, FAILURE_CLASSES_PATH)) };
  } catch (err) {
    return { unreadable: `${FAILURE_CLASSES_PATH} could not be read (${firstLine(err)})` };
  }
}

function closedRowRepeats({ run, repo, index, now }: { run: RowsRun; repo: string; index: FailureClass[]; now: number; }): ClassRepeatFact {
  try {
    return repeatsOfClosedRows({ run, repo, index, now });
  } catch (err) {
    return { unreadable: `the closed rows of ${repo} could not be read (${firstLine(err)})` };
  }
}

function repeatsOfClosedRows({ run, repo, index, now }: { run: RowsRun; repo: string; index: FailureClass[]; now: number; }): ClassRepeatFact {
  const recent = listClosed(run, repo, null);
  if (recent === null) return { unreadable: `the closed rows of ${repo} could not be read as a listing` };
  const byNumber = new Map(recent.map((row) => [row.number, row]));
  const inWindow = recent.filter((row) => row.closedAt !== null && now - row.closedAt <= CLASS_REPEAT_WINDOW_MS);
  const known = new Set(index.map((c) => c.id));
  const refused = noteLabelRows({ run, repo, byNumber, ids: new Set(inWindow.flatMap((row) => row.classes).filter((c) => known.has(c))) });
  if (refused !== null) return refused;
  return { index, rows: [...byNumber.values()] };
}

function noteLabelRows({ run, repo, byNumber, ids }: { run: RowsRun; repo: string; byNumber: Map<number, ClassRow>; ids: Set<string> }): { unreadable: string } | null {
  for (const id of ids) {
    const unreadable = noteClassRows({ run, repo, byNumber, id });
    if (unreadable !== null) return unreadable;
  }
  return null;
}

function noteClassRows({ run, repo, byNumber, id }: { run: RowsRun; repo: string; byNumber: Map<number, ClassRow>; id: string }): { unreadable: string } | null {
  const all = listClosed(run, repo, id);
  if (all === null) return { unreadable: `the closed rows labelled ${CLASS_LABEL_PREFIX}${id} could not be read as a listing` };
  for (const row of all) byNumber.set(row.number, row);
  return null;
}

/**
 * @param run runs the code host's listing of rows
 * @param repo the repository whose closed rows are listed
 * @param classId the class to list ALL closed instances of, or `null` for the newest-updated closed rows
 * @returns the closed rows carrying a `class:` label, `null` for an answer that is not a listing
 */
function listClosed(run: RowsRun, repo: string, classId: string | null): ClassRow[] | null {
  const perPage = classId === null ? RECENT_CLOSED_WINDOW : CLASS_ROWS_WINDOW;
  const listed = rows().closedClassRowsOf({ repo, classLabel: classId === null ? null : `${CLASS_LABEL_PREFIX}${classId}`, perPage, run });
  if (listed === null) return null;
  return listed.map(rowOf).filter((row): row is ClassRow => row !== "skip" && row.classes.length > 0);
}

/**
 * ONE CLOSED ROW PER LISTED ROW THAT IS ONE: the code host's listing (`closedClassRowsOf`) holds the closed rows that are not pull requests, and an open row is never an instance -- the class step happens before a
 * row closes (child A), so the count is of what was closed. A row that carries a `class:` label is an instance of that class.
 *
 * A CLASS ROW IS NEVER AN INSTANCE OF ITS OWN CLASS (a11ign/agent-org#570). It is the FIX filed because the class repeated, so counting it when it closes
 * makes the row that answers the alert instance N+1 and, being the newest, the discriminator of the next offer: closing it re-tripped what it answers.
 * `classRowArgv` no longer labels it, but a row is also labelled by the classifier (#4633, which labels any `defect` nobody classed) and by hand, so
 * the title says what it is whatever labels it carries. A genuine occurrence is not touched: it has no such title.
 * @param row @returns {ClassRow | "skip"}
 */
function rowOf(row: ClosedClassRowRead): ClassRow | "skip" {
  if (isClassRowTitle(row.title)) return "skip";
  const classes = row.labels.filter((label) => label.startsWith(CLASS_LABEL_PREFIX)).map((label) => label.slice(CLASS_LABEL_PREFIX.length));
  return { number: row.number, closedAt: row.closedAt, classes };
}

/**
 * THE LEDGER'S REPEATS (#4450): every kind seen with two or more distinct refs, OVER ALL TIME, as a closed-row count is. The ledger is a file the host keeps: an absent file is a ledger with
 * no events (`[]`), and one that is there and cannot be read is `{ unreadable }`, which is never "no repeats".
 * A CLASS'S REFS COUNT FROM ITS `countedSince` (agent-org#1316): a ref recorded before it is the defect the guard has since fixed, so it is no occurrence of the class, and a class
 * with one ref after the guard and one before is no repeat. A ref a class lists in `notOccurrences` (agent-org#1551) is left out of THAT class's entries the same way: the ledger
 * file keeps the line as the record, and a ref listed under one class still counts under another. Read per kind from the index, whose ids are the kinds (`groupByClass` matches a
 * ledger repeat by the same id). A ref holds no tab, so a class and a ref joined by a tab make an unambiguous key (`recordFailure` refuses one).
 * @param given the ledger's path, its reader, the time and the index
 * @param given.ledgerPath the failure ledger's path
 * @param given.read reads the ledger's text from a path
 * @param given.now the current time in epoch ms
 * @param given.index the failure-class index
 */
function readLedgerRepeats({ ledgerPath, read, now, index }: { ledgerPath: string, read: (path: string) => string, now: number, index: FailureClass[] }): LedgerRepeat[] | { unreadable: string } {
  try {
    return ledgerRepeatsOf({ ledgerPath, read, now, index });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    return { unreadable: `the failure ledger ${ledgerPath} could not be read (${firstLine(err)})` };
  }
}

function ledgerRepeatsOf({ ledgerPath, read, now, index }: { ledgerPath: string, read: (path: string) => string, now: number, index: FailureClass[] }): LedgerRepeat[] {
  const countedSince = new Map(index.flatMap((c) => (c.countedSince === undefined ? [] : [[c.id, c.countedSince] as const])));
  const notOccurrence = new Set(index.flatMap((c) => (c.notOccurrences ?? []).map(({ ref }) => `${c.id}\t${ref}`)));
  const entries = parseFailureLedger(read(ledgerPath), ledgerPath)
    .filter((entry) => entry.at <= now && entry.at >= (countedSince.get(entry.classKey) ?? Number.NEGATIVE_INFINITY))
    .filter((entry) => !notOccurrence.has(`${entry.classKey}\t${entry.ref}`));
  return repeatsIn(entries, { windowMs: Number.POSITIVE_INFINITY, now }).map(({ classKey, refs }) => ({
    classKey, refs, newestAt: Math.max(...entries.filter((entry) => entry.classKey === classKey).map((entry) => entry.at)),
  }));
}

/** Where a filed class is remembered between ticks (each tick is a fresh process): `{ [classId]: { row, covers, at } }`. */
const FILED_CLASSES_STATE = "class-repeat-filed.json";

/** Why `row-file` may run from the primary checkout the gate lives in: `launchGate` prints this, so the exception is in the log and not in somebody's memory. */
const LAUNCH_REASON = "class-repeat files the class row from the gate's own checkout (" + homeProjectDeclaration().tracker[0].repo + "#4451)";

/** What the live gate passes `readClassRepeat` to read the ledger and file class rows. Beside it and not defaulted into it: see `ClassRepeatIo`. */
export function liveClassRepeatIo(): ClassRepeatIo {
  return { ledgerPath: stateEntryPath(FAILURE_LEDGER_FILE), fileRow: runRowFile, statePath: stateEntryPath(FILED_CLASSES_STATE), match: liveMatch() };
}

/** `row-file` as a program: the gate runs from the primary checkout, which `row-file` refuses without the printed override. Throws with `row-file`'s own stderr on a refusal.
 * @param argv the arguments for `row-file`, without its program path
 */
export function runRowFile(argv: string[]): string {
  const program = fileURLToPath(new URL("../row-file.ts", import.meta.url));
  return execFileSync(process.execPath, [program, ...argv], { encoding: "utf8", env: { ...process.env, A11Y_POLICY_LAUNCH_REASON: LAUNCH_REASON }, stdio: ["ignore", "pipe", "pipe"] });
}

/** Where the rows already asked about are remembered between ticks: `{ [row]: { at, label, outcome? } }`. */
const ASKED_STATE = "class-match-asked.json";

/** The label that makes a closed row an incident: a defect, as `row-file --kind defect` writes it. */
const DEFECT_LABEL = "defect";

/** At most this many rows are put to the provider in one tick, so a backlog is worked down and never a burst. */
const MAX_ASKED_PER_TICK = 3;

/** A label still on its row this long after the provider applied it is `kept`; one a human took off is `removed` at once. */
const LABEL_KEPT_AFTER_MS = 24 * 60 * 60 * 1000;

const CLASSIFY_FLAG = "--classify-unclassed";

/** What one row is when it is asked about: its number and title, never its body. */
export type UnclassedRow = { number: number, title: string };

type Asked = Record<string, { at: number, label: string | null, outcome?: "kept" | "removed" }>;

export type MatchIo = { statePath: string, ask: (repo: string, rows: UnclassedRow[]) => void, outcome: (row: number, kept: boolean) => void };

type MatchTick = MatchIo & { now: number, log?: (line: string) => void };

const decisionIdOf = (row: number): string => `row-${row}`;

type ListedRow = ClosedRowTitled;

/**
 * THE TICK'S HALF: settle the outcomes of labels already applied, then take the newest closed `defect` rows with no `class:` label that were never asked about, remember them, and hand them to
 * `ask`. NEVER THROWS: a refused listing is logged and the next tick tries again, nothing remembered. Without a readable memory nothing is asked, since a row could not be told from a new one.
 * The second-occurrence rule counts only `class:` labels, so this is what puts a defect nobody labelled into the count.
 * The gate's tick is synchronous and the provider is not, so each row is remembered before anything is asked, and is asked once whatever came of it.
 * @param run runs the `gh` calls
 * @param repo the repository whose rows are listed
 * @param tick the match io, the clock and the log
 */
function queueUnclassedRows(run: RowsRun, repo: string, tick: MatchTick): void {
  const log = tick.log ?? ((line: string) => process.stderr.write(line));
  const queued = attempt(() => askForUnclassedRows({ run, repo, tick, log }));
  if (!queued.ok) log(`class-repeat: matching incidents to a class failed (${firstLine(queued.error)}); the next tick tries again (#4633)\n`);
}

function askForUnclassedRows({ run, repo, tick, log }: { run: RowsRun; repo: string; tick: MatchTick; log: (line: string) => void; }): void {
  const listed = rows().closedRowsTitledOf({ repo, perPage: RECENT_CLOSED_WINDOW, run });
  if (listed === null) return log("class-repeat: the closed rows could not be read as a listing, so no incident was matched to a class (#4633)\n");
  const asked = readRemembered<Asked>(tick.statePath, log);
  const settled = settleOutcomes(asked, new Map(listed.map((row) => [row.number, row])), tick);
  const batch = unclassedBatchOf(listed, asked);
  for (const row of batch) asked[String(row.number)] = { at: tick.now, label: null };
  if (settled || batch.length > 0) writeRemembered(tick.statePath, asked, log);
  if (batch.length > 0) tick.ask(repo, batch);
}

function unclassedBatchOf(listed: ListedRow[], asked: Asked): UnclassedRow[] {
  return listed.filter((row) => row.labels.includes(DEFECT_LABEL) && !row.labels.some((label) => label.startsWith(CLASS_LABEL_PREFIX)) && asked[String(row.number)] === undefined)
    .slice(0, MAX_ASKED_PER_TICK).map(({ number, title }) => ({ number, title }));
}

/** `kept` or `removed`, for each label the provider applied whose fate is now known: the row lost it, or has carried it a day. Each is recorded once.
 * @param asked the rows already asked about, changed in place
 * @param listed the closed rows by number
 * @param given the clock and the outcome recorder
 * @param given.now the current time in epoch ms
 * @param given.outcome records whether a label was kept
 */
function settleOutcomes(asked: Asked, listed: Map<number, ListedRow>, { now, outcome }: Pick<MatchTick, "now" | "outcome">): boolean {
  let settled = false;
  for (const [key, entry] of Object.entries(asked)) {
    const kind = settledKindOf(entry, listed.get(Number(key)), now);
    if (kind !== null) settled = recordSettled({ entry, key: Number(key), kind, outcome });
  }
  return settled;
}

function recordSettled({ entry, key, kind, outcome }: { entry: Asked[string]; key: number; kind: "kept" | "removed"; outcome: MatchTick["outcome"] }): true {
  Object.assign(entry, { outcome: kind });
  outcome(key, kind === "kept");
  return true;
}

function settledKindOf(entry: Asked[string], row: ListedRow | undefined, now: number): "kept" | "removed" | null {
  if (entry.label === null || entry.outcome !== undefined || row === undefined) return null;
  const kept = row.labels.includes(entry.label);
  if (kept && now - entry.at < LABEL_KEPT_AFTER_MS) return null;
  return kept ? "kept" : "removed";
}

type ClassifyIo = { run: RowsRun, repo: string, index: FailureClass[], deps: DecisionDependencies, statePath: string, now?: () => number, log?: (line: string) => void };

/** The argv a detached child is given: this file, the flag, the repository and the rows as JSON.
 * @param repo the repository the rows are in
 * @param rows the rows to classify
 */
export const classifyChildArgv = (repo: string, rows: UnclassedRow[]): string[] =>
  [fileURLToPath(import.meta.url), CLASSIFY_FLAG, repo, JSON.stringify(rows)];

/** The code host's program as the child runs it: the gate's own environment (and so its account), the same call shape `run` has everywhere in this file. What it prints on stderr stays in a failure's message.
 * @param args the arguments of the `gh` call
 */
const liveGh: RowsRun = (args) => rows().runnerWith({ echo: false })(args);

/** A host declaration that cannot be read is a host with nothing to ask: the tick's other reads say so, and this one is optional. */
function liveMatch(): MatchIo | undefined {
  try {
    return liveMatchOf(homeHostConfig());
  } catch {
    return undefined;
  }
}

function liveMatchOf(host: HostConfig): MatchIo | undefined {
  const switches = readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: () => {}, state: processState, read: readFileSync });
  return liveMatchIo({ host, switches, statePath: stateEntryPath(ASKED_STATE), logPath: decisionLogPathFrom(stateEntryPath("wake-ledger")) });
}

/**
 * THE MATCH IO FOR THE LIVE GATE, or `undefined` when nothing could be asked: no `jev` provider declared, or the use `failure-class-match` not switched on in `.agent-org/decisions.json`.
 * `undefined` is what keeps a host without the provider exactly as it was: no listing, no memory file, no process.
 * @param given the host, the switches, the memory and log paths, and the child spawner
 * @param given.host the host's config, whose `triage` names the provider
 * @param given.switches the decision switches read from `decisions.json`
 * @param given.statePath the memory file of rows already asked about
 * @param given.logPath the decision log, when there is one
 * @param given.spawnChild starts the detached child, `spawn` by default
 */
export function liveMatchIo({ host, switches, statePath, logPath, spawnChild = spawn }: {
  host: Readonly<HostConfig>, switches: Readonly<Record<string, boolean | undefined>>, statePath: string, logPath?: string, spawnChild?: typeof spawn,
}): MatchIo | undefined {
  if (host.triage?.provider !== "jev" || switches["failure-class-match"] !== true) return undefined;
  return {
    statePath,
    ask: (repo, rows) => { spawnChild(process.execPath, classifyChildArgv(repo, rows), { detached: true, stdio: "ignore", env: process.env }).unref(); },
    outcome: (row, kept) => recordLabelOutcome(decisionIdOf(row), { labelKept: kept }, { logPath }),
  };
}

/** The child: read the index and the host, ask, label. Exits quietly when it is given nothing it understands.
 * @param argv the child's arguments, after the program path
 */
async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const given = parseClassifyArgv(argv);
  if (given === null) return;
  const index = parseFailureClasses(readFileSync(join(HOME_SETTINGS, FAILURE_CLASSES_PATH), "utf8")) ?? [];
  const deps: DecisionDependencies = { host: homeHostConfig(), switchesPath: decisionSwitchesPath(HOME_SETTINGS), logPath: decisionLogPathFrom(stateEntryPath("wake-ledger")) };
  await labelUnclassedRows(given.rows, { run: liveGh, repo: given.repo, index, deps, statePath: stateEntryPath(ASKED_STATE) });
}

/** The repository and rows a child was given, or `null` for an argv that is not that.
 * @param argv the child's arguments, as `classifyChildArgv` builds them
 */
export function parseClassifyArgv(argv: string[]): { repo: string, rows: UnclassedRow[] } | null {
  const at = argv.indexOf(CLASSIFY_FLAG);
  if (at === -1 || typeof argv[at + 1] !== "string" || typeof argv[at + 2] !== "string") return null;
  return parseRowsArgv(argv[at + 1], argv[at + 2]);
}

function parseRowsArgv(repo: string, json: string): { repo: string, rows: UnclassedRow[] } | null {
  try {
    return classifyArgsOf(repo, JSON.parse(json));
  } catch {
    return null;
  }
}

function classifyArgsOf(repo: string, rows: unknown): { repo: string, rows: UnclassedRow[] } | null {
  return Array.isArray(rows) && rows.every((r) => typeof r?.number === "number" && typeof r.title === "string")
    ? { repo, rows: rows.map((r) => ({ number: r.number, title: r.title })) } : null;
}

/**
 * THE CHILD'S HALF: ask `classifyIncident` about each row and apply the label it names. The label is created first (a class with no closed row has none yet), then put on the row.
 * `none-of-these` writes nothing to GitHub. Each row's answer is remembered as it lands, and a refused `gh` call is logged and leaves the row remembered, not retried: it was asked about once.
 * @param unclassed the rows to classify, by number and title
 * @param given what the child needs: the `gh` runner, the repository, the index, the decision deps, the memory path, the clock and the log
 * @param given.run runs the `gh` calls
 * @param given.repo the repository the labels go in
 * @param given.index the failure-class index
 * @param given.deps what the provider call needs
 * @param given.statePath the memory file of rows already asked about
 * @param given.now the clock, `Date.now` by default
 * @param given.log where progress and failures are written
 */
export async function labelUnclassedRows(unclassed: UnclassedRow[], { run, repo, index, deps, statePath, now = Date.now, log = (line) => process.stderr.write(line) }: ClassifyIo): Promise<Record<number, string | null>> {
  const applied: Record<number, string | null> = {};
  for (const row of unclassed) {
    applied[row.number] = await labelOneRow({ row, run, repo, index, deps, statePath, now, log });
  }
  return applied;
}

async function labelOneRow({ row, run, repo, index, deps, statePath, now, log }: { row: UnclassedRow; run: RowsRun; repo: string; index: FailureClass[]; deps: DecisionDependencies; statePath: string; now: () => number; log: (line: string) => void; }): Promise<string | null> {
  const { label } = await classifyIncident({ kind: DEFECT_LABEL, title: row.title, cause: "" }, index, { ...deps, id: decisionIdOf(row.number) });
  const labelled = attempt(() => applyLabel({ repo, row, label, run, log }));
  if (!labelled.ok) log(`class-repeat: could not label #${row.number} as ${label} (${firstLine(labelled.error)}) (#4633)\n`);
  const applied = labelled.ok ? label : null;
  rememberAsked({ statePath, row, now, applied, log });
  return applied;
}

function applyLabel({ repo, row, label, run, log }: { repo: string; row: UnclassedRow; label: string | null; run: RowsRun; log: (line: string) => void; }): void {
  if (label === null) return;
  rows().ensureTriageLabel({ repo, label, description: CLASS_LABEL_DESCRIPTION, run });
  rows().addLabelToRowIn({ repo, number: row.number, label, run });
  log(`class-repeat: matched #${row.number} to ${label} (#4633)\n`);
}

function rememberAsked({ statePath, row, now, applied, log }: { statePath: string; row: UnclassedRow; now: () => number; applied: string | null; log: (line: string) => void; }): void {
  const asked = readRemembered<Asked>(statePath, log);
  asked[String(row.number)] = { at: now(), label: applied };
  writeRemembered(statePath, asked, log);
}

/**
 * WHICH CLASS IS A NEW INCIDENT, AS THE LABEL TO APPLY (#4633). `label` is `class:<id>` when the incident matched a known class and `null` when it is none-of-these, in which case NO label is
 * written: this only names it, and the gate applies it. The matching, its provider and its deterministic rule (exact kind) are `class-match.ts`.
 * @param incident the defect's kind, title and cause
 * @param index the failure-class index to match against
 * @param deps what the provider call needs
 */
export async function classifyIncident(incident: Incident, index: FailureClass[], deps: DecisionDependencies): Promise<ClassMatch & { label: string | null }> {
  const match = await matchFailureClass(incident, index, deps);
  return { ...match, label: match.classId === null ? null : `${CLASS_LABEL_PREFIX}${match.classId}` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main().catch((err) => process.stderr.write(`class-repeat: matching incidents to a class failed (${firstLine(err)}) (#4633)\n`));
