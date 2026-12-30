/**
 * Opening a run's herdr workspace and starting Claude in its pane, and making sure the session's herdr server answers before a start.
 */
import type { ListedAgent } from "../../agents/herdr-agents.ts";
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { agentStartArguments } from "../../herdr-agents/agent-start.ts";
import { closedNoteAsync } from "../../herdr-agents/close-workspace.ts";
import { openPaneAsync } from "../../herdr-agents/open-pane.ts";
import { defaultServiceDependencies } from "../../install/service.ts";
import { closesSettled, hasClosesOut } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { defaultStartServer, herdrRefusal, herdrServiceOf } from "../pool/pool-herdr.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { refuseUnreadableHostFile } from "../run-environment/host-file-check.ts";
import { capPane } from "../run-scope/cap-pane.ts";
import { RUN_UNIT_ENV, runUnitName } from "../run-scope/scope.ts";
import type { ClaudeLaunch, HerdrFailure, OpenedPane, ShellSetup, StartOptions, StartPlace } from "./agent-pane-start.types.ts";

/** herdr waits on Claude's start; a slow one has been measured past 30 s, so a start gets 90. */
const START_TIMEOUT_MS = 90_000;

/** How long a start waits for one of herdr's other calls (the pane, the listing, a close), in ms: the cut a synchronous call had, which holds no loop now (A11-282). */
export const START_READ_MS = 30_000;

/**
 * herdr's async runner for the calls a start and its settling make besides `agent start`.
 * @param context the pool whose herdr calls these are
 */
export const readRunner = (context: PoolContext) => (arguments_: string[]): Promise<string> => context.herdrCall(arguments_, START_READ_MS);

const SHELL_TRY_MS = 500;
const SHELL_TRIES = 30;

/**
 * Open a workspace named `place.name` in `place.folder`, with `env` in its shell, and start Claude in it with `tail` after the command. Returns
 * the workspace and its pane, or throws with herdr's reason, naming `what`, after closing anything it opened. The folder and `place.dir`, the one `--add-dir` names, must be
 * trusted in Claude Code's config first ({@link pretrust}): when they are not, it throws before opening anything. A run queued again at once opens its workspace after the close of the one it replaces, as when that close held the loop. A start can outlast its timeout and still succeed, so the listing is asked before a start is called a failure. herdr's failure is the cause, so a herdr that never answered is transient, and the board starts the run again by itself.
 * @param context the pool
 * @param place the run's place: its name, its folder and its directory
 * @param options what the start is made of
 * @param options.env the environment of the workspace's shell
 * @param options.tail the arguments after the command that starts Claude
 * @param options.what the run's name, for the log and the error
 */
export async function startAgent(context: PoolContext, place: StartPlace, options: StartOptions): Promise<OpenedPane> {
  const { env, tail, what } = options;
  refuseDoomedStart(context, place, what);
  if (hasClosesOut(context)) await closesSettled(context);
  const opened = await openCappedPane(context, place, { env, label: what });
  await launchClaude({ context, place, opened, tail, what });
  context.startedHere.add(place.name);
  context.envLost.delete(place.name);
  return { workspace: opened.workspace, pane: opened.pane };
}

/**
 * Whether a run's agent is missing from herdr's list of agents, or herdr does not know its status.
 * @param listed the agent the run is listed as, if herdr lists it
 */
const isUnlisted = (listed: ListedAgent | undefined): boolean => listed === undefined || listed.status === "unknown";

async function launchClaude({ context, place, opened, tail, what }: ClaudeLaunch): Promise<void> {
  const { session } = context;
  try {
    await startOnceShellReady(context, agentStartArguments(place.name, "claude", { pane: opened.pane, agentTail: [...tail], ...session }));
  } catch (error) {
    const agents = await readAgentsAsync({ run: readRunner(context), ...session });
    if (isUnlisted(agents?.find((agent) => agent.label === place.name))) {
      throw new Error(`herdr could not start Claude for ${what} (${herdrRefusal(error)})${await closedNoteAsync(readRunner(context), opened.workspace, session)}`, { cause: error });
    }
  }
}

/**
 * Open the workspace of `place` in the pool `context`, with the env of `shell` in its shell, and put the shell in its run's scope before anything starts in it (HEY-141). The unit is named after `place.runId`, or after the
 * workspace for a run of the board's own, and its `label` is what the log calls the run. THROWS with herdr's reason when no pane opens.
 * @param context the pool the pane opens in
 * @param place the run's place and id
 * @param shell the shell the pane is opened with
 */
async function openCappedPane(context: PoolContext, place: StartPlace, shell: ShellSetup): Promise<OpenedPane> {
  const { env, label } = shell;
  const unit = runUnitName(place.runId ?? place.name);
  const paneEnvironment = context.deps.runScopes === undefined ? env : { ...env, [RUN_UNIT_ENV]: unit };
  const opened = await openPaneAsync(readRunner(context), place.name, { env: paneEnvironment, cwd: place.folder, ...context.session, tmpBase: context.runTmpBase, ...(context.memory !== undefined && { memory: context.memory }) });
  if ("refusal" in opened) throw new Error(opened.refusal, { cause: opened.cause });
  await capPane(context, { label, unit, pane: opened.pane });
  return opened;
}

/**
 * Run herdr's `agent start` for `arguments_`, trying again while herdr says the pane's shell is not ready, and throw whatever else it refuses with. A new pane's shell is not at its prompt for a moment, longer on a loaded host, and herdr refuses an agent start until it is (`agent_pane_busy`).
 * @param context the pool, with its herdr calls
 * @param arguments_ the arguments of `agent start`
 */
async function startOnceShellReady(context: PoolContext, arguments_: string[]): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await context.herdrAsync(arguments_, START_TIMEOUT_MS);
      return;
    } catch (error) {
      await retryShellStart(context, error, attempt);
    }
  }
}

async function retryShellStart(context: PoolContext, error: unknown, attempt: number): Promise<void> {
  if (!isPaneShellNotReady(error) || attempt >= SHELL_TRIES) throw error;
  await context.wait(SHELL_TRY_MS);
}

/**
 * Did herdr refuse because the pane's shell is not ready yet? PURE.
 * @param error the error herdr's call threw
 */
export function isPaneShellNotReady(error: unknown): boolean {
  const stderr = (error as HerdrFailure | null)?.stderr;
  return (typeof stderr === "string" || Buffer.isBuffer(stderr)) && String(stderr).includes('"agent_pane_busy"');
}

/**
 * Throws, before any workspace of `place` opens in the pool `context`, for a start of `what` that could only fail later: a host file that cannot be read (HEY-258), or folders Claude Code does not trust.
 * @param context the pool the start is made in
 * @param place the run's place
 * @param what the run's name, for the log and the error
 */
function refuseDoomedStart(context: PoolContext, place: RunPlace, what: string): void {
  refuseUnreadableHostFile(context, what);
  pretrust(context, place, what);
}

/**
 * Make sure Claude Code's config trusts the run's folders (A11-468, A11-511): since 2.1.326 `--add-dir` asks about a directory with no record, even with permissions bypassed, and nobody answers
 * an unattended run. The board's roots are re-asserted and the config read back (`ensureTrusted`). When the folders are still not trusted, or the config cannot be written, this is said and
 * thrown before any workspace is opened: Claude is never launched into a dialog nobody will answer, and the run fails to start like any refused start.
 * @param context the pool, whose trust is written
 * @param place the run's place, with its folder and its directory
 * @param what the run's name, for the log and the error
 */
function pretrust(context: PoolContext, place: RunPlace, what: string): void {
  try {
    context.trustDirs([place.folder, place.dir]);
  } catch (error) {
    log(`${what}: ${refusedStart(error)}`);
    throw new Error(refusedStart(error), { cause: error });
  }
}

/**
 * What a start refused for a failed pre-trust says, with `error`, the failure. PURE.
 * @param error the failure of the pre-trust
 */
const refusedStart = (error: unknown): string => `Claude was not started: ${messageOf(error)} (A11-511)`;

/**
 * The session's herdr server answers, starting it when it does not. herdr has a service of its own (A11-169), and when it is registered the unit is started, so the server is never the instance's child
 * and survives every restart of it. Only a machine with no herdr service (a hand-run `ticket:serve`) spawns the server itself. The listing is asked without holding the loop: an instance checks the session at every start, and a herdr that is slow to answer held the board thread for each of up to twenty tries. It is asked directly, not through the board's client: twenty tries while a server starts would open herdr's breaker, which would then refuse the try that finds it up.
 * @param context the pool
 */
export async function ensureSession(context: PoolContext): Promise<void> {
  const { herdrProbe, session, settings, wait } = context;
  const run = (arguments_: string[]): Promise<string> => herdrProbe(arguments_, START_READ_MS);
  if (await readAgentsAsync({ run, ...session }) !== null) return;
  startHerdrServer(context);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await wait(250);
    if (await readAgentsAsync({ run, ...session }) !== null) return;
  }
  throw new Error(`herdr's ${settings.herdrSession} session did not start; start it with: herdr --session ${settings.herdrSession} server`);
}

function startHerdrServer(context: PoolContext): void {
  const { deps, settings } = context;
  const service = deps.herdrService ?? (deps.startServer === undefined ? herdrServiceOf(defaultServiceDependencies()) : undefined);
  if (service?.registered()) service.start();
  else (deps.startServer ?? defaultStartServer)(settings.herdrSession);
}
