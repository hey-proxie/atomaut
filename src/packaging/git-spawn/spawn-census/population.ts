/** Which files spawn git at all: the patterns that find a spawn of git in a file's text, and the import a spawn needs. */

/**
 * `<identifier>("git", ...)`, comments stripped first. Deliberately not anchored to `execFileSync` /
 * `spawnSync` / `execFile` / `spawn` by name: `install-git-hooks.mjs` calls `run("git", ...)` through an
 * injected seam precisely so it is testable without a real git binary, and a discovery anchored to the
 * four node:child_process names would miss exactly that indirection -- the same "static derivation
 * cannot be trusted" lesson CLAUDE.md already records for CLI flag scraping.
 */
/**
 * WHAT THIS POPULATION IS NOT, MEASURED 2026-09-09 AFTER IT MISSED A REAL COLLISION (#890).
 *
 * `trunk-revert-guard.test.ts` spawned `node packages/agent-org/src/commands/trunk/trunk-revert-guard-cli.ts` with `cwd` set to the real
 * checkout. That script runs `git fetch origin` unconditionally, so a `npm test` in any worktree fetched
 * into the SHARED primary `.git` and could collide with another worktree doing the same on the
 * remote-tracking refs. A test mutating the checkout that drives the fleet.
 *
 * THIS GUARD COULD NOT SEE IT, AND IS NOT WRONG. `SPAWNS_GIT_DIRECTLY` asks whether a file's own text
 * spawns `git`, because what it classifies is ENV SCRUBBING AT THE CALL SITE -- a question that only has
 * an answer where the call is. That file's first argument is `"node"`.
 *
 * WIDENING IT IS THE WRONG FIX, and the number says so. Following one hop -- a file naming a
 * `scripts/*.mjs` that itself spawns git -- adds 75 files to a population of 82, and most are false:
 * naming a script path in prose, a glob or an assertion is not spawning it. A classification everyone has
 * to argue with is one nobody maintains.
 *
 * THE HAZARD IS A DIFFERENT ONE AND NEEDS ITS OWN GUARD: a test that runs REAL code against the REAL
 * checkout, whatever the code spawns. 16 test files pass `cwd: REPO`-style to a spawn across 29 sites,
 * and most are harmless because the thing they run only reads. Separating the writers from the readers
 * is a row of its own, not a regex here.
 */
const SPAWNS_GIT_DIRECTLY = /\b\w+\(\s*["']git["']/;

/**
 * A spawn whose FIRST ARGUMENT is an expression that can still name git: `spawnSync(process.env.GIT ?? "git", ...)`, a ternary, a concatenation. The
 * literal-argument form above cannot see these, and the call is a git spawn with the same scrubbing duty. Only the first argument is read (up to
 * its comma), so a later `"git"` in the same call -- an argument, a log line -- does not classify it.
 */
export const SPAWNS_GIT_THROUGH_EXPRESSION = /\b(?:execFileSync|execFile|execSync|spawnSync|spawn)\(\s*[^,;]*?(?:["'`]git["'`]|\bGIT(?:_\w+)?\b)/;

/** The spawning capability a file must import before it can spawn anything, whatever the callee is named. */
export const CHILD_PROCESS_IMPORT = /from\s+["']node:child_process["']|require\(\s*["']node:child_process["']/;

/**
 * A file spawns git either directly (matched above) or through `withGitSandbox`, which never appears as
 * a literal `"git"` call at the SITE it is used from -- `pre-commit-hook.test.ts`, `promotion-refuses-
 * dirty.test.ts` and `lab-reset-removal.test.ts` all migrated to it and, correctly, no longer contain the
 * literal string. Missing this second form would silently shrink the discovered population by exactly the
 * three files that motivated writing this test in the first place -- the "reader examining less than it
 * believes" failure named in this file's header, caught here by testing the discovery against the real
 * fixed files rather than trusting the regex on sight.
 */
/**
 * #1185: THE PER-SPAWN CHECK IS `local/git-spawn-scrubbed` IN a11ign, NOT IN THIS REPO. WHAT STAYS HERE, AND WHY.
 *
 * a11ign's rule asks, of each `execFileSync("git", …)`, whether its file imports AND calls a canonical helper,
 * and reports **at the spawn's line** on every lint run. atomaut has no such rule (ADR 0045 keeps the repos
 * apart), so the per-spawn check here is the tests below, and the sweep runs once in the PR suite.
 *
 * **Two things it cannot do, and they are why this file is not deleted:**
 *
 * 1. **THE POPULATION.** A rule sees one file at a time and has no census, so it cannot notice that the
 *    discovery pattern itself broke and matched nothing. `the discovery finds a non-trivial population`
 *    below is that guard, and a lint rule reporting zero is indistinguishable from a lint rule that
 *    matches nothing — which is #1165's shape and exactly what this repository files rows about.
 * 2. **THE EXEMPTIONS ARE VERIFIED, not merely listed.** `GIT_IS_DATA_NOT_A_SPAWN`'s test proves each
 *    entry names a tracked file that genuinely trips the pattern, does NOT import `node:child_process`,
 *    and carries a reason longer than a placeholder. The rule's `dataNotASpawn` option can only be a list;
 *    an exemption nobody checks is a bypass, and #1167's `guarded-by <symbol>` learned the same lesson.
 *
 * So: the per-spawn tests below hold the line, and the claims ABOUT THE SET sit beside them. Measured at the
 * conversion: 79 files spawn git and 79 scrub, so neither has a finding to make today.
 *
 * @param executable the file's own text, with its comments stripped
 */
export function spawnsGit(executable: string): boolean {
  return SPAWNS_GIT_DIRECTLY.test(executable) || SPAWNS_GIT_THROUGH_EXPRESSION.test(executable) || /\bwithGitSandbox\(/.test(executable);
}
