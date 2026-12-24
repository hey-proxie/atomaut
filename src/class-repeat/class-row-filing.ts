/**
 * Filing a class row once per repeating class: the groups each class is counted in, the row a class is filed as, and the memory of what was filed.
 * It imports nothing from `class-repeat.ts`, so the reads there can use it.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CLAIM_GUARD_HELD_KIND, SWEEP_WINDOW_RELEASED_KIND, UNCLASSIFIED_KIND, UNIDENTIFIED_CALLER_KIND } from "../failures/failure-ledger.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";
import { attempt } from "../lib/attempt.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { CLASS_LABEL_PREFIX, FAILURE_CLASSES_PATH, type FailureClass } from "./failure-class-index.ts";

/**
 * HOW LONG A REPEAT STAYS OFFERED, and it is what makes the offer ONE offer. A closed row stays closed, so the condition "two rows under one class"
 * never clears by itself, and an order for a condition that stands would be re-sent every two hours until `MAX_DELIVERIES`. The repeat is therefore
 * offered only while its NEWEST instance closed within this window, and the discriminator names that instance: the same newest row is the same key,
 * and a third row is a new key and a new offer. STRICTLY UNDER `wake.ts`'s `JUDGMENT_TTL_MS` (two hours), as `ANSWER_GIVEN_WINDOW_MS` is and for the
 * same reason: past the TTL the ledger would send the same key a second time. The price is that a gate that did not tick for this long misses the offer.
 */
export const CLASS_REPEAT_WINDOW_MS = 90 * 60 * 1000;

const MAX_REASON_CHARS = 160;

const MAX_TITLE_CHARS = 120;

const CLASS_ROW_TITLE_START = "Failure class ";

const CLASS_ROW_TITLE_END = " repeated: make its guard stop it everywhere";

/** a CLOSED row and the class ids its `class:` labels name; `closedAt` is epoch ms */
export type ClassRow = { number: number, closedAt: number | null, classes: string[] };

/** a ledger kind seen with two or more DISTINCT refs (`repeatsIn`), `refs` oldest first, and when the newest of them was recorded (epoch ms) */
export type LedgerRepeat = { classKey: string, refs: string[], newestAt: number };

/** What one class's filing came to: the row it was filed as (`filed`) and the occurrence that row covers (`covers`, see `newestOccurrence`), or the reason `row-file` refused */
export type Filing = { filed: string, covers: string } | { refused: string };

/**
 * `unreadable` is a refused read of the labels or the file and says why: it is never "no repeats". `ledger` is the failure ledger's repeats (#4450), or `{ unreadable }` for a ledger
 * that is there and cannot be read; OMITTED when the caller does not ask. `filings` is what `fileClassRepeats` did this tick, by class id; OMITTED when the caller files nothing.
 */
export type ClassRepeatFact = { index: FailureClass[], rows: ClassRow[], ledger?: LedgerRepeat[] | { unreadable: string }, filings?: Record<string, Filing> } | { unreadable: string };

/** @param err @returns {string} */
export const firstLine = (err: unknown): string => String((err as any)?.message ?? err).split("\n")[0].slice(0, MAX_REASON_CHARS);

/**
 * `rows` newest first (by close time, then by number); `entry` is `null` for a label naming no class. `events` are the distinct refs the failure ledger holds for the class, oldest first,
 * and `eventsNewestAt` when the newest was recorded (`null` when there are none): an event is an occurrence that never became a row (#4450).
 */
export type ClassGroup = { id: string, entry: FailureClass | null, rows: ClassRow[], events: string[], eventsNewestAt: number | null };

/** The ledger keys that COUNT and name no failure class: orders (`prompt-session.ts`, #4452), the claim guard working (#1262) and a sweep overrun the guard released (#1314); one list, imported from the ledger, not a second spelling. */
const LEDGER_COUNTER_KINDS: ReadonlySet<string> = new Set([UNCLASSIFIED_KIND, UNIDENTIFIED_CALLER_KIND, CLAIM_GUARD_HELD_KIND, SWEEP_WINDOW_RELEASED_KIND]);

/**
 * How many occurrences a group holds: its closed rows and its distinct ledger refs. A group repeats at its second occurrence, which means its guard failed.
 * @param group the class group whose occurrences are counted
 */
export const occurrencesOf = (group: ClassGroup): number => group.rows.length + group.events.length;

/** The milestone a class row is filed under, by the title `row-file --milestone` takes. */
export const CLASS_ROW_MILESTONE = "Self-healing org";

/** The session a class row is filed as: the gate that found the repeat. */
const FILER_SESSION = "work-gate";

export const CLASS_LABEL_DESCRIPTION = "Closed rows carrying this label are instances of one failure class (.agent-org/failure-classes.json)";

type Remembered = Record<string, { row: string, covers: string, at: string }>;

/** An occurrence as a line of the row's body: a closed row links itself, a ledger ref is quoted.
 * @param group the class group whose occurrences are listed
 */
const occurrenceLines = (group: ClassGroup): string[] => [
  ...group.rows.map((row) => `- #${row.number}${row.closedAt === null ? "" : ` (closed ${new Date(row.closedAt).toISOString()})`}`),
  ...group.events.map((ref) => `- failure ledger \`${group.id}\`: ${ref}`),
];

/** The title is stable per class, so `row-file`'s own refusal of a title an OPEN row already has backs up the memory if the memory is lost.
 * @param group the class group the title names
 */
const classRowTitle = (group: ClassGroup): string => `${CLASS_ROW_TITLE_START}${group.id}${CLASS_ROW_TITLE_END}`.slice(0, MAX_TITLE_CHARS);

/** Whether a title is `classRowTitle` of SOME class: the whole shape, or one cut at `MAX_TITLE_CHARS` (an id that long loses its ending and must not escape `rowOf`'s exclusion for it).
 * @param title the value to test, of any type
 */
export function isClassRowTitle(title: unknown): boolean {
  if (typeof title !== "string" || !title.startsWith(CLASS_ROW_TITLE_START)) return false;
  const whole = title.endsWith(CLASS_ROW_TITLE_END) && title.length > CLASS_ROW_TITLE_START.length + CLASS_ROW_TITLE_END.length;
  return whole || title.length === MAX_TITLE_CHARS;
}

type FilingIo = { run: RowsRun, repo: string, fileRow: (argv: string[]) => string, now: number, statePath?: string, session?: string, log?: (line: string) => void };

/**
 * FILE THE CLASS ROW OF EVERY CLASS THAT HAS REPEATED, ONCE (#4451, move 1b of #4437). A class repeats at its second occurrence, a closed row or a ledger ref, and is worth a row when it has no guard or
 * the repeat is inside `CLASS_REPEAT_WINDOW_MS`. A class already in the memory file is NOT filed again whatever happened since, which is what makes it one row per class; its entry says which occurrence it
 * covered, so a later one is still offered to `ceo`. A class is remembered only after `row-file` LANDED: a refusal is returned as `refused`, remembered nowhere, and retried next tick. NEVER THROWS.
 * Without a `statePath` nothing is remembered, so nothing is filed: a filer that cannot remember would file the class every tick.
 * @param fact the closed rows, the index and the ledger's repeats that the rows are filed for
 * @param fact.index the list of FailureClass
 * @param fact.rows the list of ClassRow
 * @param fact.ledger the list of LedgerRepeat or object with `unreadable`
 * @param io the filer: the run, the repository, `fileRow`, the time and the memory file
 * @returns by class id, for every repeating class that has a row or was tried
 */
export function fileClassRepeats(fact: { index: FailureClass[], rows: ClassRow[], ledger?: LedgerRepeat[] | { unreadable: string } }, io: FilingIo): Record<string, Filing> {
  const { statePath, log = (line) => process.stderr.write(line), now } = io;
  if (statePath === undefined) return {};
  const groups = groupByClass(fact.index, fact.rows, Array.isArray(fact.ledger) ? fact.ledger : []).filter((group) => group.entry !== null && occurrencesOf(group) >= 2);
  const remembered = readRemembered(statePath, log);
  const filings = filingsOf(groups, remembered, io);
  const landed = landedNow(filings, remembered, now);
  if (landed.length > 0) writeRemembered(statePath, { ...remembered, ...Object.fromEntries(landed) }, log);
  return filings;
}

function filingsOf(groups: ClassGroup[], remembered: Remembered, io: FilingIo): Record<string, Filing> {
  const filings: Record<string, Filing> = {};
  for (const group of groups) {
    const filing = filingFor(group, remembered, io);
    if (filing !== undefined) filings[group.id] = filing;
  }
  return filings;
}

function filingFor(group: ClassGroup, remembered: Remembered, io: FilingIo): Filing | undefined {
  const { log = (line) => process.stderr.write(line), now } = io;
  const kept = remembered[group.id];
  if (kept !== undefined) return { filed: kept.row, covers: kept.covers };
  if (!worthFiling(group, now)) return undefined;
  const outcome = fileOne(group, io);
  if ("refused" in outcome) log(`class-repeat: could not file class ${group.id}: ${outcome.refused} (#4451)\n`);
  else log(`class-repeat: filed class ${group.id} as ${outcome.filed} (#4451)\n`);
  return outcome;
}

/**
 * What to remember of each filing that landed this tick, by class; empty when none did, so an unchanged memory is not written again.
 * @param filings this tick's filings, those of earlier ticks among them
 * @param remembered the filings of earlier ticks
 * @param now this tick's time, in milliseconds
 */
function landedNow(filings: Record<string, Filing>, remembered: Remembered, now: number): [string, Remembered[string]][] {
  const at = new Date(now).toISOString();
  return Object.entries(filings).flatMap(([id, filing]): [string, Remembered[string]][] =>
    (remembered[id] === undefined && "filed" in filing ? [[id, { row: filing.filed, covers: filing.covers, at }]] : []));
}

/**
 * File ONE class: make sure its label exists (a ledger kind has no closed row, so no label yet, and `org-health`'s order tells a human to put it on a row), then `row-file`, which does
 * NOT put it on the class row (#570). A refusal at either step is the filing's `refused`.
 * @param group the class to file
 * @param given what filing needs: the run, the repository, the row filer and the session
 * @param given.run runs the `gh` calls that create the label
 * @param given.repo the repository the row is filed in
 * @param given.fileRow runs `row-file` with an argv and returns what it printed
 * @param given.session the session the row is filed as
 */
function fileOne(group: ClassGroup, { run, repo, fileRow, session }: Pick<FilingIo, "run" | "repo" | "fileRow" | "session">): Filing {
  try {
    rows().ensureTriageLabel({ repo, label: `${CLASS_LABEL_PREFIX}${group.id}`, description: CLASS_LABEL_DESCRIPTION, run });
    return { filed: rowFiledAs(fileRow(classRowArgv(group, session))), covers: newestOccurrence(group).key };
  } catch (err) {
    return { refused: refusalOf(err) };
  }
}

/** The line `primaryLaunchDecision` prints before `row-file` does anything, when the gate runs from the primary checkout: it says the launch was allowed, never why a filing was refused. */
const LAUNCH_NOTICE = /launched outside a linked worktree, proceeding anyway/;

/**
 * The reason a refused `row-file` gave: the first line of its stderr that is not the launch-override notice (`execFileSync` puts the whole stderr in the message). The notice is always
 * first from the gate's checkout, so reading the first line logged every real refusal as "proceeding anyway" and sent a reader to a worktree rule that was already satisfied (#4615).
 * When the notice is all it wrote, that is said rather than the notice; with no stderr at all, the error's first line.
 * @param err the error a refused `row-file` call threw
 */
function refusalOf(err: unknown): string {
  const lines = String((err as { stderr?: unknown })?.stderr ?? "").split("\n").filter((line) => line.trim() !== "");
  const reason = lines.find((line) => !LAUNCH_NOTICE.test(line));
  if (reason !== undefined) return reason.trim().slice(0, MAX_REASON_CHARS);
  if (lines.length === 0) return firstLine(err);
  return `row-file refused and wrote nothing after the launch notice (exit status ${(err as { status?: unknown })?.status ?? "unknown"})`;
}

/** The row number a successful `row-file` printed (its last line is the new row's URL), else the line itself so the memory is never empty.
 * @param output what `row-file` printed
 */
function rowFiledAs(output: string): string {
  const last = output.trim().split("\n").pop() ?? "";
  const number = /\/issues\/(\d+)\s*$/.exec(last)?.[1];
  return number === undefined ? last.slice(0, MAX_REASON_CHARS) || "(row-file printed nothing)" : `#${number}`;
}

/**
 * The argv `row-file` is given for one class: a defect (so the closing pull request owes a `Class:` line), in the self-healing milestone, and NOT labelled with the class:
 * the label marks an occurrence and this row is the fix (a11ign/agent-org#570), so its stable title is its dedupe and `rowOf` its other half.
 * `--tracker=` (the home tracker's key is the empty string) because the body's Region is the index under `.agent-org/`, which `rowTracker` reads as an org row and files in a11ign/agent-org,
 * where neither the milestone nor the class labels exist: the create was refused every tick (#4615).
 * @param group the class group the row is filed for
 * @param session the session the row is filed as, `work-gate` by default
 */
export function classRowArgv(group: ClassGroup, session: string = FILER_SESSION): string[] {
  return ["--kind", "defect", "--tracker=", "--milestone", CLASS_ROW_MILESTONE, `--session=${session}`, "--title", classRowTitle(group), "--body", classRowBody(group)];
}

/** The body of the class row. It states what is known and asks for the one thing only a human-grade fix can do: a guard that stops the class EVERYWHERE.
 * @param group the class group the row describes
 */
export function classRowBody(group: ClassGroup): string {
  const entry = group.entry as FailureClass;
  const guard = entry.guard ?? `none in force (${entry.guardNote ?? "the index says nothing more"})`;
  const command = guardChangedCommand(group);
  return [...whatItIsLines({ group, entry, guard }), ...checkingLines(command)].join("\n");
}

function whatItIsLines({ group, entry, guard }: { group: ClassGroup; entry: FailureClass; guard: string }): string[] {
  return [
    "## What it is", "",
    `Failure class \`${group.id}\` (${entry.name}) has now happened ${occurrencesOf(group)} times, and a second occurrence means its guard failed (or was never in force). Its guard: ${guard}.`,
    "Filed by the work gate the tick the second occurrence was seen (" + homeProjectDeclaration().tracker[0].repo + "#4451, move 1b of #4437); nobody has to remember to.", "",
    "## Occurrences", "", ...occurrenceLines(group), "",
  ];
}

function checkingLines(command: string): string[] {
  return [
    "## Region", "", "```", FAILURE_CLASSES_PATH, "```", "",
    "## Change", "",
    "Find why the guard did not stop this occurrence, and put a detector or rule in force that stops the class EVERYWHERE, not only where it was last seen. Then set `guard` in the index (and clear `guardNote`).", "",
    "## Acceptance", "", "```bash", command, "```", "",
    "## Done-when", "", `1. The Acceptance passes and the pull request is merged.`, "",
    "## Open-check", "", "```", `$ ${command}`, "(no output: exit 1, the guard is still the one that failed)", "```", "",
    "## Fleet", "", "No.", "",
  ];
}

/**
 * The `node -e` that is true once the class has a guard that is not the one it had when it repeated: a guard that is `null` must be set, and one that is set (a repeat inside the window
 * means it failed) must be replaced, which is what "the guard failed" asks. The old guard is carried as its sha1, so no quoting of free text reaches the shell.
 * @param group the class group whose guard is checked
 */
export function guardChangedCommand(group: ClassGroup): string {
  const was = createHash("sha1").update(String(group.entry?.guard ?? null)).digest("hex");
  return `node -e "const c=JSON.parse(require('node:fs').readFileSync('${FAILURE_CLASSES_PATH}','utf8')).classes.find((c)=>c.id==='${group.id}'); `
    + `const h=require('node:crypto').createHash('sha1').update(String(c.guard)).digest('hex'); process.exit(c.guard!==null&&h!=='${was}'?0:1)"`;
}

/**
 * THE NEWEST OCCURRENCE OF A GROUP, as the time it happened and a key naming it: a closed row's number, or a ledger ref. The key is what an order is discriminated by and what a filed row
 * COVERS, so the same newest occurrence is the same offer and a later one is a new one. A row wins a tie. `at` is `null` for a row with no close time and no event after it.
 * @param group the class group whose newest occurrence is found
 */
export function newestOccurrence(group: ClassGroup): { at: number | null, key: string } {
  const [row] = group.rows;
  const rowAt = row?.closedAt ?? null;
  const eventIsNewer = group.eventsNewestAt !== null && (row === undefined || group.eventsNewestAt > (rowAt ?? 0));
  return eventIsNewer ? { at: group.eventsNewestAt, key: group.events[group.events.length - 1] } : { at: rowAt, key: String(row.number) };
}

/** Remember what was filed. A refused write is REPORTED: the next tick then files the class again, and `row-file` refuses a title an open row has.
 * @param statePath the memory file to write
 * @param remembered what to write, as JSON
 * @param log where a refused write is reported
 */
export function writeRemembered<T extends object = Remembered>(statePath: string, remembered: T, log: (line: string) => void): void {
  const written = attempt(() => {
    mkdirSync(dirname(statePath), { recursive: true });
    const scratch = `${statePath}.${process.pid}.tmp`;
    writeFileSync(scratch, JSON.stringify(remembered));
    renameSync(scratch, statePath);
  });
  if (!written.ok) log(`class-repeat: could not remember the filed classes in ${statePath} (${firstLine(written.error)}); the next tick files them again (#4451)\n`);
}

/** @returns what the memory file holds; an absent file is an empty memory and an unreadable one is REPORTED and read as empty (the next filing is then refused as a duplicate title if the row is open)
 * @param statePath the memory file to read
 * @param log where an unreadable file is reported
 */
export function readRemembered<T extends object = Remembered>(statePath: string, log: (line: string) => void): T {
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : ({} as T);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") log(`class-repeat: ${statePath} is unreadable (${firstLine(err)}); what it remembered may be done again (#4451)\n`);
    return {} as T;
  }
}

/** Whether a repeat is worth a row THIS tick: a class with no guard always (it is filed once and remembered), one with a guard only while the repeat is fresh, as the order is.
 * @param group the class group to judge
 * @param now the current time in epoch ms
 */
function worthFiling(group: ClassGroup, now: number): boolean {
  const { at } = newestOccurrence(group);
  return occurrencesOf(group) >= 2 && group.entry !== null && (group.entry.guard === null || (at !== null && now - at <= CLASS_REPEAT_WINDOW_MS));
}

/**
 * EVERY CLASS ID THE ROWS OR THE LEDGER NAME, with its rows newest first. One row under two classes is an instance of each. Membership is the label and, for a ledger kind, the kind's name
 * and nothing else. A ledger repeat of an id no row carries is a group with no rows. A ledger COUNTER (`unclassified`, `unidentified-caller-order`, and `claim-guard-held`, a refusal that is the guard working, agent-org#1262) is no class at all: it is left out, so it is neither a
 * stranger read as `UNKNOWN` every tick nor a candidate for a class row (#4618). A key that is neither indexed nor a counter is still a stranger, which is what the reading is for.
 * @param index the failure-class index
 * @param rows the closed rows, one per instance
 * @param ledger the ledger's repeats, none when absent
 */
export function groupByClass(index: FailureClass[], rows: ClassRow[], ledger: LedgerRepeat[] = []): ClassGroup[] {
  const byId: Map<string, ClassRow[]> = new Map();
  for (const row of rows) for (const id of new Set(row.classes)) byId.set(id, [...(byId.get(id) ?? []), row]);
  for (const { classKey } of ledger) if (!byId.has(classKey) && !LEDGER_COUNTER_KINDS.has(classKey)) byId.set(classKey, []);
  const newestFirst = (a: ClassRow, b: ClassRow) => ((b.closedAt ?? 0) - (a.closedAt ?? 0)) || b.number - a.number;
  return [...byId].map(([id, group]) => {
    const seen = ledger.find((repeat) => repeat.classKey === id);
    return { id, entry: index.find((c) => c.id === id) ?? null, rows: [...group].sort(newestFirst), events: seen?.refs ?? [], eventsNewestAt: seen?.newestAt ?? null };
  });
}
