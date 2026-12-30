#!/usr/bin/env node
/** It keeps `ticket:review-local`'s exit codes: 0 convinced, 1 not convinced, 2 no verdict. Nothing is posted and nothing leaves the machine but the reviewer's own call. */
import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";

import { sandboxGitEnvironment } from "../../src/lib/git-environment.ts";
import { verdictOf } from "../../src/review/review-eval/reply-verdict.ts";
import { REVIEWER_EFFORT, REVIEWER_MODEL, SKILL_SOURCE } from "../../src/review/review-eval/reviewer.ts";
import { codexReviewCounted } from "../../src/run-eval/codex-reviewer.ts";
import { countingReview } from "../../src/run-eval/local-review.ts";
import { runLocalReview } from "../../src/ticket-mode/pull-opening/local-review.ts";
import type { ReviewArguments } from "./eval-review-local.types.ts";

const BIG_BUFFER = 256 * 1024 * 1024;
const runAsync = promisify(execFile);

/** The options only the stand-in gives: a worker that names one again would send the review's record or tokens elsewhere, and the eval would read its review as free. */
const STAND_IN_ONLY = ["ticket-dir", "record"];

/** The ticket's folder is named by the stand-in, since the eval's worker has no board host file to read it from, and each review's Codex tokens are appended to the record so the eval can cost the review. Only `--base` is left for the worker to give. */
function argumentsOf(): ReviewArguments {
  const { values, tokens } = parsedCommandLine();
  const repeated = STAND_IN_ONLY.find((name) => tokens.filter((token) => token.kind === "option" && token.name === name).length > 1);
  if (repeated !== undefined) return refuse(`--${repeated} is the eval's to give; run it as eval-review-local [--base <branch>]`);
  const { "ticket-dir": ticketDirectory, record, base = null } = values;
  if (ticketDirectory === undefined || record === undefined) return refuse("the eval's stand-in names --ticket-dir and --record; run it as eval-review-local [--base <branch>]");
  return { ticketDirectory, record, base };
}

function parsedCommandLine() {
  try {
    return parseArgs({ options: { "ticket-dir": { type: "string" }, record: { type: "string" }, base: { type: "string" } }, strict: true, tokens: true });
  } catch (error) {
    return refuse(`${(error as Error).message}\nusage: eval-review-local [--base <branch>]`);
  }
}

/**
 * Say why the call is refused, and exit 2, the code `ticket:review-local` gives when nothing was reviewed.
 * @param why the message to print after `eval-review-local:`
 */
function refuse(why: string): never {
  process.stderr.write(`eval-review-local: ${why}\n`);
  process.exit(2);
}

const { ticketDirectory, record, base } = argumentsOf();
const git = async (arguments_: string[]): Promise<string> => {
  const { stdout } = await runAsync("git", arguments_, { env: sandboxGitEnvironment(), encoding: "utf8", maxBuffer: BIG_BUFFER });
  return stdout;
};
const { code, out } = await runLocalReview({
  git, review: countingReview(record, codexReviewCounted), verdictOf, model: REVIEWER_MODEL, effort: REVIEWER_EFFORT, skill: `${SKILL_SOURCE}SKILL.md`,
  ticketDir: ticketDirectory, baseBranch: base, now: Date.now,
});
(code === 0 ? process.stdout : process.stderr).write(out);
process.exit(code);
