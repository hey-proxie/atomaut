/**
 * Test support: starts the programs of the command table for real, with a flag none of them has.
 *
 * A program that lost its start loads, does nothing and exits 0. One that starts refuses the flag, says how it is used, or says what it lacks.
 * Nothing it does can reach further: node's permission mode refuses it every write, `no-network-preload.ts` every port and connection, and `git` is the one program on its `PATH`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { COMMANDS } from "../../commands.ts";
import { layFixtureProject } from "../../test-host/test-host.ts";
import type { ProgramEnd, ProgramGroup, StartOutcome } from "./programs-start.test.support.types.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const NO_NETWORK = new URL("../../test-host/stand-ins/no-network-preload.ts", import.meta.url).href;
const START_MS = 30_000;
/** What is written when a file could not even be loaded: that says nothing about its start. */
const NOT_LOADED = /ProjectDeclarationRefusalError|ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError/;
/** The folders of `src/commands/` whose commands handle a piece of work, from its ticket to the trunk. */
const WORK_FOLDERS = /^commands\/(?:ticket-mode|worktree|pulls|queue|trunk|board|outside)\//;

/**
 * Every program of the group starts. The groups share the table, since one test file may start only so many programs.
 * @param group which programs
 */
export function assertGroupStarts(group: ProgramGroup): void {
  const programs = [...new Set(Object.values(COMMANDS))].filter((program) => groupOf(program) === group);
  assert.ok(programs.length > 25, "the table is read");
  const silent = startEach(programs.map((program) => resolve(SRC, program))).filter(({ outcome }) => outcome !== "started");
  assert.deepEqual(silent, []);
}

/**
 * The group a program is in. Each is in one, so a program added to the table is always started.
 * @param program the program, as the table names it
 */
function groupOf(program: string): ProgramGroup {
  if (!program.startsWith("commands/")) return "started by path";
  return WORK_FOLDERS.test(program) ? "work" : "host and reports";
}

/**
 * Starts each file with the unknown flag and says what became of it.
 * @param files the files, as absolute paths
 */
export function startEach(files: readonly string[]): StartOutcome[] {
  const directory = mkdtempSync(join(tmpdir(), "programs-start-"));
  try {
    const environment = environmentIn(directory);
    return files.map((file) => ({ file, outcome: outcomeOf(file, environment) }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * The whole environment a program gets: `git` alone on its `PATH`, an empty home, and a project of its own.
 * @param directory the empty directory it is made in
 */
function environmentIn(directory: string): NodeJS.ProcessEnv {
  const [path, project] = [join(directory, "bin"), join(directory, "project")];
  for (const folder of [path, project]) mkdirSync(folder);
  symlinkSync(gitBinary(), join(path, "git"));
  const hostFile = layFixtureProject(ROOT, project);
  turnMessagingOn(join(project, ".agent-org", "project.json"));
  return { PATH: path, HOME: directory, ATOMAUT_HOST: hostFile };
}

/** Where `git` is. The programs get it alone, and not the rest of the folder it is in. */
function gitBinary(): string {
  const found = (process.env.PATH ?? "").split(":").map((folder) => join(folder, "git")).find((path) => existsSync(path));
  assert.ok(found !== undefined, "this machine has no git");
  return found;
}

/**
 * `messaging:watch` is rightly silent in a project that has no messaging, which would look like a program that does not start.
 * @param declaration the project's `project.json`
 */
function turnMessagingOn(declaration: string): void {
  const declared = JSON.parse(readFileSync(declaration, "utf8"));
  writeFileSync(declaration, JSON.stringify({ ...declared, messaging: { provider: "voice" } }));
}

/**
 * Whether the file started, did nothing, or could not be loaded.
 * @param file its absolute path
 * @param environment the whole environment it gets
 */
function outcomeOf(file: string, environment: NodeJS.ProcessEnv): StartOutcome["outcome"] {
  const { status, said } = startProgram(file, environment);
  if (status === null || NOT_LOADED.test(said)) return `not loaded: ${said.slice(0, 600)}`;
  return said === "" && status === 0 ? "did nothing" : "started";
}

/**
 * Starts the file with the unknown flag, held back from everything outside it.
 * @param file its absolute path
 * @param environment the whole environment it gets
 * @returns its exit code, null when it had to be stopped, and all it wrote
 */
export function startProgram(file: string, environment: NodeJS.ProcessEnv): ProgramEnd {
  const argv = ["--permission", "--allow-fs-read=*", "--allow-child-process", "--no-warnings", `--import=${NO_NETWORK}`, file, "--no-such-flag"];
  const run = spawnSync(process.execPath, argv, { cwd: environment.HOME, encoding: "utf8", env: environment, timeout: START_MS });
  return { status: run.status, said: `${run.stdout}${run.stderr}` };
}
