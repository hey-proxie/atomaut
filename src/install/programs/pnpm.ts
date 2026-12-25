// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// STAYS npm: the third runner is npm itself, found through `npmCliScriptCandidates`, and a machine with no corepack has nothing else to run pnpm by.
import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { npmCliScriptCandidates } from "../../lib/npm-cli-executable.ts";
import type { PinnedPnpm, PnpmSearch } from "./pnpm.types.ts";

/** The pnpm atomaut's releases are built with: `release.yml`'s `pnpm-version`. A test holds this, install.sh and CI to one value. */
export const TOOL_PNPM_VERSION = "10.34.5";

/** The three ways to reach the pinned pnpm, in the order they are tried. */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- the pinned npm-count test (remedies-say-pnpm.test.ts) pins the lines of this file that name npm, so this union stays here
export type PnpmRunner = "corepack beside node" | "corepack on PATH" | "npm exec";

/** The commands that give a machine a runner, shown first on a Homebrew Node. Both are what the ticket (A11-185) names. */
export const COREPACK_FIXES = ["brew install corepack", "npm install -g corepack"];

/**
 * Run the pinned pnpm with `args` through the first runner that exists, and say which. Throws, naming both fixes, when none does.
 * It asks for an exact version, never the pnpm on PATH or corepack's default, since either can be a version the machine's corepack cannot start.
 * Homebrew's node and Node 25 and later ship no corepack, so with none beside node or on PATH, the npm every machine has runs pnpm instead.
 * @param arguments_ the arguments to pass to pnpm
 * @param search what the choice reads from the machine, and the real machine unless a test passes its own
 * @returns the command, its arguments, and the runner that was chosen
 */
export function pinnedPnpm(arguments_: readonly string[], search: PnpmSearch = realSearch()): PinnedPnpm {
  const pinned = `pnpm@${TOOL_PNPM_VERSION}`;
  const beside = join(dirname(search.node), "..", "lib", "node_modules", "corepack", "dist", "corepack.js");
  if (search.exists(beside)) return { command: search.node, args: [beside, pinned, ...arguments_], via: "corepack beside node" };
  const onPath = search.path.split(delimiter).filter((directory) => directory !== "").map((directory) => join(directory, "corepack")).find(search.exists);
  if (onPath !== undefined) return { command: onPath, args: [pinned, ...arguments_], via: "corepack on PATH" };
  const npm = npmCliScriptCandidates("npm").find(search.exists);
  if (npm !== undefined) return { command: search.node, args: [npm, "exec", "--yes", pinned, "--", ...arguments_], via: "npm exec" };
  throw new Error(`pnpm ${TOOL_PNPM_VERSION} cannot run: there is no corepack beside node or on PATH, and no npm to run \`npm exec\` with. To fix it, run one of: ${COREPACK_FIXES.join(" ; ")}`);
}

function realSearch(): PnpmSearch {
  return { node: process.execPath, path: process.env.PATH ?? "", exists: existsSync };
}
