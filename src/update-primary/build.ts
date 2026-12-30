/** The rebuild of the primary after a move, skipped when the last successful build is still current. */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { BuildStamp, MovedCommits, ToolRunner } from "../update-primary.types.ts";
import { exitOf } from "./tool-run.ts";

/**
 * Where the last SUCCESSFUL build of the primary is recorded, inside `.git`: not a tracked file, nowhere the
 * primary's `git status` looks, and a path no worktree can mistake for its own (a worktree's `.git` is a file).
 */
const BUILD_STAMP = join(".git", "primary-build-stamp.json");

/**
 * SKIP THE REBUILD WHEN NOTHING MOVED -- #3566. `work:tick` runs this before every tick, 30 a hour, and the
 * build was unconditional: measured 11.6 to 12.4 s of wall and 27.6 to 29.9 s of CPU for a build that changed
 * nothing, which is most of the tick's `prestartMs` and CPU the `tick-cost` line cannot see (`ExecStartPre` is
 * outside the tick process).
 *
 * THE SKIP NEEDS ALL THREE: HEAD did not move, the last successful build was of this sha, and its output is
 * still on disk. The stamp is written only AFTER a build returns, so a FAILED build leaves none for this sha
 * and is retried on every tick exactly as before -- HEAD staying put after a failure must never turn a loud
 * failure into a silent stale `dist`, which is what `buildAt` forbids.
 *
 * @param root the primary checkout to build in
 * @param runAt runs `argv` in `root`; throws on a non-zero exit
 * @param moved the commits HEAD moved between
 * @param moved.before the commit HEAD was at before the move
 * @param moved.sha the commit HEAD is at now
 */
export function buildUnlessCurrent(root: string, runAt: ToolRunner, { before, sha }: MovedCommits) {
  if (!doesDeclareBuildScript(root)) return;
  if (before === sha && buildIsCurrent(root, sha)) return;
  buildAt(root, runAt);
  writeFileSync(join(root, BUILD_STAMP), JSON.stringify({ sha, outputs: builtOutputs(root) }));
}

/**
 * Does the root `package.json` of the checkout at `root` declare `scripts.build`? A missing or unreadable manifest answers no: there is nothing to build.
 * A consumer's primary (control) may have none, and `pnpm run build` there fails with "Missing script" after a move that succeeded.
 */
function doesDeclareBuildScript(root: string): boolean {
  try {
    const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))?.scripts;
    return typeof scripts?.build === "string";
  } catch {
    return false;
  }
}

/**
 * A BUILD IS CURRENT only when the last SUCCESSFUL build was of THIS sha AND every `dist` it left is still
 * there. Neither alone will do: the sha alone would trust a `dist` somebody deleted, and the outputs alone
 * would trust a `dist` built from other source.
 *
 * @param root the checkout whose build is asked about
 * @param sha the commit HEAD is at
 */
function buildIsCurrent(root: string, sha: string) {
  const stamp = readBuildStamp(root);
  if (stamp === null || stamp.sha !== sha) return false;
  const { outputs } = stamp;
  return Array.isArray(outputs) && outputs.length > 0
    && outputs.every((distribution) => typeof distribution === "string" && existsSync(join(root, distribution)) && readdirSync(join(root, distribution)).length > 0);
}

/**
 * @param root @returns {{ sha?: unknown, outputs?: unknown } | null} null when there is no stamp, or one that does not parse:
 * either way the answer is to build, which is the safe direction, so an unreadable stamp is a rebuild and not an error.
 */
function readBuildStamp(root: string): BuildStamp | null {
  if (!existsSync(join(root, BUILD_STAMP))) return null;
  return parseBuildStampOrNull(root);
}

function parseBuildStampOrNull(root: string): BuildStamp | null {
  try {
    return JSON.parse(readFileSync(join(root, BUILD_STAMP), "utf8"));
  } catch {
    return null;
  }
}

/**
 * THE `dist` DIRECTORIES THE BUILD LEFT, which is what a skip must be able to SEE: a stamp says a build
 * once succeeded, and cannot see a `dist` somebody deleted. A package whose `dist` is missing or empty is
 * left out, so a stamp written when no output existed names nothing and never licenses a skip.
 *
 * @param root @returns {string[]}
 */
function builtOutputs(root: string): string[] {
  const packages = join(root, "packages");
  if (!existsSync(packages)) return [];
  return readdirSync(packages, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join("packages", entry.name, "dist"))
    .filter((distribution) => existsSync(join(root, distribution)) && readdirSync(join(root, distribution)).length > 0);
}

/**
 * REBUILD, BECAUSE MOVING THE PRIMARY MOVES EVERY WORKTREE'S `dist` AND NOTHING ELSE DOES.
 *
 * Every linked worktree shares this checkout's `node_modules`, so a cross-package import from any of them
 * resolves to THE PRIMARY'S `dist` -- CLAUDE.md states it, and `docs/operational-lessons.md` records the
 * afternoon spent discovering that "resolves to dist" does not say whose. Fast-forwarding the primary
 * therefore advances the SOURCE that nine worktrees compile against while leaving the COMPILED OUTPUT at
 * whatever commit it was last built at.
 *
 * Measured 2026-09-09: the orchestrator's docs-only push was refused by the pre-push hook on a module
 * that `main` has and the primary's `dist` did not. A docs change, refused by a resolution failure, in a
 * worktree that had never been anything but current -- and nothing in the message could point at the
 * primary, because the primary was not what they had touched.
 *
 * THE BUILD IS PART OF THE UPDATE, not a thing to remember afterwards. That is this repository's own
 * rule: anything a human has to remember is something that does not happen. `primary:update` is already
 * the ONE sanctioned way to move this checkout (#126), which makes it the only place this can live and
 * be reached every time.
 *
 * A FAILED BUILD IS REPORTED, NEVER SWALLOWED, and never rolls the checkout back: the fast-forward has
 * already happened and is correct, and leaving a stale `dist` beside a moved source with a loud error is
 * strictly better than silently reverting a checkout somebody else may already be reading.
 *
 * THE WRAPPING LIVES HERE, NOT IN `runAt`, because what a failed build MEANS is a fact about this
 * checkout's relationship to every worktree -- true whichever package manager ran, and the reason a caller
 * needs the message at all.
 *
 * @param root @param {(root: string, argv: string[]) => void} runAt
 */
function buildAt(root: string, runAt: ToolRunner) {
  try {
    runAt(root, ["pnpm", "run", "build"]);
  } catch (error) {
    throw new Error(`the primary moved, but \`pnpm run build\` failed (exit ${exitOf(error)}). Every `
      + "worktree resolves THIS checkout's dist, so they are now compiling against a source this dist "
      + "does not match. Fix the build here before trusting a cross-package import anywhere.", { cause: error });
  }
}
