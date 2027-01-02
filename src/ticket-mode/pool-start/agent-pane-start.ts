/**
 * Starting a run's Claude in a terminal of its own, and making sure the terminals answer before a start.
 */
import { closesSettled, hasClosesOut } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { refuseUnreadableHostFile } from "../run-environment/host-file-check.ts";
import { capPane } from "../run-scope/cap-pane.ts";
import { RUN_UNIT_ENV, runUnitName } from "../run-scope/scope.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import type { OpenedPane, StartOptions, StartPlace } from "./agent-pane-start.types.ts";

export { isPaneShellNotReady } from "../terminals/herdr-start.ts";

/** How long a start's settling waits for a read or a key it asks of herdr, in ms: the cut a synchronous call had, which holds no loop now (A11-282). */
export const START_READ_MS = 30_000;

/**
 * Open a workspace of the pool `context` named `place.name` in `place.folder`, with `env` in its shell, and start Claude in it with `tail` after the command. Returns
 * the workspace and its pane, or throws with herdr's reason, naming `what`, after closing anything it opened (`terminals/herdr-start.ts`). The folder and `place.dir`, the one `--add-dir` names, must be
 * trusted in Claude Code's config first ({@link pretrust}): when they are not, it throws before opening anything. A run queued again at once opens its workspace after the close of the one it replaces, as when that close held the loop.
 * @param context the pool
 * @param place the run's place: its name, its folder and its directory
 * @param options what the start is made of
 * @param options.env the environment of the workspace's shell
 * @param options.tail the arguments after the command that starts Claude
 * @param options.what the run's name, for the log and the error
 */
export async function startAgent(context: PoolContext, place: StartPlace, options: StartOptions): Promise<OpenedPane> {
  const { what } = options;
  refuseDoomedStart(context, place, what);
  if (hasClosesOut(context)) await closesSettled(context);
  const opened = await openCappedTerminal(context, place, options);
  context.startedHere.add(place.name);
  context.envLost.delete(place.name);
  return opened;
}

/**
 * Open the terminal of `place` in the pool `context` and start Claude in it. Its shell is put in its run's scope before anything starts in it (HEY-141): the unit is named after `place.runId`, or after the
 * workspace for a run of the board's own, and `what` is what the log calls the run.
 * @param context the pool
 * @param place the run's place and id
 * @param options what the start is made of
 * @param options.env the environment of the workspace's shell
 * @param options.tail the arguments after the command that starts Claude
 * @param options.what the run's name, for the log and the error
 */
function openCappedTerminal(context: PoolContext, place: StartPlace, { env, tail, what }: StartOptions): Promise<OpenedPane> {
  const unit = runUnitName(place.runId ?? place.name);
  return terminalsOf(context).start({
    name: place.name,
    folder: place.folder,
    env: context.deps.runScopes === undefined ? env : { ...env, [RUN_UNIT_ENV]: unit },
    agentArguments: tail,
    what,
    beforeAgent: (pane) => capPane(context, { label: what, unit, pane }),
  });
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
 * The board's terminals answer, herdr's server being started when it does not (`terminals/herdr-terminals.ts`).
 * @param context the pool
 */
export const ensureSession = (context: PoolContext): Promise<void> => terminalsOf(context).ready();
