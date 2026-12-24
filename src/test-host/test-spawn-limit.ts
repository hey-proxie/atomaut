/**
 * library + rstest globalSetup: A UNIT TEST FILE STARTS NO PROGRAM, AND A `*.e2e.test.ts` AT MOST `TEST_SPAWN_LIMIT`, counted as the suite runs.
 *
 * A file that started more when its limit came in is held in `spawn-limits.baseline.json` at the number it was measured at, which only shrinks (`src/packaging/spawn-limits-ratchet.test.ts`): `files`
 * holds the ones that started more than `TEST_SPAWN_LIMIT`, `light` the unit test files that started fewer. It counts programs and not
 * seconds, which differ by machine. The count is on where `ATOMAUT_SPAWN_LIMIT=1`, which `ci.yml`'s `suite` sets; each shard judges the files it ran, and writes what it counted to `.rstest/`.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describeSpawn } from "../lib/spawn-census.ts";
import { RUN_ROOT_ENV, testFileOf } from "./private-tmp.ts";
import { countsDir, SPAWN_LIMIT_ENV } from "./test-spawn-count-preload.ts";

/** The most programs a `*.e2e.test.ts` file that is not in the list may start. A unit test file that is not in it may start none. */
export const TEST_SPAWN_LIMIT = 50;
/** How far over its listed number a file may run. In three runs on one server, 185 of the 190 files that start 30 programs or more started the same number each time, and none differed by more than 10%. */
export const SPAWN_MARGIN_PERCENT = 10;
/**
 * How far over its number a file in the list's `waits` may run. Those files wait on a real lock or server and ask it again until it answers, so a busier machine starts more programs: in five runs they were
 * the only listed files whose number changed on one machine by more than one, by up to 14%, and one differed by 31% between GitHub's machines and a server.
 */
export const SPAWN_WAIT_MARGIN_PERCENT = 50;
/**
 * The fewest programs of room over a number in `light`, where 10% of it is less than one retry. Between two full runs on GitHub's machines, the files under 50 programs whose number changed, changed by 2.
 */
export const LIGHT_SPAWN_ROOM = 2;
export const SPAWN_LIST_FILE = "spawn-limits.baseline.json";
export const SPAWN_COUNTS_FILE = join(".rstest", "spawn-counts.json");
const COMMANDS_NAMED = 4;
const PERCENT = 100;

/** What one test file started: its path from the root, how many programs, and how many of each command, most first. */
export type FileSpawns = { file: string; programs: number; commands: [string, number][] };

/** The committed list: each heavy file's measured number of programs, each light unit test file's, and which of the heavy files wait by asking again. */
export type SpawnList = Readonly<{ files: Readonly<Record<string, number>>; light?: Readonly<Record<string, number>>; waits?: readonly string[] }>;

const END_TO_END = /\.e2e\.test\.(?:ts|tsx|mjs)$/;

/** Whether the test file at `file` is named as one that needs the real thing. */
export const isEndToEnd = (file: string): boolean => END_TO_END.test(file);

/** The most a file measured at `programs` may start, with `percent` of room. */
export const withMargin = (programs: number, percent = SPAWN_MARGIN_PERCENT): number => Math.ceil((programs * (PERCENT + percent)) / PERCENT);

/** The most a unit test file listed in `light` at `programs` may start. */
export const lightLimit = (programs: number): number => Math.max(withMargin(programs), programs + LIGHT_SPAWN_ROOM);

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
  if (problems.length > 0) throw new Error(`test-spawn-limit: a unit test starts no program and a *.e2e.test.ts at most ${TEST_SPAWN_LIMIT}, or the file's number in ${SPAWN_LIST_FILE}:\n${problems.join("\n")}`);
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
  const limit = limitOf(spawns.file, list);
  if (spawns.programs > limit) return [overLimit(spawns, limit)];
  return unneededEntry(spawns, list);
}

/** The most `file` may start: by its number in the `list`'s `files`, else by its kind, and for a unit test by its number in `light`. */
function limitOf(file: string, list: SpawnList): number {
  const heavy = list.files[file];
  if (heavy !== undefined) return Math.max(TEST_SPAWN_LIMIT, withMargin(heavy, roomOf(list, file)));
  if (isEndToEnd(file)) return TEST_SPAWN_LIMIT;
  const light = list.light?.[file];
  return light === undefined ? 0 : lightLimit(light);
}

/** The line for an entry of `file` in `list` that it no longer needs, having started `programs` programs, or none. */
function unneededEntry({ file, programs }: FileSpawns, list: SpawnList): string[] {
  const takeOut = `  ${file} started ${programs} programs and needs no entry any more: take it out of ${SPAWN_LIST_FILE}.`;
  if (programs === 0 && list.light?.[file] !== undefined) return [takeOut];
  if (list.files[file] === undefined || withMargin(programs, roomOf(list, file)) > TEST_SPAWN_LIMIT) return [];
  if (programs === 0 || isEndToEnd(file)) return [takeOut];
  return [`  ${file} started ${programs} programs, too few for \`files\`: move its entry to \`light\` in ${SPAWN_LIST_FILE}, at ${programs}.`];
}

function overLimit({ file, programs, commands }: FileSpawns, limit: number): string {
  const most = commands.slice(0, COMMANDS_NAMED).map(([command, count]) => `${command} ${count}`).join(", ");
  if (limit === 0) return `  ${file} started ${programs} programs, and a unit test starts none (most: ${most}). Hand the decision its facts, or move the case that needs the real thing to a \`*.e2e.test.ts\`.`;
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
