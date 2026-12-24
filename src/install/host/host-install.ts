// @ts-check
import { existsSync } from "node:fs";
import { join } from "node:path";
import { hostFilePath } from "../paths.ts";
import { runProgram, type ConventionsUpdate, type Run } from "../programs/plugin-install.ts";
import { currentLink } from "../tool-copy/tool-versions.ts";

/** The words of `text`, one line each, without the empty ones. */
const linesOf = (text: string): string[] => text.split("\n").map((line) => line.trimEnd()).filter((line) => line !== "");

/**
 * The host install of the release `current` names, as an update's upkeep step: what it printed, and what failed. Never throws.
 * The update runs it, last, on every run, because a release that ships a unit or a host file otherwise never reaches the host: `host:install` is refused inside a ticket run, and nothing else runs it.
 * It runs from `current`, the release the update has just made current, and never from a checkout, since `host.json`'s `tool` may hold nothing a release ships.
 * It runs as a program of its own, not as a call, because the code running the update is the previous release's while the units and files to install are the new release's.
 * A pass over a current host writes nothing and runs no `systemctl` that changes anything, so running it every ten minutes is cheap.
 * A failed step does not fail the update: `host:check` is where a file that stays different is reported.
 *
 * @param tool the tool's install directory (`<agent-org home>/tool`)
 * @param seams the stand-ins for the program runner, the file test, the node binary and the environment; each defaults to the real one
 * @param seams.run runs a program with its arguments and environment, and returns its status and output
 * @param seams.exists tells whether a path is there
 * @param seams.node the node binary that runs the host install
 * @param seams.env the environment the host install runs in, which names the host file
 */
export function hostInstallUpkeep(tool: string, { run = runProgram, exists = existsSync, node = process.execPath, env = process.env }: {
  run?: (file: string, args: string[], env?: Record<string, string | undefined>) => ReturnType<Run>; exists?: (path: string) => boolean; node?: string; env?: NodeJS.ProcessEnv;
} = {}): ConventionsUpdate {
  const bin = join(currentLink(tool), "src", "bin.ts");
  if (!exists(bin)) return { said: [`host install: ${tool} has no current release, so nothing was installed`], failed: [] };
  const result = run(node, [bin, "host:install", "--unattended"], { ATOMAUT_HOST: hostFilePath(env) });
  if (result.status === 0) return { said: linesOf(result.stdout), failed: [] };
  const why = result.status === null ? "it could not start" : `it exited ${result.status}`;
  return { said: linesOf(result.stdout), failed: [`host install FAILED (${why}), so the host may still run an earlier copy of what ${bin} ships:`, ...linesOf(result.stderr)] };
}
