#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:review-local -- the reviewer reviews a ticket worker's committed diff before its pull request opens, and the verdict is recorded for pr:open (A11-440)
/**
 * The reviewer runs read-only with no network. A ticket worker runs it after its last commit, on a machine with `tickets.localReview: true`. It exits 0 when convinced, 1 when not, and 2 with no verdict.
 */
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { REVIEWER_EFFORT, REVIEWER_MODEL, SKILL_SOURCE, verdictOf } from "../review/review-eval.ts";
import { codexReview } from "../run-eval/codex-reviewer.ts";
import { runLocalReview } from "./pull-opening/local-review.ts";
import { ticketDirectory } from "./ticket-source/ticket-paths.ts";
import { hostSettingsOf, TICKET_ENV } from "./worktree-command.ts";

const BIG_BUFFER = 256 * 1024 * 1024;
const runAsync = promisify(execFile);

const git = async (arguments_: string[]): Promise<string> => {
  const { stdout } = await runAsync("git", arguments_, { env: sandboxGitEnvironment(), encoding: "utf8", maxBuffer: BIG_BUFFER });
  return stdout;
};

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  await reviewLocalFromShell();
}

async function reviewLocalFromShell(): Promise<void> {
  refuseUnknownFlags(["--base"], { entry: import.meta.url, command: "atomaut ticket:review-local [--base <branch>]" });
  const key = requireTicketKey();
  const { values } = parseArgs({ options: { base: { type: "string" } } });
  const { code, out } = await runLocalReview({
    git, review: codexReview, verdictOf, model: REVIEWER_MODEL, effort: REVIEWER_EFFORT, skill: `${SKILL_SOURCE}SKILL.md`,
    ticketDir: ticketDirectory(hostSettingsOf(process.env), key), baseBranch: values.base ?? null, now: Date.now,
  });
  (code === 0 ? process.stdout : process.stderr).write(out);
  process.exit(code);
}

function requireTicketKey(): string {
  const key = process.env[TICKET_ENV.key] ?? "";
  if (key === "") {
    process.stderr.write(`ticket:review-local: ${TICKET_ENV.key} is unset: run it from a ticket worker's worktree, where the board sets it.\n`);
    process.exit(2);
  }
  return key;
}
