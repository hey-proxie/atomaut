/**
 * The two builders of a trial. The fake one is a shell script run wholly inside the sandbox. The live one is Claude Code, whose program stays outside to reach the provider while each of its
 * shell commands runs inside the sandbox, and which is given no other tool (ADR 0031).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { offlineEnvironment } from "../../run-eval/sandbox.ts";
import { resultOf, tokensOfResult } from "../../run-eval/worker.ts";
import { failureOf } from "../../run-eval/worker-run.ts";
import { firstPrompt } from "../../ticket-mode/worker-files/worker-files.ts";
import type { BuildAsk, Builder, Built, Launcher, LiveAsk, LivePlaces, Pinned, Ran, RunHost } from "./run.types.ts";
import { inWall, wallScript } from "./wall.ts";

const LIVE_SETTINGS = JSON.stringify({ autoMemoryEnabled: false, skipDangerousModePermissionPrompt: true });
const EXECUTABLE = 0o700;
const CENTS = 100;

const outputOf = ({ stdout, stderr }: Ran): string => `${stdout}${stderr}`;

const ended = (ran: Ran, reason: string | null): Pick<Built, "end" | "reason"> => {
  if (ran.isTimedOut) return { end: "timeout", reason: "the builder ran past its time" };
  return reason === null && ran.status === 0 ? { end: "done", reason: null } : { end: "crashed", reason: reason ?? `the builder exited ${ran.status}` };
};

/**
 * A builder that runs `script` with `sh`, calls no model and spends nothing.
 * @param script the shell script
 * @param launch starts the sandbox
 */
export const fakeBuilder = (script: string, launch: Launcher): Builder => async ({ wall, timeoutMs }) => {
  const ran = await launch(inWall(wall, ["/bin/sh", "-c", script], timeoutMs));
  return { ...ended(ran, null), tokens: 0, costUsd: 0, output: outputOf(ran) };
};

/**
 * A builder that is Claude Code on the board's own account.
 * @param host the program and the environment it starts from
 * @param pinned the model and effort of every trial
 * @param launch starts the program
 */
export const liveBuilder = (host: RunHost, pinned: Pinned, launch: Launcher): Builder => async (ask) => {
  const { box, timeoutMs, maxUsd } = ask;
  const arguments_ = liveArguments({ ticketDir: join(box, "ticket"), ...pinned, maxUsd });
  return liveOutcome(await launch({ program: host.claude, args: arguments_, cwd: outsideOf(box).cwd, env: liveEnvironment(host, ask), timeoutMs }));
};

/**
 * The arguments of a live builder: no settings file of the task tree's is loaded, since a hook in one would run outside the sandbox, and `Bash` is its only tool. PURE.
 * @param ask what the builder is started with
 * @param ask.ticketDir the folder that holds its brief
 * @param ask.model the model
 * @param ask.effort the effort
 * @param ask.maxUsd the most it may spend
 */
export function liveArguments({ ticketDir, model, effort, maxUsd }: LiveAsk): string[] {
  return [firstPrompt(ticketDir), "-p", "--output-format", "json", "--strict-mcp-config", "--setting-sources", "", "--tools", "Bash", "--dangerously-skip-permissions",
    "--settings", LIVE_SETTINGS, "--model", model, "--effort", effort, ...(maxUsd === null ? [] : ["--max-budget-usd", (Math.floor(maxUsd * CENTS) / CENTS).toFixed(2)])];
}

/**
 * The environment of the program of a live builder, with the script that puts each of its shell commands in the sandbox, written where the sandbox cannot change it.
 * @param host the environment it starts from
 * @param ask the trial
 * @param ask.box its folder
 * @param ask.wall its sandbox
 */
function liveEnvironment(host: RunHost, { box, wall }: BuildAsk): Record<string, string> {
  const { outside, temporary } = outsideOf(box);
  const shell = join(outside, "wall.sh");
  writeFileSync(shell, wallScript(wall, temporary), { mode: EXECUTABLE });
  const offline = offlineEnvironment(host.env, { standIns: join(outside, "bin"), ghConfig: join(outside, "gh"), noHost: join(outside, "no-host.json") });
  return { ...offline, CLAUDE_CODE_SHELL_PREFIX: shell, CLAUDE_CODE_TMPDIR: temporary, TMPDIR: temporary };
}

/** The folder beside a trial's `box`, which its sandbox cannot write. */
export const outsideFolder = (box: string): string => `${box}.outside`;

/**
 * The folders of the program of a live builder, beside the trial's `box` and never in it: what the sandbox can write, the program must not run, read or start in.
 * @param box the trial's folder
 */
function outsideOf(box: string): LivePlaces {
  const outside = outsideFolder(box);
  const folders = { outside, temporary: join(outside, "tmp"), cwd: join(outside, "cwd") };
  mkdirSync(folders.temporary, { recursive: true });
  mkdirSync(folders.cwd, { recursive: true });
  return folders;
}

/** What the program of a live builder printed and how it ended (`ran`), as the trial counts it. */
function liveOutcome(ran: Ran): Built {
  const result = resultOf(ran.stdout);
  const isAnswered = result !== null && result.is_error !== true && ran.status === 0;
  const failure = isAnswered ? null : failureOf(ran.stdout, ran.stderr) ?? "the builder printed no result";
  const cost = result?.total_cost_usd;
  return { ...ended(ran, failure), tokens: tokensOfResult(ran.stdout), costUsd: typeof cost === "number" ? cost : null, output: outputOf(ran) };
}
