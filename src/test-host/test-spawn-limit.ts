/**
 * library + rstest globalSetup: A TEST FILE STARTS AT MOST `TEST_SPAWN_LIMIT` PROGRAMS, counted as the suite runs.
 *
 * A file that starts more is held in `spawn-limits.baseline.json` at the number it was measured at, which only shrinks (`src/packaging/spawn-limits-ratchet.test.ts`). It counts programs and not
 * seconds, which differ by machine. The count is on where `ATOMAUT_SPAWN_LIMIT=1`, which `ci.yml`'s `suite` sets; each shard judges the files it ran, and writes what it counted to `.rstest/`.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describeSpawn } from "../lib/spawn-census.ts";
import { RUN_ROOT_ENV, testFileOf } from "./private-tmp.ts";
import { countsDir, SPAWN_LIMIT_ENV } from "./test-spawn-count-preload.ts";

/** The most programs a test file that is not in the list may start. */
export const TEST_SPAWN_LIMIT = 50;
/** How far over its listed number a file may run. In three runs on one server, 185 of the 190 files that start 30 programs or more started the same number each time, and none differed by more than 10%. */
export const SPAWN_MARGIN_PERCENT = 10;
/**
 * How far over its number a file in the list's `waits` may run. Those files wait on a real lock or server and ask it again until it answers, so a busier machine starts more programs: in five runs they were
 * the only listed files whose number changed on one machine by more than one, by up to 14%, and one differed by 31% between GitHub's machines and a server.
 */
export const SPAWN_WAIT_MARGIN_PERCENT = 50;
export const SPAWN_LIST_FILE = "spawn-limits.baseline.json";
export const SPAWN_COUNTS_FILE = join(".rstest", "spawn-counts.json");
const COMMANDS_NAMED = 4;
const PERCENT = 100;

/** What one test file started: its path from the root, how many programs, and how many of each command, most first. */
export type FileSpawns = { file: string; programs: number; commands: [string, number][] };

/** The committed list: each file's measured number of programs, and which of those files wait by asking again. */
export type SpawnList = Readonly<{ files: Readonly<Record<string, number>>; waits?: readonly string[] }>;

/** The most a file measured at `programs` may start, with `percent` of room. */
export const withMargin = (programs: number, percent = SPAWN_MARGIN_PERCENT): number => Math.ceil((programs * (PERCENT + percent)) / PERCENT);

/** The room `file` has over its number in `list`, in percent. */
const roomOf = (list: SpawnList, file: string): number => (list.waits?.includes(file) ? SPAWN_WAIT_MARGIN_PERCENT : SPAWN_MARGIN_PERCENT);

/** The command of a counted `line`; one a killed process left half written still counts as a program, under no name. */
const nameOrUnknown = (line: string): string => {
  try { return commandOf(line); } catch { return "unknown"; }
};

function commandOf(line: string): string {
  const [program, argv] = JSON.parse(line) as [string, string[]];
  const { cmd, sub } = describeSpawn(program, argv);
  return cmd === "git" && sub !== undefined ? `${cmd} ${sub}` : cmd;
}

/** rstest's globalSetup entry, after `private-tmp.ts`, which names the run root; the teardown judges the run, and rstest fails a run whose teardown throws. */
export default function setup(): (() => void) | undefined {
  const runRoot = process.env[RUN_ROOT_ENV];
  if (process.env[SPAWN_LIMIT_ENV] !== "1" || !runRoot) return undefined;
  process.env[SPAWN_LIMIT_ENV] = runRoot;
  mkdirSync(countsDir(runRoot));
  const root = process.cwd();
  return () => judgeRun(countsDir(runRoot), root);
}

function judgeRun(dir: string, root: string): void {
  const files = readdirSync(dir).sort().map((name) => spawnsIn(dir, name));
  rmSync(dir, { recursive: true, force: true });
  writeCounts(root, files);
  const problems = spawnProblems(files, listedIn(root));
  if (problems.length > 0) throw new Error(`test-spawn-limit: a test file starts at most ${TEST_SPAWN_LIMIT} programs, or its number in ${SPAWN_LIST_FILE}:\n${problems.join("\n")}`);
}

/**
 * One line for each file that started more than it may, and for each listed file that no longer needs its entry.
 * @param files what each test file of the run started
 * @param list the committed list
 */
export function spawnProblems(files: readonly FileSpawns[], list: SpawnList): string[] {
  return files.flatMap((spawns) => judged(spawns, list));
}

function judged(spawns: FileSpawns, list: SpawnList): string[] {
  const [listed, room] = [list.files[spawns.file], roomOf(list, spawns.file)];
  const limit = Math.max(TEST_SPAWN_LIMIT, listed === undefined ? 0 : withMargin(listed, room));
  if (spawns.programs > limit) return [overLimit(spawns, limit)];
  if (listed === undefined || withMargin(spawns.programs, room) > TEST_SPAWN_LIMIT) return [];
  return [`  ${spawns.file} started ${spawns.programs} programs and needs no entry any more: take it out of ${SPAWN_LIST_FILE}.`];
}

function overLimit({ file, programs, commands }: FileSpawns, limit: number): string {
  const most = commands.slice(0, COMMANDS_NAMED).map(([command, count]) => `${command} ${count}`).join(", ");
  return `  ${file} started ${programs} programs, and its limit is ${limit} (most: ${most}). Start fewer: ${helperFor(commands[0]!)}.`;
}

function helperFor([command]: [string, number]): string {
  if (/^git\b/.test(command)) return "build the repository once and give each case a copy with `copiedRepository` (src/lib/copied-repository-fixture.ts), not `git` commands each time";
  if (command === "node") return "call the code directly, and keep one real start with `runNode` (src/lib/canary-run-fixture.ts)";
  return "stand in for the program in the test's own process, and keep one real start";
}

function spawnsIn(dir: string, name: string): FileSpawns {
  const lines = readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean);
  const counts = new Map<string, number>();
  for (const command of lines.map(nameOrUnknown)) counts.set(command, (counts.get(command) ?? 0) + 1);
  return { file: testFileOf(name), programs: lines.length, commands: [...counts].sort(([, a], [, b]) => b - a) };
}

function listedIn(root: string): SpawnList {
  try {
    return JSON.parse(readFileSync(join(root, SPAWN_LIST_FILE), "utf8")) as SpawnList;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { files: {} };
    throw error;
  }
}

/** Leaves under `root` the count of each of `files`, which is what the owner reads the spread between runs from. */
function writeCounts(root: string, files: readonly FileSpawns[]): void {
  mkdirSync(join(root, ".rstest"), { recursive: true });
  writeFileSync(join(root, SPAWN_COUNTS_FILE), JSON.stringify(Object.fromEntries(files.map(({ file, programs }) => [file, programs]))));
}
