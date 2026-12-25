#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: herdr:restart-check -- restart a scratch herdr under two stand-in runs and see the board's own restart pass resume them, writing what it saw into a directory, without touching the host's herdr
/**
 * `atomaut herdr:restart-check <dir>`: restart a scratch herdr under two stand-in runs, run the board's own restart pass over them, and write what it saw into `<dir>` (HEY-32).
 *
 * A11-279's After-merge check asked for a deliberate restart of the host's herdr with live runs. A verifier run cannot do that: it lives in `atomaut-herdr.service`'s own cgroup, so the restart ends it and every
 * live run. This starts a herdr of its own in a transient user unit, with its HOME and XDG folders in a temporary directory, and restarts that unit instead. Only the outside is scratch: the pass is
 * `readRestart` and `resumeAfterRestart` over a real pool context, and the card and log lines are the ones the board writes.
 *
 * A STAND-IN is a shell script named `claude`, because herdr lists a pane as an agent only for a program it knows. It shows the screen of an interrupted session, keeps every line it is sent in `prompts.txt`, and writes
 * no outcome. It reports to herdr the command that resumes it, `env KEY=value … <stand-in> --resume <id>`: herdr 0.9.3 restores a pane from that command and not from the `--env` the pane was opened with, so
 * without the variables on the command the pass would start the run again instead of prompting it.
 *
 * It writes `runs.json` (each run before and after), `cards.txt`, `log.txt`, `serve-status.txt` (`tailscale serve status`, only read, and only on a host whose exposure serves) and `summary.txt`, and prints the summary and then `<dir>`.
 * Exit 0 when the pass saw a herdr restart and each run was sent the prompt once, with its card line and one log line. Exit 1 otherwise, with the reason on stderr. Exit 2 for no directory, more than one,
 * one that is not empty, or one that cannot be written. The serve status is reported and does not decide the exit code.
 *
 * WHICH SERVES TO EXPECT IS THE HOST'S EXPOSURE'S TO SAY (HEY-243), not the presence of a `tailscale` program: its `ports()` names the page's port and the terminals', or is null for a host that serves on loopback only,
 * where no `tailscale` is run and the report says that no serve is expected. An exposure that cannot be read is reported with its reason. In each case the serve line is a report and never the verdict.
 *
 * NOTHING OF THE HOST'S HERDR IS CHANGED: `herdr-restart-scratch.ts` says how the scratch one is kept apart from it. SIGINT, SIGTERM and SIGHUP end the check, which then takes its unit and temporary directory with it.
 * A process killed outright leaves the unit to its own time limit, and the temporary directory where it is.
 */
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import type { Exposure, ServedPorts } from "../../plugins/contracts/exposure.ts";
import { hostExposure } from "../../plugins/host-exposure.ts";
import { resumeLine } from "../../ticket-mode/board-view/run-reason.ts";
import { defaultGit } from "../../ticket-mode/worktree-ready/worktree.ts";
import { newPoolContext } from "../../ticket-mode/pool/pool-context.ts";
import type { PoolDeps } from "../../ticket-mode/pool/pool-seams.types.ts";
import type { PoolContext } from "../../ticket-mode/pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../../ticket-mode/pool/pool-herdr.ts";
import { LIVE_RESTART_READS, readRestart, readScreen, RESTARTS_FILE, RESUME_PROMPT, resumeAfterRestart } from "../../ticket-mode/pool-resume/pool-resume.ts";
import { runPlace } from "../../ticket-mode/pool/pool-state.ts";
import { emptyQueue } from "../../ticket-mode/queue-store/queue.ts";
import { enqueue, replace, type Entry, type Queue } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { livePaneEnv, runEnvOf } from "../../ticket-mode/run-environment/run-env.ts";
import { parseTicketSettings } from "../../ticket-mode/settings/settings.ts";
import type { Ticket } from "../../ticket-mode/ticket-source/source.ts";
import { directoryOf, replaceFile } from "../shell-command/dir-command.ts";
import {
  asked, awaitAnswer, CheckFailed, lookFor, LOOK_MS, poolHerdr, refusalFrom, restartUnit, runProgram, scratchIn, STARTED, startUnit, stopUnit, unitStart, prepare, reasonOf,
  type RestartCheckSeams, type Scratch,
} from "./herdr-restart-scratch.ts";
import type { ScratchResult } from "./herdr-scratch.ts";
import { whichOn } from "../onboard.ts";

/** An agent as `agent list` gives it: only the workspace is read, the rest is written to the evidence as it came. */
type AgentRow = Readonly<{ workspace_id?: string }>;

/** What one stand-in run showed at one moment. */
type RunState = Readonly<{ agent: unknown; screen: string | null; entry: Entry; prompts: readonly string[] }>;

/** What the restart and the board's pass over it showed. */
type Observation = Readonly<{
  herdrStartedAt: Readonly<{ before: string | null; after: string | null }>;
  runs: Readonly<Record<string, Readonly<{ before: RunState; after: RunState }>>>;
  log: readonly string[];
}>;

const COMMAND = "herdr:restart-check";
const USAGE = `usage: atomaut ${COMMAND} <dir>  (a directory that is absent or empty)`;
/** The stand-in runs' ticket keys, which no tracker has. */
const KEYS = ["HRC-1", "HRC-2"] as const;
/** What the host's exposure says to expect of `tailscale serve status`: the ports it serves on, none when it serves on loopback only, or why it could not be read. */
type Expected = Readonly<{ ports: ServedPorts | null } | { unreadable: string }>;
/** What the report says of the serves: the text of `serve-status.txt`, and the serve line of the summary. */
type ServeReport = Readonly<{ status: string; line: string }>;
const LOOPBACK_ONLY = "no serve is expected: this host's exposure serves on loopback only";
/** How the summary says that something held, or did not. */
const IN_WORDS: ReadonlyMap<boolean, string> = new Map([[true, "yes"], [false, "no"]]);
/**
 * Runs the check, writing into the directory `argv` names.
 * @param argv the command line after the command's name: one directory
 * @param seams what a test replaces
 * @returns what to print and the exit code
 */
export async function main(argv: string[], seams: RestartCheckSeams = {}): Promise<ScratchResult> {
  const named = directoryOf(argv);
  if (named === null || named === "") return { code: 2, out: "", err: USAGE };
  const dir = resolve(named);
  const refused = refusalOf(dir);
  if (refused !== null) return { code: 2, out: "", err: `${COMMAND}: ${refused}` };
  const herdrPath = whichOn("herdr", seams.env ?? process.env);
  return herdrPath === null ? notStarted("herdr is not on PATH") : await checkedIn(dir, herdrPath, seams);
}

/** Why `dir` cannot hold the evidence, or null once it is there and empty. */
function refusalOf(dir: string): string | null {
  try {
    return madeEmpty(dir);
  } catch (error) {
    return `cannot write into ${dir}: ${messageOf(error)}`;
  }
}

/** Makes `dir`, and throws when it cannot be made or written into. @returns why it is not an empty directory, or null */
function madeEmpty(dir: string): string | null {
  if (existsSync(dir) && !statSync(dir).isDirectory()) return `${dir} is not a directory`;
  mkdirSync(dir, { recursive: true });
  accessSync(dir, constants.W_OK | constants.X_OK);
  return readdirSync(dir).length === 0 ? null : `${dir} is not empty: name an absent or empty directory`;
}

/** What `error` says. */
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The result of a check whose scratch herdr never started, with `why`. */
const notStarted = (why: string): ScratchResult => ({ code: 1, out: "no run was resumed", err: `scratch herdr was not started: ${why}` });

/**
 * Makes the scratch herdr, checks it into `dir`, and removes its temporary directory however the check went.
 * @param dir where the evidence goes
 * @param herdrPath the herdr program
 * @param seams what a test replaces
 */
async function checkedIn(dir: string, herdrPath: string, seams: RestartCheckSeams): Promise<ScratchResult> {
  const expected = await expectedServes(seams);
  const scratch = scratchIn(herdrPath, seams);
  try {
    return await startedAndChecked(dir, scratch, expected);
  } finally {
    rmSync(scratch.tmp, { recursive: true, force: true });
  }
}

/** What the host's exposure says to expect: the one of `seams`, else `hostExposure` over the command's environment. Only its `ports()` is asked: nothing is served, unserved or claimed. */
async function expectedServes(seams: RestartCheckSeams): Promise<Expected> {
  try {
    const exposure: Pick<Exposure, "ports"> = await (seams.exposure ?? (() => hostExposure(seams.env ?? process.env)))();
    return { ports: exposure.ports() };
  } catch (error) {
    return { unreadable: messageOf(error) };
  }
}

/** Starts the herdr of `scratch`, checks it into `dir` with what is `expected` of the serves, and stops its unit. */
async function startedAndChecked(dir: string, scratch: Scratch, expected: Expected): Promise<ScratchResult> {
  prepare(scratch);
  const refused = await startUnit(scratch);
  return refused === null ? await stoppingAfter(scratch, () => checkStarted(dir, scratch, expected)) : await abandoned(scratch, refused);
}

/** Stops the unit of `scratch` all the same, as `systemd-run` can give up on a unit systemd has taken, and says why it was `refused`. */
async function abandoned(scratch: Scratch, refused: string): Promise<ScratchResult> {
  await stopUnit(scratch);
  return notStarted(refused);
}

/** Runs `check`, then stops the unit of `scratch` however it ended. A unit that would not stop fails the check. */
async function stoppingAfter(scratch: Scratch, check: () => Promise<ScratchResult>): Promise<ScratchResult> {
  const result = await check().catch(brokenCheck);
  const stopRefusal = await stopUnit(scratch);
  return stopRefusal === "" ? result : leftRunning(result, `${COMMAND}: the scratch unit ${scratch.unit} was not stopped: ${stopRefusal}`);
}

/** The result of a check that `error` broke. */
const brokenCheck = (error: unknown): ScratchResult => ({ code: 1, out: "", err: `${COMMAND}: ${messageOf(error)}` });

/** `result` as a failure that also says `left`. */
const leftRunning = (result: ScratchResult, left: string): ScratchResult => ({ ...result, code: 1, err: result.err === undefined ? left : `${result.err}\n${left}` });

/** Observes the restart over the started herdr of `scratch` and writes what it saw into `dir`, with the serves reported as `expected` says. */
async function checkStarted(dir: string, scratch: Scratch, expected: Expected): Promise<ScratchResult> {
  const serve = await serveStatusInto(dir, scratch, expected);
  try {
    return report(dir, await observe(scratch), serve);
  } catch (error) {
    return failedCheck(dir, error);
  }
}

/**
 * Writes what the serves of `expected` come to into `dir`, and returns it, `scratch` being what runs the programs. Only a host whose exposure serves has `tailscale serve status` run, once: it only reads, and no other tailscale command is run, through `scratch` or elsewhere.
 */
async function serveStatusInto(dir: string, scratch: Scratch, expected: Expected): Promise<ServeReport> {
  const serve = await serveReport(scratch, expected);
  replaceFile(join(dir, "serve-status.txt"), `${serve.status}\n`);
  return serve;
}

/** The report on the serves `expected`, run through `scratch`: a sentence when none is expected or the exposure was not read, else `tailscale serve status` against the exposure's ports. */
async function serveReport(scratch: Scratch, expected: Expected): Promise<ServeReport> {
  if ("unreadable" in expected) return sentence(`the host's exposure could not be read: ${expected.unreadable}`);
  if (expected.ports === null) return sentence(LOOPBACK_ONLY);
  const { ui, terminal } = expected.ports;
  const answer = await runProgram(scratch, "tailscale", ["serve", "status"]);
  const status = answer.status === 0 ? answer.stdout.trimEnd() : `tailscale could not be run: ${reasonOf(answer)}`;
  const lists = (port: number): string => IN_WORDS.get(status.includes(`:${port}`))!;
  return { status, line: `serve status lists :${ui}: ${lists(ui)}; :${terminal}: ${lists(terminal)}` };
}

/** A serve report that is `said` and nothing else. */
const sentence = (said: string): ServeReport => ({ status: said, line: said });

/** Puts the stand-ins of `scratch` up, restarts its unit under them, and runs the board's restart pass once. */
async function observe(scratch: Scratch): Promise<Observation> {
  const ctx = await contextWithStandIns(scratch);
  await readRestart(ctx);
  const startedBefore = recordedStart(ctx);
  const before = await statesOf(ctx, scratch);
  const log = await resumedLog(ctx, await restartedStatus(ctx, scratch));
  await promptsArrived(ctx, scratch);
  const after = await statesOf(ctx, scratch);
  const runs = Object.fromEntries(KEYS.map((key) => [key, { before: before[key], after: after[key] }]));
  return { herdrStartedAt: { before: startedBefore, after: recordedStart(ctx) }, runs, log };
}

/** A pool context over the herdr of `scratch` once it answers, with the stand-in runs up in it. */
async function contextWithStandIns(scratch: Scratch): Promise<PoolContext> {
  await awaitAnswer(scratch, "after it was started");
  const ctx = scratchContext(scratch);
  await startStandIns(ctx, scratch);
  return ctx;
}

/** A pool context over the herdr of `scratch` alone, with the stand-in runs queued in memory and its state folder under the temporary directory. */
function scratchContext(scratch: Scratch): PoolContext {
  const { tmp, session } = scratch;
  const settings = parseTicketSettings({ clones: { scratch: tmp }, stateDir: join(tmp, "state"), tickets: { herdrSession: session } });
  let queue: Queue = enqueue(emptyQueue(KEYS.length), KEYS.map(standInTicket), { choice: { model: "sonnet", effort: "high" }, now: Date.now() });
  return newPoolContext({ get: () => queue, set: (next) => { queue = next; } }, scratchDeps(scratch, settings));
}

/** A stand-in's ticket, `key`. */
const standInTicket = (key: string): Ticket => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "HRC", project: null, parent: null, priority: 0 });

/** The pool's deps over `scratch` and its `settings`: its herdr and its unit's start, and nothing that reaches the host's board, tracker or code host. */
function scratchDeps(scratch: Scratch, settings: PoolDeps["settings"]): PoolDeps {
  const herdr = poolHerdr(scratch);
  return {
    settings, source: unused("the tracker"), codeHost: unused("the code host"), hook: unused("the hook"), herdr: () => { throw new Error(`a synchronous herdr call is not used by ${COMMAND}`); },
    herdrAsync: herdr, git: defaultGit, originRun: unused("the origin reads"), fleetStatus: unused("the fleet client"), paneEnv: livePaneEnv(herdr, scratch.session, scratch.readEnviron), hostFile: join(scratch.tmp, "host.json"),
    restartReads: { bootId: LIVE_RESTART_READS.bootId, herdrStart: () => unitStart(scratch) },
  };
}

/** A part of the pool's deps the restart pass never uses: touching it fails the check, naming `name`. */
const unused = <T extends object>(name: string): T => new Proxy({} as T, { get: () => { throw new Error(`${name} is not used by ${COMMAND}`); } });

/** Starts each stand-in of `ctx` in the herdr of `scratch`, waits for it, and reports how herdr resumes it. */
async function startStandIns(ctx: PoolContext, scratch: Scratch): Promise<void> {
  for (const key of KEYS) await openStandIn(ctx, scratch, key);
  const absent = await missingAt(ctx, scratch, 1);
  if (absent !== null) throw new CheckFailed(`the stand-in for ${absent} did not start`);
  for (const key of KEYS) await reportResume(ctx, scratch, key);
}

/** Opens a workspace of `scratch` for the stand-in run of `key` and starts the stand-in in it, which makes the run of `ctx` a running one. */
async function openStandIn(ctx: PoolContext, scratch: Scratch, key: string): Promise<void> {
  const { pane, workspace } = await openWorkspace(ctx, scratch, key);
  ctx.store.set(replace(ctx.store.get(), key, (entry) => ({ ...entry, phase: "running", workspace, pane, startedAt: Date.now() })));
  await asked(scratch, ["pane", "run", pane, launchOf(ctx, scratch, key).map(quoted).join(" ")]);
}

/** A workspace of `scratch` in the run folder of `key`, under the label and with the variables `ctx` gives a run. */
async function openWorkspace(ctx: PoolContext, scratch: Scratch, key: string): Promise<{ pane: string; workspace: string }> {
  const place = runPlace(ctx, entryOf(ctx, key));
  mkdirSync(place.folder, { recursive: true });
  const environment = variablesOf(ctx, key).flatMap((variable) => ["--env", variable]);
  const { result } = JSON.parse(await asked(scratch, ["workspace", "create", "--cwd", place.folder, "--label", place.name, "--no-focus", ...environment]));
  return { pane: result.root_pane.pane_id, workspace: result.workspace.workspace_id };
}

/** The queue entry of `key` in `ctx`. */
const entryOf = (ctx: PoolContext, key: string): Entry => ctx.store.get().entries.find((entry) => entry.ticket.key === key)!;

/** The variables the board of `ctx` sets for the run of `key`, as `KEY=value`. */
const variablesOf = (ctx: PoolContext, key: string): string[] => Object.entries(runEnvOf(ctx, entryOf(ctx, key))).map(([name, value]) => `${name}=${value}`);

/** The command that starts the stand-in of `scratch` for `key` with the variables `ctx` gives its run. */
const launchOf = (ctx: PoolContext, scratch: Scratch, key: string): string[] => ["env", ...variablesOf(ctx, key), scratch.standIn];

/** `word` as one word of a shell's command line. */
const quoted = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

/** Waits until every stand-in of `ctx` shows its start number `start`, as `scratch` waits. @returns the first key that never did, or null */
async function missingAt(ctx: PoolContext, scratch: Scratch, start: number): Promise<string | null> {
  for (const key of KEYS) {
    if (!await lookFor(scratch, () => shows(ctx, key, start))) return key;
  }
  return null;
}

/** Whether the pane of `key` in `ctx` shows the stand-in's start number `start`. */
async function shows(ctx: PoolContext, key: string, start: number): Promise<boolean> {
  const screen = await readScreen(ctx, runPlace(ctx, entryOf(ctx, key)));
  return screen?.includes(`${STARTED} ${start}`) === true;
}

/** Reports to the herdr of `scratch` the command that resumes the stand-in of `key` in `ctx`. herdr takes it only once it has seen the pane's agent, so it is asked until it does. */
async function reportResume(ctx: PoolContext, scratch: Scratch, key: string): Promise<void> {
  const args = resumeReport(ctx, scratch, key);
  let refusal = "";
  const taken = await lookFor(scratch, async () => {
    refusal = await refusalFrom(scratch, args);
    return refusal === "";
  });
  if (!taken) throw new CheckFailed(`herdr would not take the command that resumes ${key}: ${refusal}`);
}

/** The herdr call that reports how the stand-in of `scratch` for `key` in `ctx` is resumed: its launch command and a session id. */
function resumeReport(ctx: PoolContext, scratch: Scratch, key: string): string[] {
  const id = randomUUID();
  return ["pane", "report-agent-session", entryOf(ctx, key).pane!, "--source", "atomaut:restart-check", "--agent", "claude", "--agent-session-id", id,
    "--", ...launchOf(ctx, scratch, key), "--resume", id];
}

/** When herdr started, as the restart record of `ctx` holds it now. */
const recordedStart = (ctx: PoolContext): string | null => JSON.parse(readFileSync(join(ctx.settings.stateDir, "tickets", RESTARTS_FILE), "utf8")).herdrStartedAt;

/** What each stand-in run of `ctx` shows now in the herdr of `scratch`. */
async function statesOf(ctx: PoolContext, scratch: Scratch): Promise<Readonly<Record<string, RunState>>> {
  const rows: readonly AgentRow[] = JSON.parse(await asked(scratch, ["agent", "list"])).result.agents;
  return Object.fromEntries(await Promise.all(KEYS.map(async (key) => [key, await stateOf(ctx, key, rows)] as const)));
}

/** What the stand-in run of `key` in `ctx` shows now, its agent taken from herdr's `rows`. */
async function stateOf(ctx: PoolContext, key: string, rows: readonly AgentRow[]): Promise<RunState> {
  const entry = entryOf(ctx, key);
  const agent = rows.find((row) => row.workspace_id === entry.workspace) ?? null;
  return { agent, screen: await readScreen(ctx, runPlace(ctx, entry)), entry, prompts: linesIn(ctx, key, "prompts.txt") };
}

/** The lines of `file` in the run folder of `key` in `ctx`, none when the stand-in wrote none. */
function linesIn(ctx: PoolContext, key: string, file: string): string[] {
  const path = join(runPlace(ctx, entryOf(ctx, key)).folder, file);
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line !== "") : [];
}

/** Restarts the unit of `scratch`, waits for its herdr and the restored stand-ins of `ctx`, and reads the status of each run as the watch pass does. */
async function restartedStatus(ctx: PoolContext, scratch: Scratch): Promise<ReadonlyMap<string, string>> {
  await restartUnit(scratch);
  await awaitAnswer(scratch, "after the restart");
  const lost = await missingAt(ctx, scratch, 2);
  if (lost !== null) throw new CheckFailed(`herdr restored no pane for ${lost} after the restart`);
  return statusByLabel(ctx);
}

/** The status of each run herdr lists to `ctx`, by label. */
async function statusByLabel(ctx: PoolContext): Promise<ReadonlyMap<string, string>> {
  const agents = await readAgentsAsync((args) => ctx.herdrCall(args, HERDR_CALL_MS), ctx.session);
  if (agents === null) throw new CheckFailed("herdr's listing could not be read after the restart");
  return new Map(agents.map((agent) => [agent.label, agent.status]));
}

/** Runs the board's restart pass over `ctx` on `status`, once. @returns what it logged */
const resumedLog = (ctx: PoolContext, status: ReadonlyMap<string, string>): Promise<string[]> => stderrLinesOf(async () => {
  await resumeAfterRestart(ctx, status);
});

/** Runs `work`, and returns the lines it wrote to standard error, where the board's log goes, instead of writing them. */
async function stderrLinesOf(work: () => Promise<void>): Promise<string[]> {
  const written: string[] = [];
  await withStderrInto(written, work);
  return written.join("").split("\n").filter((line) => line !== "");
}

/** Runs `work` with standard error collected into `written`. */
async function withStderrInto(written: string[], work: () => Promise<void>): Promise<void> {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
    await work();
  } finally {
    process.stderr.write = write;
  }
}

/** Waits for each stand-in of `ctx` to have written what it was sent, then once more, as `scratch` waits, so a second prompt would show too. A run sent nothing is left for the report to say. */
async function promptsArrived(ctx: PoolContext, scratch: Scratch): Promise<void> {
  await lookFor(scratch, () => KEYS.every((key) => linesIn(ctx, key, "prompts.txt").length > 0));
  await scratch.wait(LOOK_MS);
}

/** What ended the check `error` tells of, written into `dir`. Anything else that was thrown is thrown on, and said once the unit is stopped. */
function failedCheck(dir: string, error: unknown): ScratchResult {
  if (!(error instanceof CheckFailed)) throw error;
  replaceFile(join(dir, "summary.txt"), `resume result: failed: ${error.message}\n`);
  return { code: 1, out: dir, err: `${COMMAND}: ${error.message}` };
}

/** Writes the evidence of `observation` and the `serve` report into `dir`, and says whether the pass resumed both runs. */
function report(dir: string, observation: Observation, serve: ServeReport): ScratchResult {
  const { summary, missing } = judge(observation, serve);
  writeEvidence(dir, observation, summary);
  const out = `${summary}\n${dir}`;
  return missing.length === 0 ? { code: 0, out } : { code: 1, out, err: `${COMMAND}: ${missing.join(", ")}` };
}

/** What the summary says of `observation` and the `serve` report, and what is missing of the resume. */
function judge(observation: Observation, serve: ServeReport): { summary: string; missing: string[] } {
  const { herdrStartedAt, runs, log } = observation;
  const restart = herdrStartedAt.before !== herdrStartedAt.after;
  const judged = Object.entries(runs).map(([key, { after }]) => judgedRun(key, after, log));
  const missing = [...(restart ? [] : ["the pass saw no herdr restart"]), ...judged.flatMap((run) => run.missing)];
  const read = `restart read: ${restart ? "herdr" : "none"} (herdr's start on record: ${herdrStartedAt.before} before, ${herdrStartedAt.after} after)`;
  const result = `resume result: ${missing.length === 0 ? "passed" : `failed: ${missing.join(", ")}`}`;
  return { summary: [read, ...judged.map((run) => run.line), serve.line, result].join("\n"), missing };
}

/** What the summary says of the run of `key` as it is `after` the pass, with the pass's `log`, and what it lacks. */
function judgedRun(key: string, after: RunState, log: readonly string[]): { line: string; missing: string[] } {
  const found = [
    ["the resume prompt sent once", after.prompts.length === 1 && after.prompts[0] === RESUME_PROMPT],
    ["the card line", resumeLine(after.entry)?.startsWith("Resumed after a restart at ") === true],
    ["one log line", log.filter((line) => line.includes(`${key} was sent the resume prompt after a restart`)).length === 1],
  ] as const;
  return {
    line: `${key}: ${found.map(([name, held]) => `${name}: ${IN_WORDS.get(held)}`).join("; ")}`,
    missing: found.filter(([, held]) => !held).map(([name]) => `${key} lacks ${name}`),
  };
}

/** Writes each run's states, its card line, the log and the `summary` of `observation` into `dir`. */
function writeEvidence(dir: string, observation: Observation, summary: string): void {
  const { runs, log } = observation;
  const cards = Object.entries(runs).map(([key, { after }]) => `${key}: ${resumeLine(after.entry) ?? "no card line"}\n`);
  replaceFile(join(dir, "runs.json"), `${JSON.stringify(runs, null, 2)}\n`);
  replaceFile(join(dir, "cards.txt"), cards.join(""));
  replaceFile(join(dir, "log.txt"), log.map((line) => `${line}\n`).join(""));
  replaceFile(join(dir, "summary.txt"), `${summary}\n`);
}

/** Prints the command's `result` and sets its exit code. */
function print(result: ScratchResult): void {
  if (result.out !== "") process.stdout.write(`${result.out}\n`);
  if (result.err !== undefined) process.stderr.write(`${result.err}\n`);
  process.exitCode = result.code;
}

/** Aborted when this process is asked to end. Each signal stays listened for, since `bin.ts` passes on one the terminal has already sent. */
function signalled(): AbortSignal {
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => controller.abort());
  return controller.signal;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags([], { entry: import.meta.url, command: `atomaut ${COMMAND}` });
  print(await main(process.argv.slice(2), { stopped: signalled() }));
}
