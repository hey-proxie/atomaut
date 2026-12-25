// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: gate-snapshot-read -- what the gate last stored of the open pull requests, the open rows and the board, with the age of each
/**
 * (agent-org#1517) A MANAGER READS THE GATE'S SNAPSHOT FOR A LIST, NOT THE API. The gate reads the open pull requests, the open rows and the board
 * once a tick and stores them on this host (`open-prs-memory.json` and `gate-conditional/kept-reads.json` in the state directory, the newest file of
 * `runs/board-snapshots`). A manager's `pr list` or `issue list` re-reads the same lists through the API, and `plugins/github/wrapper/gh` refuses it for that reason.
 * This reader is the answer that refusal names: it prints what is stored and how old it is, and it makes NO `gh` call (control f).
 *
 *   gate-snapshot-read prs   --repo <owner/name>           the open pull requests the gate last read whole, with their titles
 *   gate-snapshot-read rows  --repo <owner/name>           the open rows the gate last read, with their titles
 *   gate-snapshot-read rows  --repo <owner/name> --json    the same rows as ONE JSON object: each row's number, title, labels and body as stored, and the read's instant and age
 *   gate-snapshot-read board                                the newest board snapshot's path
 *
 * A SNAPSHOT THAT CANNOT BE READ IS SAID, NEVER A LIST: a missing, unreadable or unnamed store prints its reason and exits 1, because an empty list
 * would read as "nothing is open". The age is the time since the gate's read, not since this command ran; a snapshot the gate has not refreshed
 * for a while still prints its age, and the caller decides whether that is too old for its question.
 *
 * `--state <dir>` and `--root <dir>` name the state directory and the checkout whose `runs/board-snapshots` is read, for a test or an operator; by
 * default the state directory is the host's (`stateEntryPath`) and the checkout is the working directory's.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { snapshotDirFor } from "../board/board-snapshot-scope.ts";
import { GATE_VALIDATORS_DIR } from "../gh/gh-conditional.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { readPrList } from "../pulls/pr-list-memory.ts";

/** The open pull requests' store: `pr-list-memory.ts`, written whole by the gate's read (`work-gate/reads.ts`'s `OPEN_PRS_MEMORY`). */
export const OPEN_PRS_STORE = "open-prs-memory.json";
/** The gate's kept reads: `rows` per repository, `{ signature, readAt, rows }`, written by the conditional open-rows read (`work-gate/reads.ts`). */
export const KEPT_READS_STORE = "kept-reads.json";

/** A stored open row whole, as `rows --json` prints it. `labels` is the names in stored order, `null` when the store has no list; `body` is the stored text, `null` (never "") when it has none. */
export type StoredRow = { number: unknown; title: string; labels: string[] | null; body: string | null; };

export type SnapshotRead =
  | { ok: true; source: string; readAtMs: number; items: string[]; stored?: StoredRow[]; }
  | { ok: false; source: string; reason: string; };

const titled = (item: { number?: unknown; title?: unknown; }) => `#${String(item.number)} ${typeof item.title === "string" ? item.title : ""}`.trimEnd();

const stored = (row: { number?: unknown; title?: unknown; labels?: unknown; body?: unknown; }): StoredRow => ({
  number: row.number,
  title: typeof row.title === "string" ? row.title : "",
  labels: Array.isArray(row.labels) ? row.labels.map((label) => String(label?.name ?? label)) : null,
  body: typeof row.body === "string" ? row.body : null,
});

const USAGE = "usage: atomaut gate-snapshot-read <prs|rows|board> [--repo <owner/name>] [--state <dir>] [--root <dir>] [--json]";

/**
 * The command. Returns the exit status; prints to stdout and stderr only. Nothing here calls `gh`: the stores are files the gate wrote.
 * @param argv the arguments after the command name: what to read and its flags
 * @param options what the run reads the time, the environment and the checkout from
 * @param options.nowMs the instant ages are measured from
 * @param options.env the environment, whose `GH_REPO` names the repository when `--repo` does not
 * @param options.root the checkout whose `runs/board-snapshots` is read
 * @returns the exit status
 */
export function main(argv: readonly string[], { nowMs = Date.now(), env: environment = process.env, root = process.cwd() }: { nowMs?: number; env?: NodeJS.ProcessEnv; root?: string; } = {}): number {
  const [what, ...rest] = argv;
  const misuse = usageMisuse(what, rest);
  if (misuse !== null) return exitWithStderr(`${misuse}\n`, 2);
  const repository = flagValue(rest, "--repo") ?? environment.GH_REPO;
  if (isRepositoryMissing(what, repository)) return exitWithStderr(`gate-snapshot-read ${what}: name the repository with --repo <owner/name>\n${USAGE}\n`, 2);
  const read = what === "board" ? readBoard({ dir: snapshotDirFor(flagValue(rest, "--root") ?? root) }) : readStoreFromState({ what, rest, repo: repository!, nowMs });
  return printRead({ what, read, json: rest.includes("--json"), nowMs });
}

/**
 * The lines of a read on stdout (or the refusal on stderr): status 0 for a list, 1 for a snapshot that cannot be read.
 * @param given what was read, the read or the refusal, whether `--json` was asked, and the instant ages are measured from
 * @param given.what the argument naming what to read
 * @param given.read the read, or the message that the state directory is not known
 * @param given.json whether `--json` was asked
 * @param given.nowMs the instant the age is measured from
 */
function printRead({ what, read, json, nowMs }: { what: string; read: SnapshotRead | string; json: boolean; nowMs: number; }): number {
  if (typeof read === "string") return exitWithStderr(read, 1);
  const lines = renderRead(what, read, nowMs);
  if (!read.ok) return exitWithStderr(`${lines.join("\n")}\n`, 1);
  process.stdout.write(json ? `${renderRowsJson(read, nowMs)}\n` : `${lines.join("\n")}\n`);
  return 0;
}

function exitWithStderr(text: string, status: number): number {
  process.stderr.write(text);
  return status;
}

function flagValue(rest: readonly string[], name: string): string | undefined {
  const at = rest.indexOf(name);
  return at === -1 ? undefined : rest[at + 1];
}

/**
 * The refusal for a `what` or `--json` the command does not take, or `null` when the arguments are one it takes.
 * `--json` is for rows only: `prs` and `board` refuse it rather than ignore it, so a caller that asks them for
 * JSON is told so.
 * @param what the argument naming what to read
 * @param rest the remaining arguments
 * @returns the whole message to print, or `null`
 */
function usageMisuse(what: string, rest: readonly string[]): string | null {
  if (!["prs", "rows", "board"].includes(what)) return USAGE;
  if (rest.includes("--json") && what !== "rows") return `gate-snapshot-read ${what}: --json is for rows only\n${USAGE}`;
  return null;
}

/**
 * Whether `what` needs a repository named and `repo` is not one: `board` reads the host's own snapshots and names none.
 * @param what the argument naming what to read
 * @param repository the repository named by `--repo` or the environment, if any
 * @returns whether the run must refuse for want of a repository
 */
function isRepositoryMissing(what: string, repository: string | undefined): boolean {
  return what !== "board" && (repository === undefined || !/^[^/\s]+\/[^/\s]+$/.test(repository));
}

/**
 * The store `what` reads from the state directory named by `--state`, or the host's, or the message that the directory is not known.
 * @param given what to read, the arguments after the command name, the repository and the instant ages are measured from
 * @param given.what the argument naming what to read
 * @param given.rest the remaining arguments, whose `--state` names the directory
 * @param given.repo the repository named by the caller
 * @param given.nowMs the instant the age is measured from
 */
function readStoreFromState({ what, rest, repo, nowMs }: { what: string; rest: readonly string[]; repo: string; nowMs: number; }): SnapshotRead | string {
  const stateDirectory = stateDirectoryFor(flagValue(rest, "--state"));
  if ("error" in stateDirectory) return `gate-snapshot-read: the state directory is not known here: ${(stateDirectory.error as Error).message.split("\n", 1)[0]}\n`;
  return readOpenStore({ what, stateDir: stateDirectory.dir, repo, nowMs });
}

function stateDirectoryFor(given: string | undefined): { dir: string; } | { error: unknown; } {
  try {
    return { dir: given ?? stateEntryPath("") };
  } catch (error) {
    return { error };
  }
}

/**
 * The store `what` reads from the state directory: the open pull requests' or the open rows' kept read.
 * @param store what to read, the state directory to read it from, the repository the caller has checked and the instant ages are measured from
 * @param store.what the argument naming what to read
 * @param store.stateDir the host's state directory
 * @param store.repo the repository named by the caller, which has checked it
 * @param store.nowMs the instant ages are measured from
 * @returns the store's read
 */
function readOpenStore(store: { what: string; stateDir: string; repo: string; nowMs: number; }): SnapshotRead {
  return store.what === "prs"
    ? readOpenPrs({ path: join(store.stateDir, OPEN_PRS_STORE), repo: store.repo, nowMs: store.nowMs })
    : readOpenRows({ path: join(store.stateDir, GATE_VALIDATORS_DIR, KEPT_READS_STORE), repo: store.repo });
}

/**
 * `rows --json`: one object with the instant the store was read at and its age (never negative, as the header's), and each stored row whole.
 * @param read the successful read whose stored rows are printed
 * @param nowMs the instant the age is measured from
 */
export function renderRowsJson(read: Extract<SnapshotRead, { ok: true; }>, nowMs: number): string {
  return JSON.stringify({ source: read.source, readAt: new Date(read.readAtMs).toISOString(), ageMs: Math.max(0, nowMs - read.readAtMs), rows: read.stored ?? [] });
}

/**
 * The lines the command prints for one read: a header that says the age, then one line per item; or the reason, which is the whole answer when there is none.
 * @param what the argument naming what was read
 * @param read the read, successful or not
 * @param nowMs the instant the age is measured from
 */
export function renderRead(what: string, read: SnapshotRead, nowMs: number): string[] {
  if (!read.ok) return [`gate-snapshot-read ${what}: no snapshot (${read.reason}) in ${read.source}`];
  const at = new Date(read.readAtMs).toISOString().replace(/\.\d{3}Z$/, "Z");
  return [`${what} from the gate's snapshot in ${read.source}: read ${at}, ${ageText(nowMs - read.readAtMs)} ago, ${read.items.length} item(s)`, ...read.items];
}

/**
 * `4 min 12 s` for an age, never a negative one: a snapshot read after this instant (a clock that moved) is said to be read `0 s` ago.
 * @param ageMs the time since the snapshot was read, in milliseconds
 */
export function ageText(ageMs: number): string {
  const seconds = Math.max(0, Math.floor(ageMs / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/**
 * The newest board snapshot under `dir` (by its file's time), named by path: its age is the file's, and the board is read from it by the caller.
 * @param given the directory to search
 * @param given.dir the board snapshot directory of the checkout
 */
export function readBoard({ dir }: { dir: string; }): SnapshotRead {
  if (!existsSync(dir)) return { ok: false, source: dir, reason: "missing: no board snapshot directory" };
  const files = readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => ({ path: join(dir, name), at: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  if (files.length === 0) return { ok: false, source: dir, reason: "missing: no board snapshot in it" };
  return { ok: true, source: files[0].path, readAtMs: files[0].at, items: [files[0].path] };
}

/**
 * The open rows the gate last read for `repo` from its kept reads. Written only while the conditional read is on, so a missing entry says so.
 * @param given the kept reads file and the repository to read
 * @param given.path the kept reads file in the state directory
 * @param given.repo the repository whose open rows are read
 */
export function readOpenRows({ path, repo }: { path: string; repo: string; }): SnapshotRead {
  const parsed = keptReadsOf(path);
  if ("error" in parsed) {
    const code = (parsed.error as NodeJS.ErrnoException).code;
    return { ok: false, source: path, reason: code === "ENOENT" ? "missing: no kept reads" : `unreadable: ${(parsed.error as Error).message.split("\n", 1)[0]}` };
  }
  const rows = parsed.kept?.[repo]?.rows;
  if (rows === undefined) return { ok: false, source: path, reason: `missing: no open rows kept for ${repo}` };
  if (!Array.isArray(rows?.rows) || !Number.isFinite(rows.readAt)) return { ok: false, source: path, reason: `unreadable: the open rows kept for ${repo} are not a list with an instant` };
  return { ok: true, source: path, readAtMs: rows.readAt, items: rows.rows.map(titled), stored: rows.rows.map(stored) };
}

function keptReadsOf(path: string): { kept: any; } | { error: unknown; } {
  try {
    return { kept: JSON.parse(readFileSync(path, "utf8")) };
  } catch (error) {
    return { error };
  }
}

/**
 * The open pull requests the gate last read whole for `repo`, or why there are none. A remembered list is kept whole, so its instant is the read's.
 * @param given the store file, the repository and the instant ages are measured from
 * @param given.path the open pull requests' store file
 * @param given.repo the repository whose pull requests are read
 * @param given.nowMs the instant the read is judged at
 */
export function readOpenPrs({ path, repo, nowMs }: { path: string; repo: string; nowMs: number; }): SnapshotRead {
  const read = readPrList({ path, repo, nowMs, maxAgeMs: Infinity });
  if (!read.ok) return { ok: false, source: path, reason: `${read.reason}: ${read.detail}` };
  return { ok: true, source: path, readAtMs: read.readAtMs, items: read.prs.map(titled) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) process.exitCode = main(process.argv.slice(2));
