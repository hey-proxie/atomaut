#!/usr/bin/env node
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { tokensOfResult } from "../../src/run-eval/worker.ts";
import { ANSWER_TIMEOUT_MS, resultOf } from "../../src/ticket-mode/decisions/auto-answer.ts";
import { judgementOf, judgePrompt, kindScoresOf, publicResultOf, replay } from "../../src/ticket-mode/decisions/auto-answer-replay.ts";
import type { ReplayCase, ReplayResult } from "../../src/ticket-mode/decisions/auto-answer-replay.types.ts";
import { readTicketSettings } from "../../src/ticket-mode/settings/host-file-reading.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The value after `--name` on the command line, or `fallback`.
 * @param name the option's name, without the dashes
 * @param fallback the value when the option is not given
 */
const option = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1] ?? fallback;
};


const spent = { tokens: 0 };

/**
 * Ask `model` through `claude -p`, as `askClaude` does, and add the tokens it reports to `spent.tokens`.
 * It runs with no tools and no MCP server, in an empty folder of its own: the set holds the sources as they stood before the person answered, so nothing may read the tracker, the code host or a run.
 * @param prompt the text sent on stdin
 * @param model the model to ask
 */
const claude = (prompt: string, model: string): Promise<string> => new Promise((resolve, reject) => {
  const cwd = mkdtempSync(join(tmpdir(), "auto-answer-replay-"));
  const child = execFile("claude", ["-p", "--model", model, "--output-format", "json", "--strict-mcp-config", "--no-session-persistence", "--tools", ""],
    { cwd, timeout: ANSWER_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
    (error, stdout) => {
      spent.tokens += tokensOfResult(stdout) ?? 0;
      return error === null ? resolve(resultOf(stdout)) : reject(error);
    });
  child.stdin?.end(prompt);
});

const settings = readTicketSettings();
const { model: liveModel = "haiku", threshold: liveThreshold = 1 } = settings.autoAnswer ?? {};
/**
 * The set is the host's, not the repository's: atomaut is public, and the questions, answers and tickets are the organisation's own, so only the public result is written into this checkout.
 */
const setFile = option("set", join(settings.stateDir, "evals", "auto-answer", "answered.json"));
const cases = JSON.parse(readFileSync(setFile, "utf8")) as ReplayCase[];
const model = option("model", liveModel);
const judgeModel = option("judge", "sonnet");
const threshold = Number(option("threshold", String(liveThreshold)));
if (!(threshold > 0 && threshold <= 1)) throw new Error(`--threshold must be a number above 0 and at most 1, not ${option("threshold", "")}`);
/**
 * Evals have a token cap in config, so a run stops before a question once the tokens spent reach it.
 */
const cap = settings.evalTokenCap;

const judge = async (question: string, personAnswer: string, autoAnswer: string) => {
  const read = judgementOf(await claude(judgePrompt(question, personAnswer, autoAnswer), judgeModel));
  if (read === null) throw new Error("the judge's reply could not be read");
  return read;
};

/**
 * As many cases at once as `atomaut budget run` gave this command, and four with none given.
 */
const jobs = Number(option("jobs", process.env.ATOMAUT_BUDGET_JOBS ?? "4"));
const results = await replay(cases, { ask: claude, model, judge, threshold }, { isSpent: () => spent.tokens >= cap, jobs });
const kinds = kindScoresOf(results);
const isCapped = results.length < cases.length;
const capNote = isCapped ? `Capped at ${cap} tokens after ${results.length} of ${cases.length} questions.\n` : "";
const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const stored: ReplayResult = { ranAt: new Date().toISOString(), sha, model, judgeModel, threshold, capped: isCapped, kinds, results };
mkdirSync(dirname(setFile), { recursive: true });
writeFileSync(join(dirname(setFile), "result.json"), `${JSON.stringify(stored, null, 2)}\n`);
writeFileSync(join(root, "evals", "auto-answer", "result.json"), `${JSON.stringify(publicResultOf(stored), null, 2)}\n`);
process.stdout.write(`${capNote}A run's own question: ${kinds.run.verdict}\nA reviewer's ask: ${kinds.review.verdict}\nTokens spent: ${spent.tokens}.\n`);
