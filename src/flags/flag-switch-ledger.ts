/**
 * This module runs no tick and spawns nothing: its owed rows are read through the ticket port, which `gh-call-ratchet.test.ts` pins.
 * It imports `org-health.ts` at runtime, which is safe only because `org-health.ts` imports this module as a type.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { hostConfigPath, stateEntryPath } from "../host/host-config.ts";
import { HOME_SETTINGS } from "../project/project-config.ts";
import { CLAIM_LABEL, READY_LABEL } from "../claims/claim-labels.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { emptyCanaryState, parseCanaryState, type CanaryState } from "../org-health/fleet-build-readings.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { defaultRun } from "../work-gate/reads/read-memo-and-exit.ts";

/** The tool's root by this file's own location (`org-health.ts`'s `TOOL_ROOT`): the registry is read from the code that is running, not from the project's tree. */
const TOOL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The project's declaration files under `.agent-org/`; the host's `host.json` is read from `hostConfigPath()`, which `$ATOMAUT_HOST` may move. */
export const PROJECT_DECLARATIONS: readonly string[] = Object.freeze(["project.json", "decisions.json", "seats.json"]);
/** The declarations a project may not have: `decisions.json` is absent for a project that switches nothing (`decision-provider.ts` reads absent as off) and `seats.json` for one with no seats. */
const OPTIONAL_DECLARATIONS: readonly string[] = Object.freeze(["decisions.json", "seats.json"]);

/**
 * FLAGS A DECLARATION FILE IS NOT WHERE THEY ARE SWITCHED, each with the reason. These are not exempt from being decided; their decision lives elsewhere, and a missing key in a
 * declaration is no evidence about them. The test pins this map to `machinery-flag.ts`'s `FLAG_REGISTRY`, so a fourth machinery flag is a red test and not a silent entry.
 */
export const FLAGS_WITH_ANOTHER_HOME: Readonly<Record<string, string>> = Object.freeze({
  "queue.reenqueueEjected": "switched by `machinery:flag` (agent-org#1061), which writes the canary state and not a declaration file",
  "queue.reenqueueInfra": "switched by `machinery:flag` (agent-org#1647), which writes the canary state and not a declaration file",
  "queue.chainWaitWake": "switched by `machinery:flag` (agent-org#1061), which writes the canary state and not a declaration file",
  "rows.closedUnderOpenHalf": "switched by `machinery:flag` (agent-org#1061), which writes the canary state and not a declaration file",
  "rows.autoUnpark": "switched by `machinery:flag` (agent-org#1161), which writes the canary state and not a declaration file",
  "queue.queueEntryNoRun": "switched by `machinery:flag` (agent-org#1195), which writes the canary state and not a declaration file",
  "holds.recheck": "switched by `machinery:flag` (agent-org#1187), which writes the canary state and not a declaration file",
  "prune.holdOpenPr": "switched by `machinery:flag` (agent-org#1221), which writes the canary state and not a declaration file",
  "messaging.refuseAskingAnnouncements": "switched by `machinery:flag` (agent-org#1222), which writes the canary state and not a declaration file",
  "gate.graphqlPacing": "switched by `machinery:flag` (agent-org#1240), which writes the canary state and not a declaration file",
  "review.rowReviewSkill": "switched by `machinery:flag` (agent-org#1268), which writes the canary state and not a declaration file",
  "prs.ownerRouting": "switched by `machinery:flag` (agent-org#1325), which writes the canary state and not a declaration file",
  "gate.accountLimitPause": "switched by `machinery:flag` (agent-org#1307), which writes the canary state and not a declaration file",
  "checks.sameHeadRefail": "switched by `machinery:flag` (agent-org#1185), which writes the canary state and not a declaration file",
  "chairman.refusedOnce": "switched by `machinery:flag` (agent-org#1456), which writes the canary state and not a declaration file",
  "prs.ownerlessAsk": "switched by `machinery:flag` (agent-org#1648), which writes the canary state and not a declaration file",
  "gh.refuseFallbackAuthor": "switched by `machinery:flag` (agent-org#1666), which writes the canary state and not a declaration file",
  "reviews.verdictDelivery": "switched by `machinery:flag` (agent-org#1649), which writes the canary state and not a declaration file",
  "reviews.outsideSessionPr": "switched by `machinery:flag` (agent-org#1667), which writes the canary state and not a declaration file",
  "orgHealth.boardTruthPairKey": "switched by `machinery:flag` (agent-org#1670), which writes the canary state and not a declaration file",
});

/** `export const AUTO_UNPARK_FLAG = "rows.autoUnpark"`: the shape the row's open-check greps, with a digit allowed after the first letter so `queue.reenqueue2` is not skipped. */
const FLAG_DECLARATION = /^export const ([A-Z][A-Z0-9_]*_FLAG)(?::\s*string)?\s*=\s*"([a-z][A-Za-z0-9]*\.[A-Za-z][A-Za-z0-9]*)"/gm;

export type ShippedFlag = { name: string; key: string; file: string; };
export type UnsetFlag = ShippedFlag & {
  /** The date of the merge commit on the first-parent line that added the key, or `null` when git could not say (no history, or the file moved). */
  mergedAt: string | null;
  /** That merge's pull request number, or `null` under the same conditions. */
  pr: number | null;
};
/** An open row as `readOpenRows` returns it: the title, the body and the labels by name. */
export type OpenRow = { title: string; body?: string | null; labels?: { name: string; }[]; };
/** A flag that is absent from the canary state, merged more than two hours before the read, and named by no open row. */
export type CanaryAbsentFlag = UnsetFlag;
/**
 * What the tick reads: `unset` is the declaration violation, `canaryAbsent` the canary violation, and `unknown` is a read that could not be made (never an empty list in its place).
 * `canaryAbsent` is optional so a caller that built a ledger by hand, with no canary half, still type-checks.
 */
export type FlagLedger = { shipped: number; unset: UnsetFlag[]; canaryAbsent?: CanaryAbsentFlag[]; } | { unknown: string; };

/** Two hours: the window a merged flag may sit absent from the canary state before the switch row is owed (the row's "2 h"). */
export const CANARY_ABSENT_MS = 2 * 60 * 60 * 1000;
/** The labels of an open row that is still owed its switch: `ready` (not yet claimed) and `in-progress` (claimed). */
const OWED_LABELS: readonly string[] = Object.freeze([READY_LABEL, CLAIM_LABEL]);

const listDirectory = (dir: string) => readdirSync(dir, { withFileTypes: true }).map((entry) => ({ name: entry.name, directory: entry.isDirectory() }));

/**
 * @param key the flag's dotted key
 * @param anotherHome the flags that have another home, by key
 * @returns whether a flag's other home is the canary state, by the reason `FLAGS_WITH_ANOTHER_HOME` gives for it (every entry says so today).
 */
const canaryHomed = (key: string, anotherHome: Readonly<Record<string, string>>): boolean => Object.hasOwn(anotherHome, key) && /writes the canary state/.test(anotherHome[key]);

/**
 * @param row the open row to read
 * @param key the flag's dotted key
 * @returns whether an open row names `key` in its title or body and is still owed its switch (`ready` or `in-progress`); the key is matched whole, so `rows.autoUnpark` is not `rows.autoUnparkX`
 */
const namesOwedKey = (row: OpenRow, key: string): boolean => (row.labels ?? []).some(({ name }) => OWED_LABELS.includes(name))
  && new RegExp(`(^|[^\\w.])${key.replace(/\./g, "\\.")}(?![\\w.])`).test(`${row.title}\n${row.body ?? ""}`);

/**
 * THE GATE'S READ OF THE LEDGER, named so a test can run it: the gate hands `orgHealthNow` this thunk with the open rows it read, so the canary half can
 * tell an owed row from a missing one. The gate passes no `deps`; a test passes the reads `readFlagLedger` takes, and the thunk runs them the way the gate does.
 * @param openRows the open rows the gate read, or `null` when the read was refused
 * @param deps the reads `readFlagLedger` takes, for a test; none for the gate
 */
export const readFlagSwitchesFor = (openRows: readonly OpenRow[] | null, deps: Omit<Parameters<typeof readFlagLedger>[0] & object, "openRows"> = {}): (() => FlagLedger) => () => readFlagLedger({ ...deps, openRows });

/**
 * THE COUNT: the tool's shipped flags read against the declarations, and the canary-homed ones against the canary state. `unknown` names the file that could not be parsed, or that
 * `src/` could not be listed. A tree that holds NO flag is `unknown` too, not clean: this registry has always held seven or more, so none found means the walk did not work.
 * @param seams the count's seams: where the tool and the declarations stand, and how they are read
 * @param seams.toolRoot the tool's root, whose `src/` is walked for the shipped flags; `TOOL_ROOT` by default
 * @param seams.projectRoot the settings root whose `.agent-org/` holds the project's declarations (the checkout unless the host keeps them apart, HEY-2)
 * @param seams.hostPath the host declaration, `$ATOMAUT_HOST` or the file beside the checkout
 * @param seams.read reads a file's text; `readFileSync` as utf8 by default
 * @param seams.list lists a directory's entries; `listDirectory` by default
 * @param seams.merge the flag's two git facts (when its key merged, and which pull request), `mergeOf` by default
 * @param seams.canary the canary state, or `{ unknown }` when it could not be read; by default the file `machinery-flag.ts` reads
 * @param seams.openRows the open rows (`readOpenRows`), or `null` when the read was refused
 * @param seams.listOwed reads the open rows of a repository that carry an owed label; `liveOwedRows` by default
 * @param seams.now the time of the read, in epoch milliseconds
 */
export function readFlagLedger({ toolRoot = TOOL_ROOT, projectRoot = HOME_SETTINGS, hostPath = hostConfigPath(), read = (path) => readFileSync(path, "utf8"), list = listDirectory, merge = (flag) => mergeOf(flag, { toolRoot }),
  canary = () => readCanaryState(stateEntryPath(CANARY_STATE_FILE)), openRows = null, listOwed = liveOwedRows, now = Date.now() }:
  { toolRoot?: string; projectRoot?: string; hostPath?: string; read?: (path: string) => string; list?: (dir: string) => { name: string; directory: boolean; }[]; merge?: (flag: ShippedFlag) => { mergedAt: string | null; pr: number | null; };
    canary?: () => CanaryState | { unknown: string; }; openRows?: readonly OpenRow[] | null; listOwed?: (repo: string, label: string) => OpenRow[] | { refused: string; }; now?: number; } = {}): FlagLedger {
  const shipped = discoverFlags({ toolRoot, read, list });
  if (shipped === null) return { unknown: `${join(toolRoot, "src")} could not be listed, so no flag was found` };
  if (shipped.length === 0) return { unknown: `no \`*_FLAG\` constant was found under ${join(toolRoot, "src")}, so none was compared` };
  const docs = declarationDocs({ projectRoot, hostPath, read });
  if ("unknown" in docs) return docs;
  return canaryLedger({ shipped, docs: docs.docs, state: canary(), openRows, listOwed, now, merge });
}

/**
 * The declarations the count reads: every tracker's document, `project.json` first and required, in path order. An optional file that is not there holds no key. A REQUIRED one that is
 * missing is a wrong path (`$ATOMAUT_HOST` unset or stale), and reading it as "no key" would name every flag.
 * @param need what the documents are read with
 * @param need.projectRoot the settings root whose `.agent-org/` holds the project's declarations
 * @param need.hostPath the host declaration, `$ATOMAUT_HOST` or the file beside the checkout
 * @param need.read reads a file's text
 * @returns the documents, or the file that could not be read or parsed
 */
function declarationDocs({ projectRoot, hostPath, read }: { projectRoot: string; hostPath: string; read: (path: string) => string; }): { docs: unknown[] } | { unknown: string } {
  const paths = [...PROJECT_DECLARATIONS.map((file) => ({ path: join(projectRoot, ".agent-org", file), optional: OPTIONAL_DECLARATIONS.includes(file) })), { path: hostPath, optional: false }];
  const declarations: unknown[] = [];
  for (const { path, optional } of paths) {
    const refusal = collectDeclaration({ path, optional, read, declarations });
    if (refusal !== null) return refusal;
  }
  return { docs: declarations };
}

function collectDeclaration({ path, optional, read, declarations }: { path: string; optional: boolean; read: (path: string) => string; declarations: unknown[]; }): { unknown: string } | null {
  const doc = docOf(path, { optional, read });
  if ("unknown" in doc) return doc;
  if (!("absent" in doc)) declarations.push(doc.doc);
  return null;
}

/**
 * One declaration file's document: its parsed JSON, `absent` when an optional file is not there, or the `unknown` that refuses the count.
 * @param path the file's path
 * @param need how the file is read
 * @param need.optional whether the file may be missing
 * @param need.read reads a file's text
 * @returns the document, its absence, or the refusal
 */
function docOf(path: string, need: { optional: boolean; read: (path: string) => string; }): { doc: unknown } | { absent: true } | { unknown: string } {
  const text = readText(path, need);
  if ("text" in text) return parsedOf(path, text.text);
  return text;
}

/**
 * One declaration file's text: what `read` gives, `absent` when an optional file is not there, or the `unknown` that refuses the count. An optional file that is not there holds no key. A
 * REQUIRED one that is missing is a wrong path (`$ATOMAUT_HOST` unset or stale), and reading it as "no key" would name every flag.
 * @param path the file's path
 * @param need how the file is read
 * @param need.optional whether the file may be missing
 * @param need.read reads a file's text
 * @returns the text, its absence, or the refusal
 */
function readText(path: string, need: { optional: boolean; read: (path: string) => string; }): { text: string } | { absent: true } | { unknown: string } {
  try {
    return { text: need.read(path) };
  } catch (cause) {
    if (need.optional && (cause as NodeJS.ErrnoException)?.code === "ENOENT") return { absent: true };
    return { unknown: `${path} could not be read (${String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160)}), so no flag is known unset` };
  }
}

/**
 * One declaration file's parsed document, or the `unknown` that refuses the count when the text is no JSON.
 * A file that is not JSON is refused, so a flag is never reported unset on no evidence.
 * @param path the file's path
 * @param text the file's text
 * @returns the document, or the refusal
 */
function parsedOf(path: string, text: string): { doc: unknown } | { unknown: string } {
  try {
    return { doc: JSON.parse(text) };
  } catch (cause) {
    return { unknown: `${path} is not valid JSON (${String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160)}), so no flag is known unset` };
  }
}

/**
 * THE COUNT'S CANARY HALF: the canary state read against the shipped flags, and the unset flags merged with their git facts. `project.json` is read first and is required, so `docs[0]` is
 * its document; the other trackers are read only when a flag needs them.
 * @param need what the canary half is read with
 * @param need.shipped the flags the code ships
 * @param need.docs each declaration file's parsed document
 * @param need.state the canary state, or `{ unknown }` when it could not be read
 * @param need.openRows the open rows, or `null` when the read was refused
 * @param need.listOwed reads the open rows of a repository that carry an owed label
 * @param need.now the time of the read, in epoch milliseconds
 * @param need.merge the flag's two git facts (when its key merged, and which pull request)
 * @returns the ledger, or the read that could not be made
 */
function canaryLedger({ shipped, docs, state, openRows, listOwed, now, merge }: { shipped: ShippedFlag[]; docs: unknown[]; state: CanaryState | { unknown: string; }; openRows: readonly OpenRow[] | null; listOwed: (repo: string, label: string) => OpenRow[] | { refused: string; }; now: number; merge: (flag: ShippedFlag) => { mergedAt: string | null; pr: number | null; }; }): FlagLedger {
  if ("unknown" in state) return state;
  const otherRepos = otherTrackerRepos(docs[0]);
  const canaryAbsent = canaryAbsentFlags({ shipped, state, openRows, otherOwedRows: () => owedRowsOf(otherRepos, listOwed), now, merge });
  if ("unknown" in canaryAbsent) return canaryAbsent;
  return { shipped: shipped.length, unset: unsetFlags({ shipped, declarations: docs }).map((flag) => ({ ...flag, ...merge(flag) })), canaryAbsent };
}

/**
 * THE FLAGS THE CODE SHIPS: one per `*_FLAG` constant naming a dotted key, sorted by key. A key declared in two files is one flag, named for its first file in path order.
 * A file that vanishes between the listing and the read holds no flag this tick; the next tick lists it again.
 * @param seams the flags' seams: where the tool's source stands and how it is read
 * @param seams.toolRoot the tool's root, whose `src/` is walked
 * @param seams.read reads a file's text; `readFileSync` as utf8 by default
 * @param seams.list lists a directory's entries; `listDirectory` by default
 * @returns the flags, or `null` when `src/` cannot be listed
 */
export function discoverFlags({ toolRoot = TOOL_ROOT, read = (path) => readFileSync(path, "utf8"), list = listDirectory }: { toolRoot?: string; read?: (path: string) => string; list?: (dir: string) => { name: string; directory: boolean; }[]; } = {}): ShippedFlag[] | null {
  const files = sourcesOrNull(toolRoot, list);
  if (files === null) return null;
  const byKey = new Map<string, ShippedFlag>();
  for (const file of files) {
    const text = readSourceOrNull(toolRoot, file, read);
    if (text !== null) recordFlags(byKey, text, file);
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function sourcesOrNull(toolRoot: string, list: (dir: string) => { name: string; directory: boolean; }[]): string[] | null {
  try {
    return sourcesUnder(join(toolRoot, "src"), toolRoot, list).sort();
  } catch {
    return null;
  }
}

function readSourceOrNull(toolRoot: string, file: string, read: (path: string) => string): string | null {
  try {
    return read(join(toolRoot, file));
  } catch {
    return null;
  }
}

function recordFlags(byKey: Map<string, ShippedFlag>, text: string, file: string): void {
  [...text.matchAll(FLAG_DECLARATION)].forEach((match) => { if (!byKey.has(match[2])) byKey.set(match[2], { name: match[1], key: match[2], file }); });
}

/**
 * @param dir the directory to walk
 * @param root the directory the returned paths are relative to
 * @param list lists a directory's entries
 * @returns every non-test `.ts` or `.mjs` under `dir`, as paths relative to `root`; `node_modules` and `fixtures` are not source
 */
function sourcesUnder(dir: string, root: string, list: (dir: string) => { name: string; directory: boolean; }[]): string[] {
  return list(dir).flatMap(({ name, directory }) => {
    const path = join(dir, name);
    if (directory) return name === "node_modules" || name === "fixtures" ? [] : sourcesUnder(path, root, list);
    return /\.(ts|mjs)$/.test(name) && !name.includes(".test.") ? [relative(root, path)] : [];
  });
}

/**
 * THE VIOLATION, PURE: the shipped flags that no declaration carries and that have no other home. `false` is carried; a key set to anything but a boolean is not (the readers
 * say "not true or false; it is off" for one), so it is reported rather than taken for a decision.
 * No switch row is required to exist, since the declaration is what the code reads and a row is only the means of writing it.
 * @param seams the violation's seams: the shipped flags and the declarations they are read against
 * @param seams.shipped the flags the code ships
 * @param seams.declarations each declaration file's parsed document
 * @param seams.anotherHome the flags that have another home, by key; `FLAGS_WITH_ANOTHER_HOME` by default
 */
export function unsetFlags({ shipped, declarations, anotherHome = FLAGS_WITH_ANOTHER_HOME }: { shipped: readonly ShippedFlag[]; declarations: readonly unknown[]; anotherHome?: Readonly<Record<string, string>>; }): ShippedFlag[] {
  return shipped.filter(({ key }) => !Object.hasOwn(anotherHome, key) && !declarations.some((doc) => declaresKey(doc, key)));
}

/** @returns whether `doc` carries `key` as a boolean, nested (`workers` then `haikuBrief`) or flat (`"routing.haikuDefault"`) */
export function declaresKey(doc: unknown, key: string): boolean {
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) return false;
  const top = doc as Record<string, unknown>;
  if (typeof top[key] === "boolean") return true;
  const [group, name] = key.split(".");
  const nested = top[group];
  return typeof nested === "object" && nested !== null && !Array.isArray(nested) && typeof (nested as Record<string, unknown>)[name] === "boolean";
}

/**
 * The two git facts of a flag: when the pull request that added its key merged, and which one it was. `null` for both when history does not say.
 * The first commit on the first-parent line that changed how often the quoted key occurs in its file is the merge that brought it in; its subject names the pull request.
 * @param flag the flag whose key is searched for
 * @param seams the git runner and the repository it runs in
 * @param seams.toolRoot the repository root git runs in
 * @param seams.run runs a git command and returns its output
 */
export function mergeOf(flag: ShippedFlag, { toolRoot = TOOL_ROOT, run = (args: string[]) => execFileSync("git", args, { cwd: toolRoot, env: sandboxGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }) }: { toolRoot?: string; run?: (args: string[]) => string; } = {}): { mergedAt: string | null; pr: number | null; } {
  const out = flagLogOrNull(flag, run);
  const [first] = out === null ? [] : out.split("\n").filter(Boolean);
  if (first === undefined) return { mergedAt: null, pr: null };
  return mergeFromLogLine(first);
}

function flagLogOrNull(flag: ShippedFlag, run: (args: string[]) => string): string | null {
  try {
    return run(["log", "--first-parent", "--reverse", "-S", `"${flag.key}"`, "--format=%cI%x09%s", "--", flag.file]);
  } catch {
    return null;
  }
}

function mergeFromLogLine(line: string): { mergedAt: string | null; pr: number | null; } {
  const [date, subject = ""] = line.split("\t");
  const pr = /#(\d+)/.exec(subject)?.[1];
  return { mergedAt: /^\d{4}-\d{2}-\d{2}T/.test(date) ? date : null, pr: pr === undefined ? null : Number(pr) };
}

/**
 * THE CANARY STATE, read the way `machinery-flag.ts` reads it: an absent file is empty (no flag has been switched), and a file that will not parse is UNKNOWN, because a state read
 * wrong would forget a flag that is on and report it absent.
 * @param path the canary state's path, `stateEntryPath(CANARY_STATE_FILE)` by default
 */
export function readCanaryState(path: string): CanaryState | { unknown: string; } {
  try {
    return existsSync(path) ? parseCanaryState(readFileSync(path, "utf8")) : emptyCanaryState();
  } catch (cause) {
    return { unknown: `${path} could not be read (${String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160)}), so no canary switch is known` };
  }
}

/**
 * THE OTHER TRACKERS, from a project declaration: each `tracker` entry's repository except the project's own, which is the one keyed `""`. A document with no list names none.
 * @param doc the parsed `project.json`
 */
export function otherTrackerRepos(doc: unknown): string[] {
  const trackers: unknown = (doc as { tracker?: unknown } | null)?.tracker;
  if (!Array.isArray(trackers)) return [];
  return trackers.flatMap((entry: { key?: unknown; repo?: unknown; } | null) => entry?.key !== "" && typeof entry?.repo === "string" ? [entry.repo] : []);
}

/**
 * THE OWED ROWS OF THE OTHER TRACKERS, read one `label` at a time per repository. A refused list of any one is UNKNOWN, never an empty set: a row that was not read cannot be
 * known to be absent.
 * @param repos the repositories of the other declared trackers, each read a `label` at a time
 * @param list the open rows of `repo` that carry `label`, or `{ refused }` with the first line of why they could not be read (`liveOwedRows` by default)
 */
export function owedRowsOf(repos: readonly string[], list: (repo: string, label: string) => OpenRow[] | { refused: string; }): OpenRow[] | { unknown: string; } {
  const rows: OpenRow[] = [];
  for (const repo of repos) {
    const unknown = noteOwedLabels({ repo, list, rows });
    if (unknown !== null) return unknown;
  }
  return rows;
}

/**
 * Adds one repository's owed rows to `rows`. The cause is named in the `unknown`, so the tick's line says why a read failed, not only that it did.
 * @param given the repository, how its rows are listed, and the list to add to
 * @param given.repo the repository whose owed rows are read
 * @param given.list the open rows of `repo` that carry a label, or the refusal
 * @param given.rows the rows read so far, added to in place
 */
function noteOwedLabels({ repo, list, rows }: { repo: string; list: (repo: string, label: string) => OpenRow[] | { refused: string; }; rows: OpenRow[]; }): { unknown: string; } | null {
  for (const label of OWED_LABELS) {
    const refusal = addRowsOfLabel({ repo, label, list, rows });
    if (refusal !== null) return refusal;
  }
  return null;
}

function addRowsOfLabel({ repo, label, list, rows }: { repo: string; label: string; list: (repo: string, label: string) => OpenRow[] | { refused: string; }; rows: OpenRow[]; }): { unknown: string; } | null {
  const listed = list(repo, label);
  if (!Array.isArray(listed)) return { unknown: `the open \`${label}\` rows of ${repo} could not be read (${listed.refused}), so no row there is known to be absent` };
  rows.push(...listed);
  return null;
}

/**
 * The open rows of `repo` that carry `label`, read through the ticket port, which is a connection and not a search. `null` when the read was refused or failed, or when the
 * population is longer than the port holds whole: a list that may be cut is not the whole set. A refused read returns `{ refused }` with the first line of the thrown error, never a bare
 * `null`: the error is the only record of why the read failed (agent-org#1700). `run` is the gate's runner unless a test hands its own, so the refusal is pinned through this read.
 */
export function liveOwedRows(repo: string, label: string, run: (args: string[]) => string = defaultRun): OpenRow[] | { refused: string; } {
  try {
    const nodes: { title: string; body: string | null; labels: { nodes: { name: string; }[]; }; }[] = readRowsByLabel({ label, state: "OPEN", select: "title body labels(first:100){nodes{name}}", run, repo });
    return nodes.map((node) => ({ title: node.title, body: node.body, labels: node.labels.nodes }));
  } catch (cause) {
    return { refused: String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160) };
  }
}

/**
 * THE CANARY VIOLATION, PURE: the canary-homed flags that are absent from `state`, merged more than `CANARY_ABSENT_MS` before `now`, and named by no owed open row, in the home
 * repository or in another declared tracker. A flag the state carries, on or off, is decided and not counted. A merge date git could not give makes the whole answer unknown, because
 * the two-hour test cannot be made for it. A switch row for code in another tracker's repository is filed there, so those rows count too.
 * @param seams the canary violation's seams: the shipped flags, the canary state and the rows that could name a flag
 * @param seams.shipped the flags the code ships
 * @param seams.state the canary state, read the way `machinery-flag.ts` reads it
 * @param seams.openRows the home repository's open rows, or `null` when they could not be read; a null read with a flag past its window is unknown, never a clean list
 * @param seams.otherOwedRows the other trackers' owed rows, asked ONLY for a flag the home rows do not name (a refused read there is unknown)
 * @param seams.now the time of the read, in epoch milliseconds
 * @param seams.merge the flag's two git facts (when its key merged, and which pull request)
 * @param seams.anotherHome the flags that have another home, by key; `FLAGS_WITH_ANOTHER_HOME` by default
 */
export function canaryAbsentFlags({ shipped, state, openRows, otherOwedRows = () => [], now, merge, anotherHome = FLAGS_WITH_ANOTHER_HOME }: {
  shipped: readonly ShippedFlag[]; state: CanaryState; openRows: readonly OpenRow[] | null; otherOwedRows?: () => readonly OpenRow[] | { unknown: string; }; now: number;
  merge: (flag: ShippedFlag) => { mergedAt: string | null; pr: number | null; }; anotherHome?: Readonly<Record<string, string>>;
}): CanaryAbsentFlag[] | { unknown: string; } {
  const past: CanaryAbsentFlag[] = [];
  for (const flag of shipped) {
    const refusal = recordIfPastWindow({ flag, state, anotherHome, now, merge, past });
    if (refusal !== null) return refusal;
  }
  return namelessPastWindow({ past, openRows, otherOwedRows });
}

function recordIfPastWindow({ flag, state, anotherHome, now, merge, past }: {
  flag: ShippedFlag; state: CanaryState; anotherHome: Readonly<Record<string, string>>; now: number;
  merge: (flag: ShippedFlag) => { mergedAt: string | null; pr: number | null; }; past: CanaryAbsentFlag[];
}): { unknown: string; } | null {
  if (!canaryHomed(flag.key, anotherHome) || Object.hasOwn(state.flags, flag.key)) return null;
  const merged = merge(flag);
  if (merged.mergedAt === null) return { unknown: `${flag.key} is absent from ${CANARY_STATE_FILE} and git did not say when it merged, so its two hours cannot be counted` };
  if (now - Date.parse(merged.mergedAt) > CANARY_ABSENT_MS) past.push({ ...flag, ...merged });
  return null;
}

function namelessPastWindow({ past, openRows, otherOwedRows }: {
  past: CanaryAbsentFlag[]; openRows: readonly OpenRow[] | null; otherOwedRows: () => readonly OpenRow[] | { unknown: string; };
}): CanaryAbsentFlag[] | { unknown: string; } {
  if (past.length === 0) return [];
  if (openRows === null) return { unknown: `the open rows could not be read, so the rows that name ${past.map((flag) => `\`${flag.key}\``).join(", ")} are not known` };
  const unnamed = past.filter((flag) => !openRows.some((row) => namesOwedKey(row, flag.key)));
  if (unnamed.length === 0) return [];
  const others = otherOwedRows();
  if ("unknown" in others) return others;
  return unnamed.filter((flag) => !others.some((row) => namesOwedKey(row, flag.key)));
}
