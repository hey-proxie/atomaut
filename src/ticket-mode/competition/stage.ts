/**
 * The competition's stage on a real host: the rules of `competition.ts`, with builders in sandboxes. It publishes nothing: its result names at most one
 * patch. Everything it starts is recorded, so a stage that was killed is cleaned up by the one started after it.
 */
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import { openLiveRun, sweptRun, WORK_PREFIX } from "../../ticket-eval/run/leftovers.ts";
import { launcher } from "../../ticket-eval/run/processes.ts";
import type { GroupRecorder, Launcher } from "../../ticket-eval/run/run.types.ts";
import { toolchainOf, wallRefusal } from "../../ticket-eval/run/wall.ts";
import type { CompetitiveSettings } from "../settings/index.types.ts";
import { runCompetition } from "./competition.ts";
import type { Result, Reviewed, Stage, Used } from "./competition.types.ts";
import { readRecord } from "./record.ts";
import type { Claim, Launchers, StageHost, StageRequest, StageRun, Start, Starter, Taken, Watch } from "./stage.types.ts";
import { buildCandidate } from "./stage-build.ts";
import { makeStart, passes } from "./stage-start.ts";

const MINUTE_MS = 60_000;
const OWNER_ONLY = 0o700;
/** No reviewer is asked yet, so two candidates that both qualify go to a person. */
const NO_REVIEWER: Used<Reviewed> = { answer: { picked: null, blocks: [] }, usd: 0, tokens: 0 };

/**
 * Runs or resumes the competition of `request`, and answers its result. With the strategy off, or no sandbox on this host, nothing is started or written.
 * @param request what is built
 * @param stage what the stage reads and runs with
 */
export async function runStage(request: StageRequest, stage: StageHost): Promise<Result> {
  const settings = stage.settings();
  if (settings?.enabled !== true) {
    sweepKilled(request, stage);
    return { kind: "ordinary", reason: "the competitive strategy is off" };
  }
  const refusal = wallRefusal();
  return refusal === null ? competed(claimed(request, stage, settings), settings) : { kind: "ordinary", reason: refusal };
}

async function competed({ run, isOn, release }: Claim, settings: CompetitiveSettings): Promise<Result> {
  try {
    return await runCompetition(stageOf(run, settings, isOn));
  } finally {
    release();
  }
}

/**
 * Takes the competition of `request` for this process, having cleaned up after one that was killed. THROWS while another process runs it.
 * @param request what is built
 * @param stage what the stage reads and runs with
 * @param settings the limits it started with
 */
function claimed(request: StageRequest, stage: StageHost, settings: CompetitiveSettings): Claim {
  const live = sweptFolder(request, stage);
  const work = mkdtempSync(join(stage.host.env.TMPDIR ?? tmpdir(), `${WORK_PREFIX}competition-`));
  const record = openLiveRun(live, [work]);
  const off = watchSwitch(stage);
  const release = () => {
    off.stop();
    record.close();
  };
  const run = runOf({ request, stage, work, settings }, launchersOf(stage, record.add, off));
  return { run, release, isOn: () => !off.signal.aborted && stage.settings()?.enabled === true };
}

/** The stage under way: its `request`, `stage` and `work` folder, what `settings` leave it of time, the host's programs and what starts one (`launchers`). */
function runOf({ request, stage, work, settings }: Taken, launchers: Launchers): StageRun {
  const hidden = [stage.host.env.HOME ?? "", stage.host.stateDir].filter(Boolean);
  return { request, stage, work, ...launchers, deadline: deadlineOf(request, settings), toolchain: toolchainOf(stage.host.env, hidden) };
}

/** Ends the processes and removes the folders a killed stage of the `ticket` left in `folder`, which `log` says, and answers where a stage records what it runs. The switch does not keep them. */
function sweepKilled({ folder, ticket }: StageRequest, { log }: StageHost): string {
  const live = join(folder, "live");
  for (const line of sweptRun(live, ticket.key)) log(line);
  return live;
}

/** The folder where this process records what it runs, once what a killed stage of `request` left is gone. THROWS while another `stage` runs. */
function sweptFolder(request: StageRequest, stage: StageHost): string {
  const { folder, ticket } = request;
  mkdirSync(folder, { recursive: true, mode: OWNER_ONLY });
  const live = sweepKilled(request, stage);
  if (existsSync(join(live, "live.json"))) throw new Error(`a competition of ${ticket.key} is already running`);
  return live;
}

/** What starts each program: recorded by `add`, ended when the ticket is removed (`cancelled`) or the switch is `off`, which is read before each one. `launch` starts it as `wrap` makes it. */
function launchersOf({ cancelled, wrap }: StageHost, add: GroupRecorder, off: Watch): Launchers {
  const start = launcher(add, AbortSignal.any([cancelled, off.signal]));
  const unbudgeted: Launcher = (asked) => {
    off.read();
    return start(asked);
  };
  return { unbudgeted, launch: (asked) => unbudgeted(wrap(asked)) };
}

/** Reads the switch from `settings` every `pollMs`, and when asked, and aborts once it is off. It stays off for this stage. */
function watchSwitch({ settings, pollMs }: StageHost): Watch {
  const off = new AbortController();
  const read = () => {
    if (settings()?.enabled !== true) off.abort();
  };
  const timer = setInterval(read, pollMs);
  return { signal: off.signal, read, stop: () => clearInterval(timer) };
}

/** The time a program that starts now may run: what is left of `maxMinutes` since the competition kept in `folder` first started. */
function deadlineOf({ folder }: StageRequest, { maxMinutes }: CompetitiveSettings): StageRun["deadline"] {
  return () => {
    const now = Date.now();
    return Math.max(1, readRecord(recordPathOf(folder), now).startedAt + maxMinutes * MINUTE_MS - now);
  };
}

const recordPathOf = (folder: string): string => join(folder, "record.json");

/** The stage the rules run on, for the `run` with the limits `settings` and the switch read by `switchRead`. The starting tree is made once, and only when a check or a build needs it. */
function stageOf(run: StageRun, settings: CompetitiveSettings, switchRead: Stage["isOn"]): Stage {
  let made: Promise<Start> | null = null;
  const start: Starter = () => (made ??= makeStart(run));
  const programs: Pick<Stage, "checkStart" | "build" | "review"> = {
    checkStart: () => isStartSound(run, start),
    build: async (ask) => buildCandidate(run, await start(), ask),
    review: () => Promise.resolve(NO_REVIEWER),
  };
  return { ...programs, recordPath: recordPathOf(run.request.folder), limits: limitsOf(settings), isOn: switchRead, now: Date.now, cancelled: run.stage.cancelled };
}

const limitsOf = ({ reviewers, maxReviewRounds, maxUsd, maxMinutes }: CompetitiveSettings): Stage["limits"] => ({ reviewers, maxReviewRounds, maxUsd: maxUsd as number, maxMinutes });

/** Whether the starting tree that `start` makes for `run` can be made and passes its own check. Why not is said. */
async function isStartSound(run: StageRun, start: Starter): Promise<boolean> {
  try {
    return await isStartPassing(run, await start());
  } catch (error) {
    run.stage.log(`no starting tree: ${messageOf(error)}`);
    return false;
  }
}

async function isStartPassing(run: StageRun, start: Start): Promise<boolean> {
  const isPassing = await passes(run, { name: "start", start, patch: null });
  if (!isPassing) run.stage.log("the starting tree fails its own check in the sandbox");
  return isPassing;
}
