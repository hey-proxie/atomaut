/** The stand-in runs: a pool context over the scratch herdr alone, and a stand-in `claude` started in a workspace for each run. */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { newPoolContext } from "../../../ticket-mode/pool/pool-context.ts";
import type { PoolContext } from "../../../ticket-mode/pool/pool-context.types.ts";
import type { PoolDependencies } from "../../../ticket-mode/pool/pool-seams.types.ts";
import { runPlace } from "../../../ticket-mode/pool/pool-state.ts";
import { readScreen } from "../../../ticket-mode/pool-resume/agent-pane.ts";
import { LIVE_RESTART_READS } from "../../../ticket-mode/pool-resume/restart-reading.ts";
import type { Entry, Queue } from "../../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { enqueue, replace } from "../../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../../../ticket-mode/queue-store/queue.ts";
import { livePaneEnvironment, runEnvironmentOf } from "../../../ticket-mode/run-environment/run-environment.ts";
import { parseTicketSettings } from "../../../ticket-mode/settings/settings-parse.ts";
import { defaultGit } from "../../../ticket-mode/worktree-ready/worktree.ts";
import { asked, awaitAnswer, CheckFailedError, isReadyWithin, poolHerdr, refusalFrom, STARTED, unitStart } from "../herdr-restart-scratch.ts";
import type { Scratch } from "../herdr-restart-scratch.types.ts";
import { COMMAND } from "./command-words.ts";
import type { StandInWorkspace } from "./stand-ins.types.ts";

/** The stand-in runs' ticket keys, which no tracker has. */
export const KEYS = ["HRC-1", "HRC-2"] as const;

/** A pool context over the herdr of `scratch` once it answers, with the stand-in runs up in it. */
export async function contextWithStandIns(scratch: Scratch): Promise<PoolContext> {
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
    herdrAsync: herdr, git: defaultGit, originRun: unused("the origin reads"), fleetStatus: unused("the fleet client"), fleetTrial: unused("the fleet client"), paneEnv: livePaneEnvironment(herdr, scratch.session, { environ: scratch.readEnviron }), hostFile: join(scratch.tmp, "host.json"),
    restartReads: { bootId: LIVE_RESTART_READS.bootId, herdrStart: () => unitStart(scratch) },
  };
}

/** A part of the pool's deps the restart pass never uses: touching it fails the check, naming `name`. */
const unused = <T extends object>(name: string): T => new Proxy({} as T, { get: () => { throw new Error(`${name} is not used by ${COMMAND}`); } });

/** Starts each stand-in of `context` in the herdr of `scratch`, waits for it, and reports how herdr resumes it. */
async function startStandIns(context: PoolContext, scratch: Scratch): Promise<void> {
  for (const key of KEYS) await openStandIn(context, scratch, key);
  const absent = await missingAt(context, scratch, 1);
  if (absent !== null) throw new CheckFailedError(`the stand-in for ${absent} did not start`);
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
export const entryOf = (context: PoolContext, key: string): Entry => present(context.store.get().entries.find((entry) => entry.ticket.key === key), "the queue entry of the stand-in run");

/** The variables the board of `context` sets for the run of `key`, as `KEY=value`. */
const variablesOf = (context: PoolContext, key: string): string[] => Object.entries(runEnvironmentOf(context, entryOf(context, key))).map(([name, value]) => `${name}=${value}`);

/** The command that starts the stand-in of `scratch` for `key` with the variables `context` gives its run. */
const launchOf = (context: PoolContext, scratch: Scratch, key: string): string[] => ["env", ...variablesOf(context, key), scratch.standIn];

/** `word` as one word of a shell's command line. */
const quoted = (word: string): string => `'${word.replaceAll("'", String.raw`'\''`)}'`;

/** Waits until every stand-in of `context` shows its start number `start`, as `scratch` waits. @returns the first key that never did, or null */
export async function missingAt(context: PoolContext, scratch: Scratch, start: number): Promise<string | null> {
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
  if (!taken) throw new CheckFailedError(`herdr would not take the command that resumes ${key}: ${refusal}`);
}

/** The herdr call that reports how the stand-in of `scratch` for `key` in `context` is resumed: its launch command and a session id. */
function resumeReport(context: PoolContext, scratch: Scratch, key: string): string[] {
  const id = randomUUID();
  return ["pane", "report-agent-session", present(entryOf(context, key).pane, "the pane of the stand-in run"), "--source", "atomaut:restart-check", "--agent", "claude", "--agent-session-id", id,
    "--", ...launchOf(context, scratch, key), "--resume", id];
}
