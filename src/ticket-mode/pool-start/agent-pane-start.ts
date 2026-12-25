/**
 * Opening a run's herdr workspace and starting Claude in its pane, and making sure the session's herdr server answers before a start.
 */
import { closesSettled, hasClosesOut } from "../pool/pool-close.ts";
import { agentStartArguments, closedNoteAsync, openPaneAsync, readAgentsAsync } from "../../agents/herdr-agents.ts";
import { defaultStartServer, herdrRefusal, herdrServiceOf } from "../pool/pool-herdr.ts";
import { defaultServiceDependencies } from "../../install/service.ts";
import { refuseUnreadableHostFile } from "../run-environment/host-file-check.ts";
import { capPane } from "../run-scope/cap-pane.ts";
import { RUN_UNIT_ENV, runUnitName } from "../run-scope/scope.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";

/** herdr waits on Claude's start; a slow one has been measured past 30 s (`wake.ts`'s start budget), so a start gets 90. */
const START_TIMEOUT_MS = 90_000;

/** How long a start waits for one of herdr's other calls (the pane, the listing, a close), in ms: the cut a synchronous call had, which holds no loop now (A11-282). */
export const START_READ_MS = 30_000;

/**
 * herdr's async runner for the calls a start and its settling make besides `agent start`.
 * @param ctx the pool whose herdr calls these are
 */
export const readRunner = (ctx: PoolContext) => (args: string[]): Promise<string> => ctx.herdrCall(args, START_READ_MS);

const SHELL_TRY_MS = 500;
const SHELL_TRIES = 30;

/**
 * Open a workspace named `place.name` in `place.folder`, with `env` in its shell, and start Claude in it with `tail` after the command. Returns
 * the workspace and its pane, or throws with herdr's reason, naming `what`, after closing anything it opened. The folder and `place.dir`, the one `--add-dir` names, must be
 * trusted in Claude Code's config first ({@link pretrust}): when they are not, it throws before opening anything. A run queued again at once opens its workspace after the close of the one it replaces, as when that close held the loop. A start can outlast its timeout and still succeed, so the listing is asked before a start is called a failure. herdr's failure is the cause, so a herdr that never answered is transient, and the board starts the run again by itself.
 * @param ctx the pool
 * @param place the run's place: its name, its folder and its directory
 * @param options what the start is made of
 * @param options.env the environment of the workspace's shell
 * @param options.tail the arguments after the command that starts Claude
 * @param options.what the run's name, for the log and the error
 */
export async function startAgent(ctx: PoolContext, place: RunPlace & Readonly<{ runId?: string }>, options: Readonly<{ env: Record<string, string>; tail: readonly string[]; what: string }>): Promise<{ workspace: string; pane: string }> {
  const { env, tail, what } = options;
  refuseDoomedStart(ctx, place, what);
  if (hasClosesOut(ctx)) await closesSettled(ctx);
  const opened = await openCappedPane(ctx, place, { env, label: what });
  await launchClaude({ ctx, place, opened, tail, what });
  ctx.startedHere.add(place.name);
  ctx.envLost.delete(place.name);
  return { workspace: opened.workspace, pane: opened.pane };
}

async function launchClaude({ ctx, place, opened, tail, what }: Readonly<{ ctx: PoolContext; place: RunPlace; opened: Readonly<{ pane: string; workspace: string }>; tail: readonly string[]; what: string }>): Promise<void> {
  const { session } = ctx;
  const run = readRunner(ctx);
  try {
    await startOnceShellReady(ctx, agentStartArguments(place.name, "claude", { pane: opened.pane, agentTail: [...tail], ...session }));
  } catch (err) {
    const listed = (await readAgentsAsync(run, session))?.find((agent) => agent.label === place.name);
    if (listed === undefined || listed.status === "unknown") {
      throw new Error(`herdr could not start Claude for ${what} (${herdrRefusal(err)})${await closedNoteAsync(run, opened.workspace, session)}`, { cause: err });
    }
  }
}

/**
 * Open the workspace of `place` in the pool `ctx`, with the env of `shell` in its shell, and put the shell in its run's scope before anything starts in it (HEY-141). The unit is named after `place.runId`, or after the
 * workspace for a run of the board's own, and its `label` is what the log calls the run. THROWS with herdr's reason when no pane opens.
 */
async function openCappedPane(ctx: PoolContext, place: RunPlace & Readonly<{ runId?: string }>, shell: Readonly<{ env: Record<string, string>; label: string }>): Promise<{ pane: string; workspace: string }> {
  const { env, label } = shell;
  const unit = runUnitName(place.runId ?? place.name);
  const paneEnv = ctx.deps.runScopes === undefined ? env : { ...env, [RUN_UNIT_ENV]: unit };
  const opened = await openPaneAsync(readRunner(ctx), place.name, { env: paneEnv, cwd: place.folder, ...ctx.session, tmpBase: ctx.runTmpBase });
  if ("refusal" in opened) throw new Error(opened.refusal, { cause: opened.cause });
  await capPane(ctx, { label, unit, pane: opened.pane });
  return opened;
}

/**
 * Run herdr's `agent start` for `args`, trying again while herdr says the pane's shell is not ready, and throw whatever else it refuses with. A new pane's shell is not at its prompt for a moment, longer on a loaded host, and herdr refuses an agent start until it is (`agent_pane_busy`).
 * @param ctx the pool, with its herdr calls
 * @param args the arguments of `agent start`
 */
async function startOnceShellReady(ctx: PoolContext, args: string[]): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await ctx.herdrAsync(args, START_TIMEOUT_MS);
      return;
    } catch (err) {
      await retryShellStart(ctx, err, attempt);
    }
  }
}

async function retryShellStart(ctx: PoolContext, err: unknown, attempt: number): Promise<void> {
  if (!paneShellNotReady(err) || attempt >= SHELL_TRIES) throw err;
  await ctx.wait(SHELL_TRY_MS);
}

/**
 * Did herdr refuse because the pane's shell is not ready yet? PURE.
 * @param err the error herdr's call threw
 */
export function paneShellNotReady(err: unknown): boolean {
  const stderr = (err as { stderr?: unknown } | null)?.stderr;
  return (typeof stderr === "string" || Buffer.isBuffer(stderr)) && String(stderr).includes('"agent_pane_busy"');
}

/** Throws, before any workspace of `place` opens in the pool `ctx`, for a start of `what` that could only fail later: a host file that cannot be read (HEY-258), or folders Claude Code does not trust. */
function refuseDoomedStart(ctx: PoolContext, place: RunPlace, what: string): void {
  refuseUnreadableHostFile(ctx, what);
  pretrust(ctx, place, what);
}

/**
 * Make sure Claude Code's config trusts the run's folders (A11-468, A11-511): since 2.1.326 `--add-dir` asks about a directory with no record, even with permissions bypassed, and nobody answers
 * an unattended run. The board's roots are re-asserted and the config read back (`ensureTrusted`). When the folders are still not trusted, or the config cannot be written, this is said and
 * thrown before any workspace is opened: Claude is never launched into a dialog nobody will answer, and the run fails to start like any refused start.
 * @param ctx the pool, whose trust is written
 * @param place the run's place, with its folder and its directory
 * @param what the run's name, for the log and the error
 */
function pretrust(ctx: PoolContext, place: RunPlace, what: string): void {
  try {
    ctx.trustDirs([place.folder, place.dir]);
  } catch (err) {
    log(`${what}: ${refusedStart(err)}`);
    throw new Error(refusedStart(err), { cause: err });
  }
}

/** What a start refused for a failed pre-trust says, with `err`, the failure. PURE. */
const refusedStart = (err: unknown): string => `Claude was not started: ${messageOf(err)} (A11-511)`;

/**
 * The session's herdr server answers, starting it when it does not. herdr has a service of its own (A11-169), and when it is registered the unit is started, so the server is never the instance's child
 * and survives every restart of it. Only a machine with no herdr service (a hand-run `ticket:serve`) spawns the server itself. The listing is asked without holding the loop: an instance checks the session at every start, and a herdr that is slow to answer held the board thread for each of up to twenty tries. It is asked directly, not through the board's client: twenty tries while a server starts would open herdr's breaker, which would then refuse the try that finds it up.
 * @param ctx the pool
 */
export async function ensureSession(ctx: PoolContext): Promise<void> {
  const { herdrProbe, session, settings, wait } = ctx;
  const run = (args: string[]): Promise<string> => herdrProbe(args, START_READ_MS);
  if (await readAgentsAsync(run, session) !== null) return;
  startHerdrServer(ctx);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await wait(250);
    if (await readAgentsAsync(run, session) !== null) return;
  }
  throw new Error(`herdr's ${settings.herdrSession} session did not start; start it with: herdr --session ${settings.herdrSession} server`);
}

function startHerdrServer(ctx: PoolContext): void {
  const { deps, settings } = ctx;
  const service = deps.herdrService ?? (deps.startServer === undefined ? herdrServiceOf(defaultServiceDependencies()) : undefined);
  if (service?.registered()) service.start();
  else (deps.startServer ?? defaultStartServer)(settings.herdrSession);
}
