// @ts-check
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { ESCALATION_IDS } from "../decisions/escalation.ts";
import { oneLine } from "../wait-on/wait-types.ts";
import { CAPABILITY_CHARS, capabilityOf } from "./capability.ts";
import { type CheckRecord, type ChecksFile, closeCheck, evidenceRefusal } from "./checks.ts";
import type { PlannedCheck } from "./checks.types.ts";
import { isUnmigrated } from "./checks/standing.ts";
import { OBSERVE_FORMS } from "./observe/spec-parsing.ts";
import { plannedFrom } from "./plan-section/field-rules.ts";
import { PLANNED_EVIDENCE_CHARS, VERIFIER_RECORD_RULE } from "./plan-section/format.ts";
import { MAX_READS_AGAIN } from "./read-again.ts";
import type { MigrationEntry, VerifyOutcome } from "./verify.types.ts";
import { WAITS_FOR_SHAPE, waitsForOf } from "./wait-event.ts";
import { WORK_TITLE_CHARS, workTitleOf } from "./work.ts";

/** The model and effort a verifier run, and the migration pass, run on: a short, bounded job. */
export const VERIFIER_MODEL = "sonnet";
export const VERIFIER_EFFORT = "medium";

/** The time each kind of run has from its start: its own budget, not a ticket run's. A run over it is ended, and the check is tried again or failed. */
export const VERIFIER_LIMIT_MS = 60 * 60_000;
export const MIGRATION_LIMIT_MS = 60 * 60_000;

/** How many times a check is given to a verifier run, and how many times the migration pass is run for it, before the board settles it without the run. */
export const MAX_RUN_TRIES = 2;

/** Whether a check is parked on a capability and stays so: no runner has it, or one has it and the check has used all its tries (a run there that cannot run it either must not be queued for ever). PURE.
 * @param check the check to read
 */
export const isWaitingOnCapability = (check: CheckRecord): boolean => check.needs !== undefined && (check.needs.routedTo === undefined || (check.verifier?.tries ?? 0) >= MAX_RUN_TRIES);

/** The most verifier and migration runs the board has unfinished at once: they hold a worker slot each while they run. */
export const MAX_BOARD_CHECK_RUNS = 2;

/** The most checks one migration pass is given. */
export const MIGRATION_BATCH = 10;

/** The kinds of run the board starts for checks: a writer run with one of these modes. `here` runs a check for another ticket, asked by `check_here` (`check-here/`, HEY-580). */
export const CHECK_RUN_MODES: readonly string[] = ["verify", "migrate", "here"];

/**
 * Whether a writer run's mode is one of the board's check runs, which no person asked for and no page lists as a new-ticket request. PURE.
 * @param mode the writer run's mode
 */
export const isCheckRun = (mode: string): boolean => CHECK_RUN_MODES.includes(mode);

const VERIFY_KINDS: readonly unknown[] = ["passed", "failed", "superseded", "cannot-run-here", "read-again", "needs-work"] satisfies readonly VerifyOutcome["kind"][];

/**
 * Whether a verifier run's outcome kind is one of the six it may end on.
 * @param kind the outcome kind the run wrote
 */
const isVerifyKind = (kind: unknown): kind is VerifyOutcome["kind"] => VERIFY_KINDS.includes(kind);

/**
 * The request a verifier run is queued with: the check's id and line, which is all a person sees of it. PURE.
 * @param check the check the run is for
 */
export const verifierRequest = (check: Pick<CheckRecord, "id" | "line">): string => `Verify ${check.id}: ${check.line}`.slice(0, 400);

/**
 * A verifier run's outcome read from its parsed file: its kind and one line of evidence (or the reason, for superseded), or why it is not one. PURE.
 * @param outcome the outcome as the run wrote it, parsed
 */
export function verifyOutcomeOf(outcome: Readonly<Record<string, unknown>>): VerifyOutcome | string {
  const { kind, evidence } = outcome;
  if (!isVerifyKind(kind)) return `a verifier run ends on "passed", "failed", "superseded", "cannot-run-here", "read-again" or "needs-work", not ${JSON.stringify(kind)}`;
  if (typeof evidence !== "string") return `its ${kind} outcome gives no evidence: one line saying what was seen, why the check is superseded, or what this host lacks`;
  const refusal = evidenceRefusal(evidence);
  if (refusal !== null) return `its evidence is refused: ${refusal}`;
  if (kind === "read-again") return readAgainOutcome(outcome, evidence.trim());
  if (kind === "needs-work") return needsWorkOutcome(outcome.ticket, evidence.trim());
  if (kind !== "cannot-run-here") return { kind, evidence: evidence.trim() };
  const needs = capabilityOf(outcome.needs);
  return needs === null ? `its cannot-run-here outcome names no \`needs\`: the one thing this host lacks, in lower case words joined by hyphens (at most ${CAPABILITY_CHARS} characters), such as "chairman-mac" or "board-key"` : { kind, needs, evidence: evidence.trim() };
}

/** A `needs-work` outcome: the title of the work as the run wrote it in `ticket`, with what has to be made or switched first as its `evidence`, or why it is not one. PURE. */
function needsWorkOutcome(ticket: unknown, evidence: string): VerifyOutcome | string {
  const title = workTitleOf(ticket);
  return title === null ? `its needs-work outcome names no \`ticket\`: the title of the work on one line of at most ${WORK_TITLE_CHARS} characters, as in { "kind": "needs-work", "ticket": "Record the start page twice on the new release", "evidence": "no recording of this release exists yet" }` : { kind: "needs-work", ticket: title, evidence };
}

/** An ISO 8601 date or date and time (`2026-12-27`, `2026-12-27T00:00:00Z`, `2026-12-27T00:00+01:00`): what `Date.parse` alone would also stretch to "12/27/2026" or "Dec 27". */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** A `read-again` outcome: when to read the check again, as the ISO time `at` the run wrote, with its `evidence` and the event it names (`raw`, its `waitsFor`) when it does, or why it is not one. PURE. */
function readAgainOutcome({ readAgainAt: at, waitsFor: raw }: Readonly<Record<string, unknown>>, evidence: string): VerifyOutcome | string {
  const readAgainAt = typeof at === "string" && ISO_TIME.test(at.trim()) ? Date.parse(at.trim()) : NaN;
  if (!Number.isFinite(readAgainAt)) return "its read-again outcome names no `readAgainAt`: the ISO time to read the check again, such as \"2026-12-27T00:00:00Z\"";
  if (raw === undefined) return { kind: "read-again", readAgainAt, evidence };
  const waitsFor = waitsForOf(raw);
  return waitsFor === null ? WAITS_FOR_SHAPE : { kind: "read-again", readAgainAt, evidence, waitsFor };
}

/**
 * The check a verifier run is for, as its brief quotes it: the ticket, the line, the plan's `Evidence:` and when the check was listed. PURE.
 * @param check the check the run is for
 * @param directory the folder the run writes its outcome file in
 * @param openWork the titles of the work other open checks wait on
 */
export function verifierBriefSections(check: CheckRecord, directory: string, openWork: readonly string[] = []): string {
  const spec = check.evidence ?? "one line saying what you saw, and where";
  return verifierIntroOf(check) + checkBlockOf(check, spec) + whatToDoOf(check) + lookAroundSection() + journalSection() + outcomeOptionsSection() + workSection(check, openWork) + outcomeFileHeadingOf(directory) + outcomeFileExampleSection();
}

function verifierIntroOf(check: CheckRecord): string {
  return `# Verify an After-merge check: ${check.id}

You are a verifier run, started by the board. A ticket's change is in a release installed on this machine, and one of its After-merge checks is yours. The org verifies its own work: nobody will answer a question, and nobody else will run this check. Decide it yourself.

You have ${VERIFIER_LIMIT_MS / 60_000} minutes from your start: the board ends a run that is over that, and whatever it saw is lost. A check that cannot finish in that time, with time left to write your outcome, ends \`cannot-run-here\` with \`needs: "longer-verifier-run"\`: end so without starting the wait.
`;
}

function checkBlockOf(check: CheckRecord, spec: string): string {
  return `
## The check

- **Ticket:** ${check.key}${check.url === null ? "" : ` (${check.url})`}
- **Check:** ${check.id}
- **The line, quoted from the ticket:**

> ${check.line.replaceAll('\n', '\n> ')}

- **What would close it (the plan's \`Evidence:\`):** ${spec}${check.needs?.routedTo === undefined ? "" : `\n- **Routed to you:** an earlier run found this host lacks \`${check.needs.capability}\`; the board sent the check to ${check.needs.routedTo}, which has it.`}
`;
}

function whatToDoOf(check: CheckRecord): string {
  return `
## What to do

Do what the line says, with the tools this machine gives you, and look at the real thing: run the command, read the log, open the page, read the file. You only look: change nothing, open no pull request, post nothing, and file no ticket (the board files the follow-up of a failure).
When the check closes, the board posts your evidence line on the ticket. So where the line or its \`Evidence:\` asks for figures or command output on the ticket, take them yourself, put them in that line and judge the check on them; do not fail it because no other comment holds them. Something you cannot take now, such as a "before" figure, is still looked for on the ticket. A line that checks whether the product or another run posted something is still judged on that post. You still post nothing yourself.
The one change you may make: for a line that asks for a planted failure of a unit, run \`atomaut ticket:plant-failure\` (it takes no argument). It makes a user unit fail once, waits up to a minute for \`atomaut errors\` to list it, and clears it. Exit 0: it was listed; judge the rest of the line. Exit 1: the check fails. Exit 3: it could not plant or read, so end \`cannot-run-here\` with \`needs: "plant-failing-unit"\`, never \`passed\` or \`failed\`. Errors of \`atomaut-planted-failure-\` units are the plant, not noise the line counts.
Read the ticket (${check.key}) and its pull requests if the line refers to what they changed. A prediction is not evidence: say what you saw.

To see what the board shows for a ticket's card, run \`atomaut ticket:card <KEY>\` (add \`--json\` for the fields). It is read-only: it prints the card's status and the line under it (what the run waits on, such as its review or a red check) and changes nothing, so it needs no board key. What only the running board knows is not in that line: a reviewer's live state on a pull request, an update under way, publishing switched off, CI cost. The key and the board's queue, answer and publish routes stay the person's: do not name them.
`;
}

function lookAroundSection(): string {
  return `
To see how the board's own After-merge checks stand, run \`atomaut ticket:checks <KEY>\` (add \`--json\` for the fields). It is read-only and needs no board key, so do not ask \`/api/health\` for what it holds. It prints each check of the ticket with its state and the evidence it was closed with, and, for a check about the event loop and the sidebar pages' reads that this board holds no record of, the verdict over the last hour with each reading.

To see which UI the board serves at \`/\`, run \`atomaut ticket:ui-served\` (add \`--json\` for the fields). It is read-only: it reads the files the board serves from, prints the build's folder, the release it came from and its root page's title and the title of the page the root sends the browser to (\`Atomaut\` in it says the build is Atomaut), says whether \`/next\` leads to \`/\`, and changes nothing, so it needs no board key. It answers for the tool folder it runs from, which a board that has not restarted since an update may not be serving yet: say in the evidence which folder it named. Without the key the board's own pages show a run only the pairing page, so do not look there.

To see what a page left open on the board showed through an update, run \`atomaut ticket:page-reports\` (add \`--json\` for the fields). It is read-only and needs no board key. It prints, for the update to the version this host runs, each page that reported: its name, the versions, and when it showed Updating, Slow and Back. A page reports only once it is Back, so a page closed while Updating is not in it, and a page that says \`Back only\` did not show Updating. If it says no page reported the update, the check is not verified: end on \`cannot-run-here\` with \`needs: "open-board-page"\`, never \`passed\`.
`;
}

function journalSection(): string {
  return `
To search another host's journal, run \`atomaut ticket:journal --host=<name> --match=<text> --since=<time>\` (\`--until=<time>\`, \`--unit=<name>\` and \`--json\` are optional). It searches the lines of every level that the host ships to the monitoring store, at most 30 days back, for the literal text, and prints the count, the newest matching lines and the host's first and last line in the window. It is read-only and needs no board key. Exit 0: it was read and the window is covered, so 0 matching lines means the store holds no such line. The store never gets a line that holds a secret or one logged after the collector stopped at a shutdown, and the newest minutes may not have arrived yet. Exit 1: an argument it does not take. Exit 3: it could not answer, or the window has a gap of more than 10 minutes. A matching line it printed still counts, but nothing found with exit 3 is cannot-run-here (\`needs: "<host>-journal"\`, the host's name in lower case with each run of other characters written as one hyphen, cut to 32 characters), never \`passed\`.
`;
}

function outcomeOptionsSection(): string {
  return `
Then end on one of six outcomes:

- \`passed\`: you saw what the line says is true. The evidence is one line of at most 300 characters saying what you saw and where.
- \`failed\`: you looked, and the line does not hold. The evidence is one line saying what you saw instead. Only a check you really ran can fail.
- \`cannot-run-here\`: the check needs something this machine does not have (the chairman's Mac, a publishing machine, the board key, ...). Name it in \`needs\`: one thing, in lower case words joined by hyphens. The board routes the check to a runner that has it, or files one ticket for that missing thing; this is not a failure and files no ticket for this check. It is not for data that is only too young: that is \`read-again\`. Nor for something someone has to make, switch, capture or deploy first: that is \`needs-work\`. A person who runs such a check by hand records it with the board MCP server's \`record_check\` (\`id\`, \`result\`, \`evidence\`, \`confirm: true\`), so your evidence never asks for a raw POST; you do not call it yourself.
- \`read-again\`: the line can only be answered over more data than there is yet (it asks for 7 days and the log covers 3), or only after a merge or a release that has not happened. Give \`readAgainAt\`, the ISO time by which there will be enough, and the evidence: what you saw and how much it covers. Never \`passed\` on part of the data. The board reads it again then, at least an hour and at most 7 days on, and after ${MAX_READS_AGAIN} reads again closes the check failed. When one event would settle the wait, name it too in \`waitsFor\`: \`{ "pullRequest": "<its address>", "until": "merged" }\` for a pull request to merge, or \`"until": "released"\` for a release that holds it (for this tool's own repository, this host running it). The board then reads the check as soon as that happens, once for each event, and at \`readAgainAt\` at the latest, so still give it. It sees only a pull request that a run on this board holds, and a release only of a repository that publishes them: any other is read at \`readAgainAt\`.
- \`superseded\`: the check no longer applies (a machine is retired or frozen, the thing it checks was replaced). The evidence is the reason, in one line.
- \`needs-work\`: someone has to make, switch, capture or deploy something before the line can be read, and you only read. Name the work in \`ticket\`, a title on one line of at most ${WORK_TITLE_CHARS} characters; the evidence is what has to be made or switched first. The board files one ticket for that work and gives the check to a verifier run again once it is done. For example, "the doctor on this host shows one version" only reads: run the doctor and judge it. "Two recordings of the start page on the new release show no blank frame", with no recording made yet, needs work.
`;
}

/** What a brief adds for `check` about the work already done for it, and about `openWork`, the titles of the work other checks wait on. */
function workSection(check: CheckRecord, openWork: readonly string[]): string {
  const done = check.work?.doneBy === undefined ? "" : `\nThe work this check needed (${check.work.title}) was done by ${check.work.doneBy}: read that ticket and the result it records first. A second \`needs-work\` closes the check failed.\n`;
  const none = check.work?.nothingToFile === undefined ? "" : `\nA ticket was asked for the work this check needed (${check.work.title}), and there was nothing to file: ${oneLine(check.work.nothingToFile)}\nRead the line again with that in mind. A second \`needs-work\` closes the check failed.\n`;
  const lacked = check.declinedNeed === undefined ? "" : `\nAn earlier run said this host lacks \`${check.declinedNeed.capability}\`, and there was nothing to file for it: ${oneLine(check.declinedNeed.reason)}\nTry the line with that in mind. A second \`cannot-run-here\` for it closes the check failed.\n`;
  if (openWork.length === 0) return `${done}${none}${lacked}`;
  return `${done}${none}${lacked}\nWork other checks already wait on. When one of these would also answer your line, give \`needs-work\` exactly that title, so they share its ticket:\n\n${openWork.map((title) => `- ${title}`).join("\n")}\n`;
}

function outcomeFileHeadingOf(directory: string): string {
  return `
## The outcome file

Write \`${directory}/outcome.json\` as the last thing you do, with exactly one of:
`;
}

/** The two examples of a `read-again`: one that waits for a time, and one that also names what it waits for. */
const READ_AGAIN_EXAMPLES = `{ "kind": "read-again", "readAgainAt": "2026-12-27T00:00:00Z", "evidence": "the run log covers 3 of the 7 days the line asks for (from 2026-12-17)" }
{ "kind": "read-again", "readAgainAt": "2026-12-27T07:00:00Z", "waitsFor": { "pullRequest": "https://github.com/a11ign/screenreader-worker/pull/232", "until": "released" }, "evidence": "no release holds the fix yet" }`;

function outcomeFileExampleSection(): string {
  return `
\`\`\`json
{ "kind": "passed", "evidence": "the status command shows one version on all machines (run at 14:02)" }
{ "kind": "failed", "evidence": "the doctor on the second host still reports 0.4.1, not the newest release" }
{ "kind": "superseded", "evidence": "that machine is no longer in use, so its onboarding is not run" }
{ "kind": "cannot-run-here", "needs": "chairman-mac", "evidence": "the check opens the app on the chairman's Mac, and this host has no Mac" }
${READ_AGAIN_EXAMPLES}
{ "kind": "needs-work", "ticket": "Record the start page twice on the new release", "evidence": "no recording of this release exists yet, and making one changes the host" }
\`\`\`

The evidence is one line, with no line break.`;
}


const FIELD_NAMES = ["runner", "escalation", "observe", "pass", "window", "evidence"] as const;

/**
 * The request a migration pass is queued with. PURE.
 * @param ids the ids of the checks the pass is given
 */
export const migrationRequest = (ids: readonly string[]): string => `Migrate ${ids.length} After-merge checks: ${ids.join(", ")}`.slice(0, 400);

/**
 * The entries of a migration pass's outcome (`{ "kind": "migrated", "checks": [ ... ] }`), each held to the rules of a plan's `${AFTER_MERGE_CHECKS_HEADING}` section: a runner of `board` (with its observe spec, pass and window), `agent` or `person` (with
 * an escalation item), or `superseded` with a reason. A bad entry refuses the whole outcome, naming it, so the run writes it again. PURE.
 * @param outcome the outcome as the pass wrote it, parsed
 */
export function migrationOf(outcome: Readonly<Record<string, unknown>>): MigrationEntry[] | string {
  const { checks } = outcome;
  if (!Array.isArray(checks) || checks.length === 0) return "a migrated outcome lists its checks: { \"kind\": \"migrated\", \"checks\": [ { \"id\": \"A11-12#1\", \"runner\": \"board\", ... } ] }";
  return entriesFrom(checks, 0);
}

/**
 * The entries of a migration pass's outcome from `index` on, in order, or the first refusal. PURE.
 * @param checks the entries as the pass wrote them
 * @param index the position of the first entry to read
 */
function entriesFrom(checks: readonly unknown[], index: number): MigrationEntry[] | string {
  if (index === checks.length) return [];
  const entry = entryOf(checks[index], index);
  if (typeof entry === "string") return entry;
  const rest = entriesFrom(checks, index + 1);
  return typeof rest === "string" ? rest : [entry, ...rest];
}

/**
 * One entry of the pass's outcome, read: its fields as a plan section writes them, held to the same rules (`plannedFrom`), or `superseded` with its reason. PURE.
 * @param raw the entry as the pass wrote it
 * @param index where the entry stands in the outcome, from 0
 */
function entryOf(raw: unknown, index: number): MigrationEntry | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return `entry ${index + 1} is not an object`;
  const entry = raw as Readonly<Record<string, unknown>>;
  const id = entry.id;
  if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9]*-\d+#[1-9]\d*$/.test(id)) return `entry ${index + 1} has no check id such as A11-12#1`;
  if (entry.runner === "superseded") return supersededEntry(id, entry.reason);
  const fields = fieldsOf(id, entry);
  if (typeof fields === "string") return fields;
  const planned = plannedFrom(id, fields);
  return typeof planned === "string" ? planned : { id, planned };
}

/**
 * A check the pass marks superseded, with its reason, or the refusal of the reason. PURE.
 * @param id the check's id
 * @param reason the reason as the pass wrote it
 */
function supersededEntry(id: string, reason: unknown): MigrationEntry | string {
  const text = typeof reason === "string" ? reason : "";
  const refusal = evidenceRefusal(text);
  return refusal === null ? { id, superseded: text.trim() } : `${id} is superseded and its reason is refused: ${refusal}`;
}

/**
 * The plan fields of an entry, each a string, or the first field that is not one. PURE.
 * @param id the check's id
 * @param entry the entry as the pass wrote it
 */
function fieldsOf(id: string, entry: Readonly<Record<string, unknown>>): Map<string, string> | string {
  const bad = FIELD_NAMES.find((name) => entry[name] !== undefined && typeof entry[name] !== "string");
  if (bad !== undefined) return `${id}: ${bad} must be a string`;
  const fields = new Map<string, string>();
  for (const name of FIELD_NAMES) setIfPresent(fields, name, entry[name]);
  return fields;
}

/**
 * Sets a field when the entry gives it a string.
 * @param fields the fields being read
 * @param name the field's name
 * @param value the field as the entry wrote it
 */
function setIfPresent(fields: Map<string, string>, name: string, value: unknown): void {
  if (typeof value === "string") fields.set(name, value);
}

/**
 * The file with each of the checks `ids` that is still unmigrated given to an agent: the pass did not answer it, and a check must not stay on a runner that no longer exists. PURE.
 * @param file the checks file
 * @param ids the ids of the checks the pass did not answer
 * @param now the time, in ms
 */
export function giveToAgent(file: ChecksFile, ids: readonly string[], now: number): ChecksFile {
  const entries = ids.filter((id) => file.checks[id] !== undefined).map((id): MigrationEntry => ({ id, planned: { line: file.checks[id].line, runner: "agent" as const, evidence: file.checks[id].evidence ?? "do what the line says and quote what you saw" } }));
  return applyMigration(file, entries, now);
}

/**
 * The file with each answered check of the pass rewritten or closed superseded (by the board, with the pass's reason). A check already closed, or already migrated, stays as it was. PURE.
 * @param file the checks file
 * @param entries the checks the pass answered
 * @param now the time, in ms
 */
export function applyMigration(file: ChecksFile, entries: readonly MigrationEntry[], now: number): ChecksFile {
  let next = file;
  for (const entry of entries) next = applyEntry(next, entry, now);
  return next;
}

/**
 * The file with one answered check of the pass applied: rewritten, or closed superseded. A check already closed or migrated stays as it was. PURE.
 * @param file the checks file
 * @param entry the check the pass answered
 * @param now the time, in ms
 */
function applyEntry(file: ChecksFile, entry: MigrationEntry, now: number): ChecksFile {
  const check = file.checks[entry.id];
  if (check === undefined || !isUnmigrated(check)) return file;
  if ("superseded" in entry) {
    const closed = closeCheck({ checks: { ...file.checks, [entry.id]: { ...check, migrated: { from: check.runner, at: now } } } }, entry.id, { request: { result: "superseded", evidence: entry.superseded, by: "board" }, now });
    return closed.ok ? closed.file : file;
  }
  return { checks: { ...file.checks, [entry.id]: rewritten(check, entry.planned, now) } };
}

/**
 * The check rewritten as the pass says: its new runner, escalation item, watch (begun at `now`) and evidence, with what it was recorded as. Whatever the old runner had sent or marked overdue is cleared. PURE.
 * @param check the check as it stands
 * @param planned the check as the pass planned it
 * @param now the time, in ms
 */
function rewritten(check: CheckRecord, planned: PlannedCheck, now: number): CheckRecord {
  const kept = withoutKeys(check, "sentAt", "overdueAt", "handedOff", "observe", "escalation");
  return { ...kept, runner: planned.runner, ...(planned.escalation !== undefined && { escalation: planned.escalation }), ...(planned.observe !== undefined && { observe: { spec: planned.observe, from: now } }),
    ...(planned.window !== undefined && { windowMs: planned.window }), evidence: planned.evidence, migrated: { from: check.runner, at: now } };
}

/**
 * The open checks that still need the migration, oldest first: on the retired session runner, or a person's with no item of the escalation list. PURE.
 * @param file the checks file
 */
export const unmigratedChecks = (file: ChecksFile): CheckRecord[] => Object.values(file.checks).filter(isUnmigrated).toSorted((a, b) => a.listedAt - b.listedAt);

/**
 * The brief of a migration pass: the checks it re-reads, the rules of a runner, and the outcome file's shape. PURE.
 * @param checks the checks the pass re-reads
 * @param directory the folder the pass writes its outcome file in
 * @param now the time, in ms
 */
export function migrationBriefSections(checks: readonly CheckRecord[], directory: string, now: number): string {
  const day = 24 * 60 * 60_000;
  const listed = checks.map((check) => `- \`${check.id}\` (${check.key}${check.url === null ? "" : `, ${check.url}`}; listed ${Math.floor((now - check.listedAt) / day)} days ago; recorded runner: ${check.runner}${check.owner === null ? ", no owner named" : `, owner: ${check.owner}`})\n  > ${check.line.replaceAll('\n', ' ')}`).join("\n");
  return migrationHeadOf(checks.length, listed) + decideSection() + lookSection() + migrationOutcomeHeadOf(directory) + outcomeExampleSection() + evidenceNoteSection();
}

function migrationHeadOf(count: number, listed: string): string {
  return `# Migrate ${count} After-merge checks

You are the planner pass of a one-time migration. The org verifies its own work, and the person's session is no longer a runner of After-merge checks. These checks stand open on a runner that no longer exists (the session, or nobody), and some are days old. Re-read each one, and decide it yourself: nobody will answer a question.

## The checks

${listed}
`;
}

function decideSection(): string {
  return `
## What to decide for each

- **\`board\`**, for a check the board can watch itself. It needs \`observe\` (one of ${OBSERVE_FORMS.map((form) => `\`${form}\``).join(", ")}), and for the windowed ones \`pass\` (\`absent\` or \`present\`) and \`window\` (\`30m\`, \`6h\`, \`7d\`). A week-long check ("for a week, no X happens") is \`board\` with \`pass: "absent"\` and \`window: "7d"\`: it passes when the window closes clean and fails on the first breach.
- **\`agent\`**, for a check a short verifier run can do on the host once the change is installed: it reads the line and your \`evidence\`, does what it says, and records passed or failed. Make \`evidence\` say what to do and what to quote. ${VERIFIER_RECORD_RULE} A check that cannot be run until some time after release ("7 days after release") takes \`window\` (\`30m\`, \`6h\`, \`7d\`) and no \`observe\` or \`pass\`: the board starts its run only when the window has ended.
- **\`person\`**, only for something only a person may do, with \`escalation\` set to an id of the escalation list (${ESCALATION_IDS.join(", ")}). Name, licence and a message to an outside organisation are the person's; a check the person would merely run is an \`agent\` check.
- **\`superseded\`**, with a \`reason\`, when the check no longer applies: a machine is frozen by policy or no longer in use, the cutover plainly happened, the thing was replaced. Read the ticket and the code before you say so; do not supersede a check only because it is old.
`;
}

function lookSection(): string {
  return `
Look at the ticket each check belongs to, in the tracker (read only), and at the repositories on this machine. Change nothing.
`;
}

function migrationOutcomeHeadOf(directory: string): string {
  return `
## The outcome file

Write \`${directory}/outcome.json\` as the last thing you do, with one entry for each check above:
`;
}

function outcomeExampleSection(): string {
  return `
\`\`\`json
{ "kind": "migrated", "checks": [
  { "id": "A11-12#1", "runner": "board", "observe": "run-log finished \\"lost in a restart\\"", "pass": "absent", "window": "7d", "evidence": "the run log, quoted if a run was lost" },
  { "id": "A11-13#1", "runner": "agent", "evidence": "run the command on the host and put the version it prints in your evidence line" },
  { "id": "A11-14#1", "runner": "person", "escalation": "legal", "evidence": "the person's choice, recorded on the ticket" },
  { "id": "A11-15#1", "runner": "superseded", "reason": "that machine is frozen by policy, so this check cannot run" }
] }
\`\`\`
`;
}

function evidenceNoteSection(): string {
  return `
\`evidence\` and \`reason\` are one line each (evidence at most ${PLANNED_EVIDENCE_CHARS} characters).`;
}
