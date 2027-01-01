/**
 * The two reviewers of a competition, which are started as the builders are: recorded by the stage and ended with it. The fake one is a shell script run
 * inside the sandbox. The live one is Claude Code with no tool, started as the blind judge is (`claude-judge.ts`). Each reads its question on its input.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resultOf, tokensOfResult } from "../../../run-eval/worker.ts";
import { judgeArguments, judgeEnvironment, withoutMentions } from "../../../ticket-eval/judge/claude-judge.ts";
import type { Launcher, RunHost } from "../../../ticket-eval/run/run.types.ts";
import { inWall } from "../../../ticket-eval/run/wall.ts";
import type { Asker, Prompted, Reviewer } from "./review.types.ts";

const QUESTION = "question.txt";
const OWNER_ONLY = 0o600;

/**
 * A reviewer that runs `script` with `sh`, calls no model and spends nothing. What it prints is its answer, and a failing script gives none.
 * @param script the shell script
 * @param launch starts the sandbox
 */
export const fakeReviewer = (script: string, launch: Launcher): Reviewer => async ({ folder, prompt, timeoutMs }) => {
  asked(folder, prompt);
  const wall = { writable: folder, cwd: folder, readable: [], environment: { PATH: "/usr/bin:/bin" } };
  const ran = await launch(inWall(wall, ["/bin/sh", "-c", `( ${script}\n) < ${QUESTION}`], timeoutMs));
  return { said: ran.status === 0 && !ran.isTimedOut ? ran.stdout : null, usd: 0, tokens: 0 };
};

/**
 * A reviewer that is Claude Code on the board's own account.
 * @param host the program and the environment it starts from
 * @param pinned the model and effort of every question
 * @param pinned.model the model
 * @param pinned.effort the effort
 * @param launch starts the program
 */
export const liveReviewer = (host: RunHost, { model, effort }: Asker, launch: Launcher): Reviewer => async ({ folder, prompt, maxUsd, timeoutMs }: Prompted) => {
  asked(folder, withoutMentions(prompt));
  const arguments_ = judgeArguments({ model, effort, maxUsd, timeoutMs });
  const shell = ["-c", `exec "$0" "$@" < ${QUESTION}`, host.claude, ...arguments_];
  const ran = await launch({ program: "/bin/sh", args: shell, cwd: folder, env: judgeEnvironment(host.env, folder), timeoutMs });
  const result = resultOf(ran.stdout);
  const isAnswered = ran.status === 0 && !ran.isTimedOut && result !== null && result.is_error !== true && typeof result.result === "string";
  const cost = result?.total_cost_usd;
  return { said: isAnswered ? (result.result as string) : null, usd: typeof cost === "number" ? cost : null, tokens: tokensOfResult(ran.stdout) };
};

function asked(folder: string, prompt: string): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, QUESTION), prompt, { mode: OWNER_ONLY });
}
