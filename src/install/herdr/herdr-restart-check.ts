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
import { hostExposure } from "../../plugins/host-exposure.ts";
import { resumeLine } from "../../ticket-mode/board-view/run-reason.ts";
import { defaultGit } from "../../ticket-mode/worktree-ready/worktree.ts";
import { newPoolContext } from "../../ticket-mode/pool/pool-context.ts";
import type { PoolDeps as PoolDependencies } from "../../ticket-mode/pool/pool-seams.types.ts";
import { HERDR_CALL_MS } from "../../ticket-mode/pool/pool-herdr.ts";
import { LIVE_RESTART_READS, readRestart, readScreen, RESTARTS_FILE, resumeAfterRestart } from "../../ticket-mode/pool-resume/pool-resume.ts";
import { RESUME_PROMPT } from "../../ticket-mode/pool-resume/resume-prompt.ts";
import { runPlace } from "../../ticket-mode/pool/pool-state.ts";
import { emptyQueue } from "../../ticket-mode/queue-store/queue.ts";
import { enqueue, replace } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { Entry, Queue } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { livePaneEnvironment } from "../../ticket-mode/run-environment/run-environment.ts";
import { runEnvOf as runEnvironmentOf } from "../../ticket-mode/run-environment/run-environment.ts";
import { parseTicketSettings } from "../../ticket-mode/settings/settings.ts";
import type { Ticket } from "../../ticket-mode/ticket-source/source.ts";
import { directoryOf, replaceFile } from "../shell-command/directory-command.ts";
import { asked, awaitAnswer, CheckFailed, isReadyWithin, LOOK_MS, poolHerdr, refusalFrom, restartUnit, runProgram, scratchIn, STARTED, startUnit, stopUnit, unitStart, prepare, reasonOf } from "./herdr-restart-scratch.ts";
import type { RestartCheckSeams, Scratch } from "./herdr-restart-scratch.types.ts";
import type { ScratchResult } from "./herdr-scratch.types.ts";
import type { AgentRow, CollectedWork, Expected, Judgement, JudgedRun, Observation, RunState, ScratchCheck, ServeReport, StandInWorkspace } from "./herdr-restart-check.types.ts";
import { whichOn } from "../onboard.ts";
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";
import type { PoolContext } from "../../ticket-mode/pool/pool-context.types.ts";

const COMMAND = "herdr:restart-check";
const USAGE = `usage: atomaut ${COMMAND} <dir>  (a directory that is absent or empty)`;
/** The stand-in runs' ticket keys, which no tracker has. */
const KEYS = ["HRC-1", "HRC-2"] as const;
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
  const directory = resolve(named);
  const refused = refusalOf(directory);
  if (refused !== null) return { code: 2, out: "", err: `${COMMAND}: ${refused}` };
  const herdrPath = whichOn("herdr", seams.env ?? process.env);
  return herdrPath === null ? notStarted("herdr is not on PATH") : await checkedIn(directory, herdrPath, seams);
}

/** Why `directory` cannot hold the evidence, or null once it is there and empty. */
function refusalOf(directory: string): string | null {
  try {
    return madeEmpty(directory);
  } catch (error) {
    return `cannot write into ${directory}: ${messageOf(error)}`;
  }
}

/** Makes `directory`, and throws when it cannot be made or written into. @returns why it is not an empty directory, or null */
function madeEmpty(directory: string): string | null {
  if (existsSync(directory) && !statSync(directory).isDirectory()) return `${directory} is not a directory`;
  mkdirSync(directory, { recursive: true });
  accessSync(directory, constants.W_OK | constants.X_OK);
  return readdirSync(directory).length === 0 ? null : `${directory} is not empty: name an absent or empty directory`;
}

/** What `error` says. */
const messageOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error));

/** The result of a check whose scratch herdr never started, with `why`. */
const notStarted = (why: string): ScratchResult => ({ code: 1, out: "no run was resumed", err: `scratch herdr was not started: ${why}` });

/**
 * Makes the scratch herdr, checks it into `directory`, and removes its temporary directory however the check went.
 * @param directory where the evidence goes
 * @param herdrPath the herdr program
 * @param seams what a test replaces
 */
async function checkedIn(directory: string, herdrPath: string, seams: RestartCheckSeams): Promise<ScratchResult> {
  const expected = await expectedServes(seams);
  const scratch = scratchIn(herdrPath, seams);
  try {
    return await startedAndChecked(directory, scratch, expected);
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

/** Starts the herdr of `scratch`, checks it into `directory` with what is `expected` of the serves, and stops its unit. */
async function startedAndChecked(directory: string, scratch: Scratch, expected: Expected): Promise<ScratchResult> {
  prepare(scratch);
  const refused = await startUnit(scratch);
  return refused === null ? await stoppingAfter(scratch, () => checkStarted(directory, scratch, expected)) : await abandoned(scratch, refused);
}

/** Stops the unit of `scratch` all the same, as `systemd-run` can give up on a unit systemd has taken, and says why it was `refused`. */
async function abandoned(scratch: Scratch, refused: string): Promise<ScratchResult> {
  await stopUnit(scratch);
  return notStarted(refused);
}

/** Runs `check`, then stops the unit of `scratch` however it ended. A unit that would not stop fails the check. */
async function stoppingAfter(scratch: Scratch, check: ScratchCheck): Promise<ScratchResult> {
  const result = await checkOrBroken(check);
  const stopRefusal = await stopUnit(scratch);
  return stopRefusal === "" ? result : leftRunning(result, `${COMMAND}: the scratch unit ${scratch.unit} was not stopped: ${stopRefusal}`);
}

/** The result of `check`, or of the failure it broke with. */
async function checkOrBroken(check: ScratchCheck): Promise<ScratchResult> {
  try {
    return await check();
  } catch (error) {
    return brokenCheck(error);
  }
}

/** The result of a check that `error` broke. */
const brokenCheck = (error: unknown): ScratchResult => ({ code: 1, out: "", err: `${COMMAND}: ${messageOf(error)}` });

/** `result` as a failure that also says `left`. */
const leftRunning = (result: ScratchResult, left: string): ScratchResult => ({ ...result, code: 1, err: result.err === undefined ? left : `${result.err}\n${left}` });

/** Observes the restart over the started herdr of `scratch` and writes what it saw into `directory`, with the serves reported as `expected` says. */
async function checkStarted(directory: string, scratch: Scratch, expected: Expected): Promise<ScratchResult> {
  const serve = await serveStatusInto(directory, scratch, expected);
  try {
    return report(directory, await observe(scratch), serve);
  } catch (error) {
    return failedCheck(directory, error);
  }
}

/**
 * Writes what the serves of `expected` come to into `directory`, and returns it, `scratch` being what runs the programs. Only a host whose exposure serves has `tailscale serve status` run, once: it only reads, and no other tailscale command is run, through `scratch` or elsewhere.
 */
async function serveStatusInto(directory: string, scratch: Scratch, expected: Expected): Promise<ServeReport> {
  const serve = await serveReport(scratch, expected);
  replaceFile(join(directory, "serve-status.txt"), `${serve.status}\n`);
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
  const context = await contextWithStandIns(scratch);
  await readRestart(context);
  const startedBefore = recordedStart(context);
  const before = await statesOf(context, scratch);
  const log = await resumedLog(context, await restartedStatus(context, scratch));
  await promptsArrived(context, scratch);
  const after = await statesOf(context, scratch);
  const runs = Object.fromEntries(KEYS.map((key) => [key, { before: before[key], after: after[key] }]));
  return { herdrStartedAt: { before: startedBefore, after: recordedStart(context) }, runs, log };
}

/** A pool context over the herdr of `scratch` once it answers, with the stand-in runs up in it. */
async function contextWithStandIns(scratch: Scratch): Promise<PoolContext> {
  await awaitAnswer(scratch, "after it was started");
  const context = scratchContext(scratch);
  await startStandIns(context, scratch);
  return context;
}

/** A pool context over the herdr of `scratch` alone, with the stand-in runs queued in memory and its state folder under the temporary directory. */
function scratchContext(scratch: Scratch): PoolContext {
  const { tmp, session } = scratch;
  const settings = parseTicketSettings({ clones: { scratch: tmp }, stateDir: join(tmp, "state"), tickets: { herdrSession: session } });
  let queue: Queue = enqueue(emptyQueue(KEYS.length), KEYS.map(standInTicket), { choice: { model: "sonnet", effort: "high" }, now: Date.now() });
  return newPoolContext({ get: () => queue, set: (next) => { queue = next; } }, scratchDependencies(scratch, settings));
}

/** A stand-in's ticket, `key`. */
const standInTicket = (key: string): Ticket => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "HRC", project: null, parent: null, priority: 0 });

/** The pool's deps over `scratch` and its `settings`: its herdr and its unit's start, and nothing that reaches the host's board, tracker or code host. */
function scratchDependencies(scratch: Scratch, settings: PoolDependencies["settings"]): PoolDependencies {
  const herdr = poolHerdr(scratch);
  return {
    settings, source: unused("the tracker"), codeHost: unused("the code host"), hook: unused("the hook"), herdr: () => { throw new Error(`a synchronous herdr call is not used by ${COMMAND}`); },
    herdrAsync: herdr, git: defaultGit, originRun: unused("the origin reads"), fleetStatus: unused("the fleet client"), paneEnv: livePaneEnvironment(herdr, scratch.session, scratch.readEnviron), hostFile: join(scratch.tmp, "host.json"),
    restartReads: { bootId: LIVE_RESTART_READS.bootId, herdrStart: () => unitStart(scratch) },
  };
}

/** A part of the pool's deps the restart pass never uses: touching it fails the check, naming `name`. */
const unused = <T extends object>(name: string): T => new Proxy({} as T, { get: () => { throw new Error(`${name} is not used by ${COMMAND}`); } });

/** Starts each stand-in of `context` in the herdr of `scratch`, waits for it, and reports how herdr resumes it. */
async function startStandIns(context: PoolContext, scratch: Scratch): Promise<void> {
  for (const key of KEYS) await openStandIn(context, scratch, key);
  const absent = await missingAt(context, scratch, 1);
  if (absent !== null) throw new CheckFailed(`the stand-in for ${absent} did not start`);
  for (const key of KEYS) await reportResume(context, scratch, key);
}

/** Opens a workspace of `scratch` for the stand-in run of `key` and starts the stand-in in it, which makes the run of `context` a running one. */
async function openStandIn(context: PoolContext, scratch: Scratch, key: string): Promise<void> {
  const { pane, workspace } = await openWorkspace(context, scratch, key);
  context.store.set(replace(context.store.get(), key, (entry) => ({ ...entry, phase: "running", workspace, pane, startedAt: Date.now() })));
  await asked(scratch, ["pane", "run", pane, launchOf(context, scratch, key).map(quoted).join(" ")]);
}

/** A workspace of `scratch` in the run folder of `key`, under the label and with the variables `context` gives a run. */
async function openWorkspace(context: PoolContext, scratch: Scratch, key: string): Promise<StandInWorkspace> {
  const place = runPlace(context, entryOf(context, key));
  mkdirSync(place.folder, { recursive: true });
  const environment = variablesOf(context, key).flatMap((variable) => ["--env", variable]);
  const { result } = JSON.parse(await asked(scratch, ["workspace", "create", "--cwd", place.folder, "--label", place.name, "--no-focus", ...environment]));
  return { pane: result.root_pane.pane_id, workspace: result.workspace.workspace_id };
}

/** The queue entry of `key` in `context`. */
const entryOf = (context: PoolContext, key: string): Entry => context.store.get().entries.find((entry) => entry.ticket.key === key)!;

/** The variables the board of `context` sets for the run of `key`, as `KEY=value`. */
const variablesOf = (context: PoolContext, key: string): string[] => Object.entries(runEnvironmentOf(context, entryOf(context, key))).map(([name, value]) => `${name}=${value}`);

/** The command that starts the stand-in of `scratch` for `key` with the variables `context` gives its run. */
const launchOf = (context: PoolContext, scratch: Scratch, key: string): string[] => ["env", ...variablesOf(context, key), scratch.standIn];

/** `word` as one word of a shell's command line. */
const quoted = (word: string): string => `'${word.replaceAll("'", String.raw`'\''`)}'`;

/** Waits until every stand-in of `context` shows its start number `start`, as `scratch` waits. @returns the first key that never did, or null */
async function missingAt(context: PoolContext, scratch: Scratch, start: number): Promise<string | null> {
  for (const key of KEYS) {
    if (!await isReadyWithin(scratch, () => isShowing(context, key, start))) return key;
  }
  return null;
}

/** Whether the pane of `key` in `context` shows the stand-in's start number `start`. */
async function isShowing(context: PoolContext, key: string, start: number): Promise<boolean> {
  const screen = await readScreen(context, runPlace(context, entryOf(context, key)));
  return screen?.includes(`${STARTED} ${start}`) === true;
}

/** Reports to the herdr of `scratch` the command that resumes the stand-in of `key` in `context`. herdr takes it only once it has seen the pane's agent, so it is asked until it does. */
async function reportResume(context: PoolContext, scratch: Scratch, key: string): Promise<void> {
  const arguments_ = resumeReport(context, scratch, key);
  let refusal = "";
  const taken = await isReadyWithin(scratch, async () => {
    refusal = await refusalFrom(scratch, arguments_);
    return refusal === "";
  });
  if (!taken) throw new CheckFailed(`herdr would not take the command that resumes ${key}: ${refusal}`);
}

/** The herdr call that reports how the stand-in of `scratch` for `key` in `context` is resumed: its launch command and a session id. */
function resumeReport(context: PoolContext, scratch: Scratch, key: string): string[] {
  const id = randomUUID();
  return ["pane", "report-agent-session", entryOf(context, key).pane!, "--source", "atomaut:restart-check", "--agent", "claude", "--agent-session-id", id,
    "--", ...launchOf(context, scratch, key), "--resume", id];
}

/** When herdr started, as the restart record of `context` holds it now. */
const recordedStart = (context: PoolContext): string | null => JSON.parse(readFileSync(join(context.settings.stateDir, "tickets", RESTARTS_FILE), "utf8")).herdrStartedAt;

/** What each stand-in run of `context` shows now in the herdr of `scratch`. */
async function statesOf(context: PoolContext, scratch: Scratch): Promise<Readonly<Record<string, RunState>>> {
  const rows: readonly AgentRow[] = JSON.parse(await asked(scratch, ["agent", "list"])).result.agents;
  return Object.fromEntries(await Promise.all(KEYS.map(async (key) => [key, await stateOf(context, key, rows)] as const)));
}

/** What the stand-in run of `key` in `context` shows now, its agent taken from herdr's `rows`. */
async function stateOf(context: PoolContext, key: string, rows: readonly AgentRow[]): Promise<RunState> {
  const entry = entryOf(context, key);
  const agent = rows.find((row) => row.workspace_id === entry.workspace) ?? null;
  return { agent, screen: await readScreen(context, runPlace(context, entry)), entry, prompts: promptsIn(context, key) };
}

/** The lines of the prompts sent to the run of `key` in `context`, none when the stand-in wrote none. */
function promptsIn(context: PoolContext, key: string): string[] {
  const path = join(runPlace(context, entryOf(context, key)).folder, "prompts.txt");
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line !== "") : [];
}

/** Restarts the unit of `scratch`, waits for its herdr and the restored stand-ins of `context`, and reads the status of each run as the watch pass does. */
async function restartedStatus(context: PoolContext, scratch: Scratch): Promise<ReadonlyMap<string, string>> {
  await restartUnit(scratch);
  await awaitAnswer(scratch, "after the restart");
  const lost = await missingAt(context, scratch, 2);
  if (lost !== null) throw new CheckFailed(`herdr restored no pane for ${lost} after the restart`);
  return statusByLabel(context);
}

/** The status of each run herdr lists to `context`, by label. */
async function statusByLabel(context: PoolContext): Promise<ReadonlyMap<string, string>> {
  const agents = await readAgentsAsync((arguments_) => context.herdrCall(arguments_, HERDR_CALL_MS), context.session);
  if (agents === null) throw new CheckFailed("herdr's listing could not be read after the restart");
  return new Map(agents.map((agent) => [agent.label, agent.status]));
}

/** Runs the board's restart pass over `context` on `status`, once. @returns what it logged */
const resumedLog = (context: PoolContext, status: ReadonlyMap<string, string>): Promise<string[]> => stderrLinesOf(async () => {
  await resumeAfterRestart(context, status);
});

/** Runs `work`, and returns the lines it wrote to standard error, where the board's log goes, instead of writing them. */
async function stderrLinesOf(work: CollectedWork): Promise<string[]> {
  const written: string[] = [];
  await withStderrInto(written, work);
  return written.join("").split("\n").filter((line) => line !== "");
}

/** Runs `work` with standard error collected into `written`. */
async function withStderrInto(written: string[], work: CollectedWork): Promise<void> {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
    await work();
  } finally {
    process.stderr.write = write;
  }
}

/** Waits for each stand-in of `context` to have written what it was sent, then once more, as `scratch` waits, so a second prompt would show too. A run sent nothing is left for the report to say. */
async function promptsArrived(context: PoolContext, scratch: Scratch): Promise<void> {
  await isReadyWithin(scratch, () => KEYS.every((key) => promptsIn(context, key).length > 0));
  await scratch.wait(LOOK_MS);
}

/** What ended the check `error` tells of, written into `directory`. Anything else that was thrown is thrown on, and said once the unit is stopped. */
function failedCheck(directory: string, error: unknown): ScratchResult {
  if (!(error instanceof CheckFailed)) throw error;
  replaceFile(join(directory, "summary.txt"), `resume result: failed: ${error.message}\n`);
  return { code: 1, out: directory, err: `${COMMAND}: ${error.message}` };
}

/** Writes the evidence of `observation` and the `serve` report into `directory`, and says whether the pass resumed both runs. */
function report(directory: string, observation: Observation, serve: ServeReport): ScratchResult {
  const { summary, missing } = judge(observation, serve);
  writeEvidence(directory, observation, summary);
  const out = `${summary}\n${directory}`;
  return missing.length === 0 ? { code: 0, out } : { code: 1, out, err: `${COMMAND}: ${missing.join(", ")}` };
}

/** What the summary says of `observation` and the `serve` report, and what is missing of the resume. */
function judge(observation: Observation, serve: ServeReport): Judgement {
  const { herdrStartedAt, runs, log } = observation;
  const isRestart = herdrStartedAt.before !== herdrStartedAt.after;
  const judged = Object.entries(runs).map(([key, { after }]) => judgedRun(key, after, log));
  const missing = [...(isRestart ? [] : ["the pass saw no herdr restart"]), ...judged.flatMap((run) => run.missing)];
  const read = `restart read: ${isRestart ? "herdr" : "none"} (herdr's start on record: ${herdrStartedAt.before} before, ${herdrStartedAt.after} after)`;
  const result = `resume result: ${missing.length === 0 ? "passed" : `failed: ${missing.join(", ")}`}`;
  return { summary: [read, ...judged.map((run) => run.line), serve.line, result].join("\n"), missing };
}

/** What the summary says of the run of `key` as it is `after` the pass, with the pass's `log`, and what it lacks. */
function judgedRun(key: string, after: RunState, log: readonly string[]): JudgedRun {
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

/** Writes each run's states, its card line, the log and the `summary` of `observation` into `directory`. */
function writeEvidence(directory: string, observation: Observation, summary: string): void {
  const { runs, log } = observation;
  const cards = Object.entries(runs).map(([key, { after }]) => `${key}: ${resumeLine(after.entry) ?? "no card line"}\n`);
  replaceFile(join(directory, "runs.json"), `${JSON.stringify(runs, null, 2)}\n`);
  replaceFile(join(directory, "cards.txt"), cards.join(""));
  replaceFile(join(directory, "log.txt"), log.map((line) => `${line}\n`).join(""));
  replaceFile(join(directory, "summary.txt"), `${summary}\n`);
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
