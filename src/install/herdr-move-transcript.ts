#!/usr/bin/env node
// @ts-check
/**
 * `agent-org herdr-move:transcript <dir>`: write what `agent-org start herdr --move` prints on macOS into `<dir>`, from a stand-in Mac, on any host and without changing it (HEY-20).
 *
 * A11-225's After-merge check asked for the move on the laptop, and no run is on the laptop. This runs the real `start herdr --move` (`service.ts`'s `main`) three times, each on a fresh stand-in Mac
 * (`herdr-move-mac.ts`: launchctl, herdr and `ps` answer from memory), and writes what each prints, stdout and stderr in the order they were printed:
 *
 *   herdr-move-macos.txt                         a server running outside the unit, moved: steps 1 to 4, then the result line
 *   herdr-move-macos-server-never-answers.txt    a unit that starts and a server that never answers in it: steps 1 to 3, then step 4's refusal naming the log and the fix
 *   herdr-move-macos-start-never-settles.txt     a unit whose start never settles, with a 1 s limit: steps 1 and 2, then step 3's time-out message
 *
 * It prints the three paths, one per line, success first. Exit 0; exit 1 when a move did not end within 30 s (its file ends on a line that says so); exit 2 for a refused argument or a directory that cannot be written.
 *
 * NOTHING ON THE HOST CHANGES: no program is run (the stand-in's `run` records and answers), every write but one goes into the stand-in's file map, and the one real write is the unit's log folder, made
 * under a scratch HOME in the temp directory and removed when the move ends. A transcript of a stubbed move shows wording, order and ending only: not launchd, and not a real unsettled wait.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { macStandIn, type MacStandIn } from "./herdr-move-mac.ts";
import { main as serviceMain } from "./service.ts";
import { MS_PER_SECOND, TimeLimitError, withinTime } from "./time-limit.ts";

const OK = 0;
const NOT_ENDED = 1;
const REFUSED = 2;
const USAGE = "usage: agent-org herdr-move:transcript <dir>";
const MOVE_LIMIT_MS = 30_000;
/** The unit's start limit in the third move: short, so the command ends in seconds. The move's own default (60 s) is unchanged. */
const NEVER_SETTLES_LIMIT_MS = 1000;
const OUTSIDE_SERVER = { kind: "elsewhere", where: "process group of pid 4242" } as const;

type Case = Readonly<{ file: string; mac: Omit<MacStandIn, "home">; limitMs?: number }>;

/** The three moves, success first. */
const CASES: readonly Case[] = [
  { file: "herdr-move-macos.txt", mac: { from: OUTSIDE_SERVER } },
  { file: "herdr-move-macos-server-never-answers.txt", mac: { from: { kind: "none" }, afterStart: { kind: "none" } } },
  { file: "herdr-move-macos-start-never-settles.txt", mac: { from: OUTSIDE_SERVER, start: () => new Promise(() => undefined) }, limitMs: NEVER_SETTLES_LIMIT_MS },
];

type Transcript = Readonly<{ lines: string[]; ended: boolean }>;
type Written = Readonly<{ path: string; file: string; ended: boolean }>;

/**
 * Prints the paths of the three transcripts it wrote into the directory `argv` names.
 * @param argv the one directory to write into
 * @param out where the paths, the usage line and a move that did not end are said
 * @returns the exit code
 */
export async function main(argv: string[], out: Pick<Console, "log" | "error"> = console): Promise<number> {
  const dir = directoryOf(argv);
  if (dir === null) return refuse(out);
  const written = await writtenOrRefused(dir, out);
  if (written === null) return REFUSED;
  for (const path of written.paths) out.log(path);
  const { unfinished } = written;
  if (unfinished.length === 0) return OK;
  out.error(`herdr-move:transcript: ${unfinished.join(", ")} did not end within ${MOVE_LIMIT_MS / MS_PER_SECOND}s`);
  return NOT_ENDED;
}

/** The one directory `argv` names, or null for no argument, a second one or a flag. */
function directoryOf(argv: string[]): string | null {
  try {
    const { positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: {} });
    return positionals.length === 1 ? positionals[0] : null;
  } catch {
    return null;
  }
}

/**
 * What `writeHerdrMoveTranscripts` wrote into `dir`, or null after saying through `out` why a file system error (a file where the directory should be, no permission) stopped it.
 * @param dir where the transcripts go
 * @param out where the reason is said
 */
async function writtenOrRefused(dir: string, out: Pick<Console, "error">): Promise<Awaited<ReturnType<typeof writeHerdrMoveTranscripts>> | null> {
  try {
    return await writeHerdrMoveTranscripts(dir);
  } catch (err) {
    return sayCannotWrite(err, dir, out);
  }
}

/** Says through `out` why `dir` cannot be written and returns null, when `err` is a file system error; throws any other. */
function sayCannotWrite(err: unknown, dir: string, out: Pick<Console, "error">): null {
  if (typeof (err as NodeJS.ErrnoException).code !== "string") throw err;
  out.error(`herdr-move:transcript: cannot write into ${dir}: ${(err as Error).message}`);
  return null;
}

function refuse(out: Pick<Console, "error">): number {
  out.error(USAGE);
  return REFUSED;
}

/**
 * Makes `dir` if it is absent, and writes the three transcripts into it, replacing a file of the same name and touching nothing else.
 * @param dir where the transcripts go
 * @param boundMs how long each move has to end; a test passes a short one
 * @returns the absolute path of each transcript in order, and the files of the moves that did not end within the bound
 */
export async function writeHerdrMoveTranscripts(dir: string, boundMs: number = MOVE_LIMIT_MS): Promise<{ paths: string[]; unfinished: string[] }> {
  const target = resolve(dir);
  mkdirSync(target, { recursive: true });
  const written: Written[] = [];
  for (const one of CASES) written.push(await writeTranscript(target, one, boundMs));
  return { paths: written.map(({ path }) => path), unfinished: written.filter(({ ended }) => !ended).map(({ file }) => file) };
}

async function writeTranscript(target: string, one: Case, boundMs: number): Promise<Written> {
  const { lines, ended } = await moveOnScratchHome(one, boundMs);
  const path = join(target, one.file);
  rmSync(path, { force: true });
  writeFileSync(path, `${lines.join("\n")}\n`, { flag: "wx" });
  return { path, file: one.file, ended };
}

/**
 * One move on a fresh stand-in Mac whose HOME is a scratch directory, removed whatever the move does.
 * @param one the move
 * @param boundMs how long it has to end
 */
async function moveOnScratchHome(one: Case, boundMs: number): Promise<Transcript> {
  const home = mkdtempSync(join(tmpdir(), "agent-org-herdr-move-transcript-"));
  try {
    return await moveIn(home, one, boundMs);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/**
 * What `start herdr --move` prints for a move on a stand-in Mac under `home`, or what it printed when it did not end within `boundMs`.
 * @param home the stand-in's HOME
 * @param one the move: its stand-in's options and the unit's start limit
 * @param boundMs how long the move has to end
 */
async function moveIn(home: string, one: Case, boundMs: number): Promise<Transcript> {
  const lines: string[] = [];
  const stand = macStandIn({ ...one.mac, home });
  const deps = one.limitMs === undefined ? stand.deps : { ...stand.deps, limitMs: one.limitMs };
  try {
    await withinTime(boundMs, "the move", serviceMain(["start", "herdr", "--move"], stand.services, printerInto(lines), deps));
    return { lines, ended: true };
  } catch (err) {
    if (!(err instanceof TimeLimitError)) throw err;
    return { lines: [...lines, `herdr-move:transcript: the move did not end within ${boundMs / MS_PER_SECOND}s`], ended: false };
  }
}

const printerInto = (lines: string[]): Pick<Console, "log" | "error"> => ({ log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) });

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
