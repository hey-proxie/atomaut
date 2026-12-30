/**
 * COPIED FROM `packages/guards/src/git-env.ts` at 3418d7313 (#2658, child 3g of #69; ADR 0040, decision 4): the tool's own copy, so `agent-org` imports nothing outside its package. The product keeps its original and the two can drift, with no cross-repository pin: `copies-drifted` in `src/org-health/org-health.ts` reads them.
 * CHANGED FROM THE ORIGINAL, 33 NAMED LINES: its comments, which this repository's lint wants in blocks on declarations.
 * ==== end of copy header ====
 */
// @ts-check

/**
 * The git variables that redirect a command to another repository or index. The list documents them: sandboxGitEnvironment strips every GIT_ prefix, so the list need not be complete.
 */
export const KNOWN_GIT_REDIRECT_VARS: readonly string[] = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_CEILING_DIRECTORIES",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
];

/**
 * `process.env` with every `GIT_*` key removed, `extra` applied on top. A prefix strip, not a list lookup, so a `GIT_*` variable added later is still removed.
 * git exports GIT_DIR into hook environments, and a git spawned with an inherited env and only a cwd works on that GIT_DIR, not on cwd: an inherited GIT_DIR once put test commits in the real checkout. Every git-spawning caller strips through this function, since a copy missing one variable is silent until that variable is set.
 * The fleet's `src/git-safe-env.mjs` is a disclosed duplicate of this function, pinned equal to it by the fleet's own test.
 * @param extra variables set on top of the scrubbed environment; a `GIT_*` key given here is kept.
 */
export function sandboxGitEnvironment(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const scrubbed: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) scrubbed[key] = value;
  }
  return { ...scrubbed, ...extra };
}
