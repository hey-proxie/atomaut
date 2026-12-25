// @ts-check
import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import type { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { providersOfText } from "../ticket-mode/providers/providers.ts";
import type { PickScope } from "../ticket-mode/settings/index.types.ts";
import { realPluginDeps } from "./active.ts";
import { blockOf } from "./concerns.ts";
import { loadEnabled, settingsOfBlock } from "./loader.ts";
import type { PluginCheck, PluginDeps } from "./manifest.ts";
import { messagingChecksOfFile, messagingStateOfFile } from "./messaging-state.ts";
import { defaultCatalog } from "./registry.ts";
import { gateHelpers } from "./reviewing-gate.ts";

/** What the checks run on: this machine's state folder, Pick scope, clones and dependency epic, as the board started with them. */
export type CheckScope = Readonly<{ stateDir: string; pick: PickScope; clones: Readonly<Record<string, string>>; dependencyEpic?: string | null }>;

/** Whose checks to run, and on which host file. */
export type CheckRequest = CheckScope & Readonly<{ hostPath: string; plugin: string | null }>;

/** What a child found: the plugin its checks are of (the messaging plugin's, or null when the project enables none), and the checks. */
export type Found = Readonly<{ provider: string | null; checks: readonly PluginCheck[] }>;

type CheckAnswer = Found | Readonly<{ error: string }>;

const CHECK_PROGRAM = fileURLToPath(import.meta.url);

/**
 * The seams the page's checks run on: this machine's, with no log and nothing placed. The page runs no machine probes of the code host's wrapper (a token mint per App on every load):
 * `atomaut doctor` shows those rows.
 * @param scope what the checks run on: this machine's state folder, Pick scope, clones and dependency epic, as the board started them
 */
export const pageDeps = (scope: CheckScope): PluginDeps => ({ ...realPluginDeps({ reviewing: gateHelpers(), env: process.env, ...scope }), dependencyEpic: scope.dependencyEpic ?? null, log: () => undefined, place: async (): ReturnType<PluginDeps["place"]> => ({ kind: "skipped" }) });

type ChildResult = Readonly<{ status: number | null; stdout: string; stderr: string; stopped: boolean }>;

type Printed = { stdout: string; stderr: string; stopped: boolean };

/** The process groups of the children still running: they end with this process, since a board that stops leaves no checks behind it. */
const running = new Set<number>();

const killRunning = (): void => { for (const pid of running) killGroup(pid); };

/**
 * Kills the process group `pid` leads, and every program in it.
 * @param pid the process id of the group's leader
 */
function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // The group has ended already.
  }
}

/**
 * Runs `request` in a process of its own, `program` (this file, unless a test names another), and answers what it found. A plugin's checks run programs through `spawnSync`, which would hold the board's other requests while they run, and no timer can cut them short. THROWS the checks' own message, or why the process failed or
 * was stopped at `timeoutMs`.
 * @param request whose checks to run, and on which host file
 * @param timeoutMs the time limit in milliseconds, past which the child's process group is killed
 * @param program the file the child runs: this one unless a test names another
 */
export async function foundInChild(request: CheckRequest, timeoutMs: number, program = CHECK_PROGRAM): Promise<Found> {
  const result = await runInGroup([program, JSON.stringify(request)], timeoutMs);
  if (result.status !== 0) throw new Error(failureOf(result, timeoutMs));
  const answer = JSON.parse(result.stdout) as CheckAnswer;
  if ("error" in answer) throw new Error(answer.error);
  return answer;
}

/**
 * Why a child gave no answer: it was stopped at its limit, or the line of what it printed that names the error.
 * @param result how the child ended: its status, what it printed and whether it was stopped
 * @param timeoutMs the time limit it was stopped at, in milliseconds
 */
function failureOf(result: ChildResult, timeoutMs: number): string {
  if (result.stopped) return `the checks were stopped after ${timeoutMs / 1000} seconds`;
  const lines = result.stderr.trim().split("\n");
  return `the checks exited ${result.status}: ${lines.find((line) => /Error/.test(line)) ?? lines.at(-1) ?? ""}`;
}

/**
 * Runs node on `args` in a process group of its own, and kills the whole group, with any program it started, when it runs past `timeoutMs`, or when this process exits before it
 * ends. A child that could not start has no pid, and so no group to kill: `-0` would name this process's own group.
 * @param args the arguments node starts with, the program file first
 * @param timeoutMs the time limit in milliseconds
 */
export function runInGroup(args: readonly string[], timeoutMs: number): Promise<ChildResult> {
  return new Promise((done) => startChildInGroup(args, timeoutMs, done));
}

function startChildInGroup(args: readonly string[], timeoutMs: number, done: (result: ChildResult) => void): void {
  const child = spawn(process.execPath, [...args], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const pid = child.pid;
  if (pid !== undefined) track(pid);
  const printed = collectOutput(child.stdout, child.stderr);
  const timer = setTimeout(() => { printed.stopped = true; if (pid !== undefined) killGroup(pid); }, timeoutMs);
  const end = (result: ChildResult): void => { clearTimeout(timer); if (pid !== undefined) untrack(pid); done(result); };
  child.on("error", (error) => end({ status: null, stdout: printed.stdout, stderr: error.message, stopped: printed.stopped }));
  child.on("close", (status) => end({ status, stdout: printed.stdout, stderr: printed.stderr, stopped: printed.stopped }));
}

/**
 * Keeps what the child prints on each stream, as it prints it.
 * @param stdout the child's standard output
 * @param stderr the child's standard error
 */
function collectOutput(stdout: Readable, stderr: Readable): Printed {
  const printed: Printed = { stdout: "", stderr: "", stopped: false };
  stdout.setEncoding("utf8").on("data", (chunk: string) => { printed.stdout += chunk; });
  stderr.setEncoding("utf8").on("data", (chunk: string) => { printed.stderr += chunk; });
  return printed;
}

/**
 * Holds `pid`'s group until it ends: this process kills it if it exits first.
 * @param pid the process id of the group's leader
 */
function track(pid: number): void {
  if (running.size === 0) process.once("exit", killRunning);
  running.add(pid);
}

/**
 * Lets go of `pid`'s group, which has ended.
 * @param pid the process id of the group's leader
 */
function untrack(pid: number): void {
  if (running.delete(pid) && running.size === 0) process.removeListener("exit", killRunning);
}

/** A plugin may leave a timer or a socket open: the answer is printed, and the process ends. */
async function main(): Promise<void> {
  const answer = await answerOf(process.argv[2] ?? "");
  process.stdout.write(JSON.stringify(answer), () => process.exit(0));
}

/**
 * What the request written in `argument` found, or why it found nothing.
 * @param argument the request as JSON text, from the command line
 */
async function answerOf(argument: string): Promise<CheckAnswer> {
  try {
    return await foundOf(JSON.parse(argument) as CheckRequest);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * What `request` asks for, run here: the messaging plugin's checks, or the named plugin's (none for a plugin the host file does not load).
 * @param request the checks to run, and the plugin they are of: null for the messaging plugin
 */
export async function foundOf(request: CheckRequest): Promise<Found> {
  return request.plugin === null ? messagingOfRequest(request) : { provider: request.plugin, checks: await checksOfRequest(request.plugin, request) };
}

async function checksOfRequest(plugin: string, request: CheckRequest): Promise<readonly PluginCheck[]> {
  const catalog = defaultCatalog();
  const providers = providersOfText(readText(request.hostPath), catalog);
  const deps = pageDeps(request);
  const load = await loadEnabled(providers, catalog, { deps });
  const found = [...load.loaded, ...load.unbuilt].find((candidate) => candidate.plugin.name === plugin);
  const block = found === undefined ? null : blockOf(found.plugin.concern);
  if (found === undefined || block === null) return [];
  return found.module.doctorChecks(settingsOfBlock(providers.blocks[block]), deps);
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * The messaging plugin the project enables and its checks, read here: none when it enables none. The board's process loads neither the project's declaration nor its reader, since the reader is a gate module, which an instance that starts no reviewer never loads.
 * @param request the checks to run, whose host file names the messaging plugin
 */
async function messagingOfRequest(request: CheckRequest): Promise<Found> {
  const state = await messagingStateOfFile(request.hostPath);
  if (state.provider === null || !state.enabled) return { provider: null, checks: [] };
  return { provider: state.provider, checks: await messagingChecksOfFile(request.hostPath, { env: process.env, home: homedir() }) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) void main();
