/**
 * The judge that is Claude Code on the board's own account. It is given no tool, no settings file and no MCP server, and starts in an empty folder, so it reads its question and nothing
 * else. It spends credits, so it is asked only while `tickets.evalLive` is on.
 */
import { execFile } from "node:child_process";
import { join } from "node:path";

import { offlineEnvironment } from "../../run-eval/sandbox.ts";
import { resultOf } from "../../run-eval/worker.ts";
import { failureOf } from "../../run-eval/worker-run.ts";
import type { Ask, ClaudeHost, ClaudeJudgeAsk, Question } from "./judge.types.ts";

const BIG_BUFFER = 16 * 1024 * 1024;
/** What every at sign of a judge's prompt is shown as, and what it may so quote or repeat. */
export const FULL_WIDTH_AT = "\u{FF20}";

/**
 * The arguments of the judge. PURE.
 * @param ask what it is asked with
 * @param ask.model the model
 * @param ask.effort the effort
 * @param ask.maxUsd the most one question may spend
 */
export const judgeArguments = ({ model, effort, maxUsd }: ClaudeJudgeAsk): string[] => [
  "-p", "--output-format", "json", "--strict-mcp-config", "--setting-sources", "", "--tools", "", "--settings", JSON.stringify({ autoMemoryEnabled: false }),
  "--model", model, "--effort", effort, "--max-budget-usd", String(maxUsd),
];

/**
 * What asks Claude Code one question. It THROWS when live runs are off, and when no answer is printed in time.
 * @param host the program, the environment it starts from and the switch
 * @param ask the model, effort and limits of every question
 */
export const claudeJudge = (host: ClaudeHost, ask: ClaudeJudgeAsk): Ask => async (question) => {
  if (!host.isLiveOn()) throw new Error("the judge calls a model, and tickets.evalLive is off");
  return answerOf(await printed(host, ask, question));
};

/** The environment of a judge started in `folder`, made from `environment`: with it the judge reaches no GitHub and no host file. */
export const judgeEnvironment = (environment: ClaudeHost["env"], folder: string): Record<string, string> => ({
  ...offlineEnvironment(environment, { standIns: join(folder, "bin"), ghConfig: join(folder, "gh"), noHost: join(folder, "no-host.json") }),
  TMPDIR: folder,
});

/** What the program of `host`, asked with `ask`, printed for the question's `prompt`, started in its `folder`. It reads the prompt on its input: a long diff does not fit in an argument. */
function printed(host: ClaudeHost, ask: ClaudeJudgeAsk, { folder, prompt }: Question): Promise<string> {
  const environment = judgeEnvironment(host.env, folder);
  return new Promise((resolve, reject) => {
    const options = { cwd: folder, env: environment, encoding: "utf8" as const, timeout: ask.timeoutMs, killSignal: "SIGKILL" as const, maxBuffer: BIG_BUFFER };
    const child = execFile(host.claude, judgeArguments(ask), options, (error, stdout, stderr) => {
      if (error === null) resolve(stdout);
      else reject(new Error(failureOf(stdout, stderr) ?? `the judge did not answer: ${error.killed ? "it ran past its time" : error.message}`));
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(withoutMentions(prompt));
  });
}

/**
 * Claude Code reads the file an `@path` of its prompt names and sends it to the model, tools or none. A diff is the builder's text, so every at sign of the `prompt` is shown
 * to the judge as a full-width one, which names no file. PURE.
 */
export const withoutMentions = (prompt: string): string => prompt.split("@").join(FULL_WIDTH_AT);

function answerOf(stdout: string): string {
  const result = resultOf(stdout);
  if (result === null || result.is_error === true || typeof result.result !== "string") throw new Error(failureOf(stdout, "") ?? "the judge printed no answer");
  return result.result;
}
