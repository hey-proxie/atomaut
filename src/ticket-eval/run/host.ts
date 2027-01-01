/**
 * What `eval run` reads and runs with on a real host: the host file's state directory, clones and switches, and the board's saved model and effort.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { nameOf } from "../../run-eval/ticket-place.ts";
import { readChoice } from "../../ticket-mode/read-routes.ts";
import { readTicketSettings } from "../../ticket-mode/settings/host-file-reading.ts";
import type { TicketSettings } from "../../ticket-mode/settings/index.types.ts";
import type { RunHost } from "./run.types.ts";
import { git } from "./task-tree.ts";

const TOOL_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The real host of a run. */
export function runHost(): RunHost {
  const settings = readTicketSettings();
  const { model, effort } = readChoice(join(settings.stateDir, "tickets", "choice.json"));
  return {
    stateDir: settings.stateDir, isLiveOn, tokenCap: settings.evalTokenCap,
    sourceOf: sourceFinder(settings), toolRoot: TOOL_ROOT, claude: "claude", model, effort, env: process.env, now: Date.now,
  };
}

/** `tickets.evalLive` as the host file has it now. A file that cannot be read turns it off. */
function isLiveOn(): boolean {
  try {
    return readTicketSettings().evalLive === true;
  } catch {
    return false;
  }
}

/** Reads a commit's history from the checkout `clones` name for its repository when that holds it, else from the code host. */
function sourceFinder({ clones }: TicketSettings): RunHost["sourceOf"] {
  return (repository, sha) => {
    const checkout = clones[nameOf(repository)];
    return checkout !== undefined && existsSync(checkout) && hasCommit(checkout, sha) ? checkout : `https://github.com/${repository}.git`;
  };
}

function hasCommit(checkout: string, sha: string): boolean {
  try {
    git(["cat-file", "-e", `${sha}^{commit}`], checkout);
    return true;
  } catch {
    return false;
  }
}
