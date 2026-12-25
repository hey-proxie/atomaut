#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:stack-live-check -- prove the stacked-pull-request retarget on GitHub before merge: a scratch branch stands in for the default branch, A is merged into it, stacked B is retargeted by the same sweep the board runs, and B's base is read back. Removes every branch and pull request it made, even when a step fails. Run it from the branch you want proved. Its one reading of GitHub is as the workers' account, the one the board's sweep acts as.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { commandExecAsync } from "./calls/command-exec.ts";
import { asyncGhRunner } from "./gh.ts";
import { runLiveCheck } from "./stack/stack-live-check.ts";

const DEFAULT_REPO = "a11ign/agent-org";
const REFUSED = 2;
const USAGE = "atomaut ticket:stack-live-check [--repo <owner/repo>]";

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await runCommand(process.argv.slice(2));

/**
 * Reads `arguments_`, and sets the exit code: 0 when the live check passed, 1 when it did not, and `REFUSED` for `arguments_` the command does not read.
 * @param arguments_ the command-line arguments
 */
export async function runCommand(arguments_: string[]): Promise<void> {
  const unknown = arguments_.filter((argument, index) => argument.startsWith("-") && argument !== "--repo" && !(index > 0 && arguments_[index - 1] === "--repo"));
  if (unknown.length > 0) refuse(`${USAGE}: ${unknown[0]} is not a flag this command reads`);
  else await checkRepositoryOf(arguments_);
}

/**
 * Runs the live check on the repository `args` name, or the default one, and sets the exit code from what it said.
 * It runs `gh` through the plugin's own runner, with `commandExecAsync` for `deps.execAsync`, since a plugin imports core's types only (ADR 0001).
 * It removes every branch and pull request it made, even when a step fails, and reads GitHub as the workers' account, the one the board's sweep acts as.
 * @param arguments_ the words after the command name
 */
async function checkRepositoryOf(arguments_: string[]): Promise<void> {
  const at = arguments_.indexOf("--repo");
  const repository = at === -1 ? DEFAULT_REPO : arguments_[at + 1] ?? "";
  if (!/^[^/\s]+\/[^/\s]+$/.test(repository)) {
    refuse(`atomaut ticket:stack-live-check: --repo ${repository} is not owner/repo`);
    return;
  }
  const passed = await runLiveCheck({ repo: repository, runId: Date.now().toString(36), gh: asyncGhRunner({ execAsync: commandExecAsync }), log: (line) => console.log(line) });
  process.exitCode = passed ? 0 : 1;
}

/** Says `message` on standard error and sets the exit code to `REFUSED`. */
function refuse(message: string): void {
  console.error(message);
  process.exitCode = REFUSED;
}
