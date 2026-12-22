/**
 * Split out of `src/acceptance-commands/suite-and-checkout-commands.ts` so every part stays within 500 lines (max-lines burndown, module 32 declarations).,Moved: ACCEPTANCE_PATH_TOKEN, CD_AT_COMMAND_POSITION, CommandTable, FILE_EXTENSION, GLOB_METACHARACTERS, NEW_FILE_PATTERN, TSX_AT_COMMAND_POSITION, TSX_FLAG_OR_EXEC, absentPathsRefusal, acceptancePathToken, acceptancePathTokens, acceptancePathsReason, agentOrgCommand, cdIntoCheckout, commandExitStatus, commandPathTokens, declaredNewFiles, labFetchLocalPath, labFetchesIn, labPathPattern, loadsTypeScriptThroughTsx, primaryCheckoutCdReason, primaryCheckoutOfHost, runsTheWholeSuite, suiteScripts, trackedFiles, trackedFilesCache, trackedTwinsOf, tsxAcceptanceReason, tsxTestFileArgs, unresolvedAcceptancePaths, vouchedPathsRefusal. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync, execSync } from "node:child_process";
import { declaredRegionFiles, regionCovers, trackedTopLevelDirs } from "../region-paths.ts";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { HostConfigRefusal, homeHostConfig } from "../host-config.ts";
import { handRunDeclaration, stripLeadingCd } from "./command-classes-and-declarations.ts";
import { extractAcceptanceSection, suiteScriptsFor } from "./suite-and-checkout-commands-m1.ts";

/**
 * A COMMAND THAT RUNS THE WHOLE SUITE, which the capability gate could not see until 2026-09-09.
 *
 * `unmetCommandRequirements` and `unmetCommandClosureRequirements` both opened with
 * `if (!/tsx --test/.test(command)) return []`, so they asked whether the command NAMED a file needing a
 * capability. `pnpm test` names none and runs them all.
 *
 * THAT IS THE ADJACENT-PROPERTY SHAPE AGAIN, and it cost the whole afternoon's PR checks. #513 split
 * `row-claim-live.test.ts` out precisely so a `tsx --test` command naming it could be refused, and that
 * half worked. The half nobody had is the command everybody actually types: on 2026-09-09 four PRs at
 * once were red on `acceptance / run`, every one of them for `gh: To use GitHub CLI in a GitHub Actions
 * workflow, set the GH_TOKEN environment variable`, in a job that passes no token BY DESIGN because it
 * runs commands taken from a stranger's PR body. None of the four had touched the code that failed.
 *
 * The failure mode is the bad one: not a refusal naming the capability, but a red check naming the
 * PR's author for a line they never wrote. Refused, it is green with a printed reason.
 *
 * A whole-suite command requires the UNION of what every file it runs requires -- so the predicate and
 * the population must answer about the SAME script, which until #2153 they did not. This said `pnpm test`
 * runs "the recursive `.test.ts` glob under every package's `src`", and that premise stopped being true
 * when the org tooling was split out: `test:ts` globs eight product packages, `test:org` the four org
 * ones, `test:all` every package. Reading the wide glob for the narrow command charged `pnpm test` 419
 * files it cannot load and refused it for one of them; not knowing `test:org`/`test:all` by name let the
 * command that DOES run all of them through the gate having been charged nothing, which is the
 * 2026-09-09 failure above in the other direction. So this is no longer a bare yes/no: `suiteScriptsFor`
 * names the scripts, and `testFilesRunBy` charges the union of their own globs.
 */
export function runsTheWholeSuite(command: string): boolean {
  return suiteScriptsFor(command).length > 0;
}

/**
 * A whole TOKEN that is shaped like a repo-relative path -- glob metacharacters INCLUDED, deliberately.
 *
 * `*`, `?`, `[`, `]`, `{` and `}` are in the class so that `packages/**\/*.test.ts` MATCHES here and is
 * then exempted by name below. Leaving them out would exempt globs by accident, which reads identically
 * in the output and cannot be shown to be doing anything -- the exemption has to be a decision a mutation
 * can remove.
 *
 * ANCHORED WHOLE-TOKEN, never scanned out of the middle of one. `node -e "import('./packages/x/y.mjs')"`
 * carries a path inside a quoted argument this does not see, and that is the intended limit: a path this
 * cannot isolate is a path it must not make claims about (#728's rule, one function down).
 */
const ACCEPTANCE_PATH_TOKEN = /^[A-Za-z0-9_.@,+{}[\]*?-]+(?:\/[A-Za-z0-9_.@,+{}[\]*?-]+)+$/;

/** The metacharacters that make a token a pattern a RUNNER expands, rather than a file anyone can open. */
const GLOB_METACHARACTERS = /[*?[\]{}]/;

/** A trailing extension -- what separates `packages/lab/x.test.ts` from a ref like `origin/main`. */
const FILE_EXTENSION = /\.[A-Za-z0-9]{1,10}$/;

// `git ls-files` once per process, like `trackedTopLevelDirs` in `region-paths.ts` -- and, like that one,
// read only when a check needs it. Kept here rather than exported from there: #2192's Region is this file.
let trackedFilesCache: string[] | null = null;

// `New-file: <path>` on a line of its own, the same declared-and-parsed shape as `Hand-run:` above. Global,
// because a row may create several; the path is the first token, so a reason may follow it.
const NEW_FILE_PATTERN = /^[^\S\r\n]*(?:\*\*|__)?New-file:[^\S\r\n]*(?:\*\*|__)?[^\S\r\n]*`?([^\s`]+)`?[^\r\n]*$/gim;

/**
 * The refusal `row-file` prints, or `null` when every path resolves. NAMES THE PATH AND BOTH WAYS OUT:
 * #741's ruling is that a refusal stating no way forward is not a refusal a filer can follow, and here
 * there are exactly two, because the rule itself has exactly two arms -- for the Region-vouched shape
 * (#2192) they are the same two arms with different wording, so each half names both.
 * @param body the row body whose Acceptance section is read
 * @param tool the CLI to name in the refusal
 * @param [deps] the seams the refusals read: the checkouts and the tree's files
 * @param deps.exists whether a path exists on disk; `existsSync` by default
 * @param deps.trackedDirs the tree's top-level directories; read from the repository when absent
 * @param deps.regionEntries the row's `## Region` entries; read from the body when absent
 * @param deps.trackedFiles the tree's tracked paths; read from `git ls-files` when absent
 * @param deps.primaryCheckout #4322's, see `primaryCheckoutCdReason`
 * @param deps.builtInCheckout #852's built-in checkout, `null` is "cannot tell"
 */
export function acceptancePathsReason(body: string, tool: string, deps: {
    exists?: (path: string) => boolean; trackedDirs?: string[]; regionEntries?: string[]; trackedFiles?: string[];
    primaryCheckout?: string | null; builtInCheckout?: string | null;
} = {}): string | null {
  const primary = primaryCheckoutCdReason(body, tool, deps);
  if (primary) return primary;
  const tsx = tsxAcceptanceReason(body, tool); // agent-org#870
  if (tsx) return tsx;
  const unresolved = unresolvedAcceptancePaths(body, deps);
  if (unresolved.length === 0) return null;
  const halves = [
    absentPathsRefusal(unresolved.filter((hit) => !hit.twins), tool),
    vouchedPathsRefusal(unresolved.filter((hit) => hit.twins), tool),
  ];
  return halves.filter(Boolean).join("\n");
}

/**
 * EVERY PATH A ROW'S ACCEPTANCE NAMES THAT NEITHER EXISTS ON DISK NOR IS DECLARED IN ITS OWN `## Region`
 * -- #1943, and the Region half is what makes this a guard rather than a wall -- PLUS THE ONES THE REGION
 * EXCUSES ON THE STRENGTH OF A COPY, #2192.
 *
 * A row legitimately names files it will CREATE; that is most rows. What separates those from a typo is
 * already this repository's own discipline, so this asks it rather than inventing a second one: a file
 * the row will write is declared in the Region, where B4 reserves it and the lane labels can see it. A
 * stale name is in neither place. Measured 2026-09-22 over the 28 open rows carrying an Acceptance
 * section, this refuses ONE (#20, `board-summary-origin.test.ts`, against the real
 * `board-summary-check.test.ts`) -- a guard, not a wall.
 *
 * #2192: A FILER WRITES THE PATH ONCE AND COPIES IT INTO BOTH SECTIONS, so a wrong path is vouched for by
 * its own copy and the Region arm above is silent on the one shape a filer cannot see in their own body
 * (#2068 named `packages/agent-org/src/acceptance-commands.test.ts`, which never existed, twice). What
 * gives it away is the BASENAME: it is very nearly unique in this tree, so an absent, Region-excused path
 * whose basename a tracked file already bears elsewhere is most likely the right file in the wrong
 * directory. Such a path is returned WITH `twins`, the tracked files it may have meant. A row really
 * creating a second file of that name says so with a `New-file: <path>` line (`declaredNewFiles`).
 * Ambiguity is not guessed at: every tracked file with the basename is listed.
 *
 * THE REGION IS READ ONLY WHEN SOMETHING IS ABSENT, and that ordering is deliberate rather than an
 * optimisation: `declaredRegionFiles` spawns git for the tree's root files, and the overwhelmingly common
 * case (every path exists) must not pay for it or depend on it. The tracked-file list is read on the same
 * terms, only for a path the Region excused.
 *
 * @param body a row body
 *
 *   `trackedFiles` is the tree's tracked paths; a test passes its own so the twin lookup can be checked
 *   without the repository it runs in
 * @returns each absent path with the command that
 *   named it, and `twins` when it is absent only in the sense that a same-named file lives elsewhere
 */
export function unresolvedAcceptancePaths(body: string, deps: { exists?: (path: string) => boolean; trackedDirs?: string[]; regionEntries?: string[]; trackedFiles?: string[]; } = {}): { path: string; command: string; twins?: string[]; }[] {
  const { exists = existsSync, trackedDirs, regionEntries } = deps;
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return [];
  const absent: { path: string; command: string; }[] = [];
  for (const command of section.commands) {
    acceptancePathTokens(command, trackedDirs ? { trackedDirs } : {}).forEach((path) => {
      if (!exists(path) && !absent.some((seen) => seen.path === path)) absent.push({ path, command });
    });
  }
  if (absent.length === 0) return [];
  const region = regionEntries ?? declaredRegionFiles(body) ?? [];
  const declaredNew = declaredNewFiles(body);
  return absent.flatMap((hit) => {
    if (!region.some((entry) => regionCovers(entry, hit.path))) return [hit];
    if (declaredNew.includes(hit.path)) return [];
    const twins = trackedTwinsOf(hit.path, deps.trackedFiles ?? trackedFiles());
    return twins.length > 0 ? [{ ...hit, twins }] : [];
  });
}

/**
 * THE PATHS A ROW SAYS IT WILL CREATE ON PURPOSE, though a tracked file already bears the basename (#2192).
 * The genuine case is real -- 5 of 642 tracked `*.test.ts` basenames occur more than once -- and a check
 * with no way through it would be a wall, the shape #741 ruled against.
 */
export function declaredNewFiles(body: string): string[] {
  return [...body.matchAll(NEW_FILE_PATTERN)].map((match) => match[1]);
}

/**
 * Tracked files OTHER than `path` that bear its basename -- the BASENAME and not the directory, because
 * the directory is exactly what a filer misremembers. Sorted, so the refusal is stable.
 */
function trackedTwinsOf(path: string, tracked: string[]) {
  const name = basename(path);
  return tracked.filter((file) => file !== path && basename(file) === name).sort();
}

function trackedFiles() {
  trackedFilesCache ??= execFileSync("git", ["ls-files"], { encoding: "utf8", env: sandboxGitEnv() })
    .split("\n").filter(Boolean);
  return trackedFilesCache;
}

/**
 * THE REPO-RELATIVE FILES A COMMAND NAMES -- #1943, and NARROWER THAN "every path-shaped argument".
 *
 * `testFileArgumentsResolve` below refuses to generalise past `tsx --test`, and its stated reason is the
 * right one: *"treating every argument to every command as a file path would produce false refusals on
 * the many acceptance commands that take URLs, flags, or option values that merely look like paths."*
 * This does not overturn that; it narrows what counts as a path until the false refusals are gone, and
 * then MEASURES the result rather than asserting it.
 *
 * Three filters, each earning its place against a real token measured over the 28 open rows carrying an
 * Acceptance section on 2026-09-22:
 *
 *   a GLOB          `packages/lab/src/**\/*.test.ts` is expanded by a runner. Nothing can `stat` it, and
 *                   neither of the two remedies a refusal would offer applies to it.
 *   NO EXTENSION    `origin/main`, `owner/repo`, `.venv/bin/python` are path-SHAPED and name no
 *                   file in this tree. The same `\.[A-Za-z]{2,4}` discipline `pathInProse` already uses.
 *   AN UNTRACKED    `runs/model-candidate/acceptance-report.json` (#1929's own Acceptance) is PRODUCED by
 *   TOP-LEVEL DIR   the two commands above it, and `runs/` is gitignored -- so it can never exist in a
 *                   fresh checkout and can never be declared in a `## Region`, which declares tracked
 *                   files a PR will touch. A refusal whose two remedies are both unavailable is the shape
 *                   #741 ruled against. `trackedTopLevelDirs()` is the repo's own derived answer to which
 *                   roots are real (#1158), not a second hand-written list.
 *
 * WHAT THIS THEREFORE DOES NOT CATCH, and it is a silent miss rather than a wrong answer: a typo in the
 * FIRST segment (`package/lab/x.ts`), a path inside a quoted argument, and an extensionless script like
 * `scripts/git-hooks/pre-push`. Each is a real file this cannot speak about; none of them is refused
 * wrongly.
 *
 *
 * @param command the command whose repo-relative paths are extracted
 * @param [options] the extraction's seams: the tree's top-level directories
 * @param options.trackedDirs the tree's top-level directories; a test passes its own
 *   so the rule can be checked without reading the repository it runs in
 * @returns deduplicated, in the order the command names them
 */
export function acceptancePathTokens(command: string, { trackedDirs = trackedTopLevelDirs() }: { trackedDirs?: string[]; } = {}): string[] {
  const tracked = new Set(trackedDirs);
  return commandPathTokens(command)
    .filter((token) => tracked.has(token.slice(0, token.indexOf("/"))));
}

/**
 * The same extraction WITHOUT the tracked-directory filter -- every repo-relative-looking path a command
 * names, including the `runs/` ones `acceptancePathTokens` drops.
 *
 * #1973 SPLIT THIS OUT rather than copying it. `acceptancePathTokens`' three filters exist to keep a
 * refusal followable (see its own header), and the untracked-root one is the reason a `runs/` path is
 * exempt from the EXISTENCE check -- correctly, since it is produced rather than committed. But the
 * lab-fetch check below is about a path that is WRONG rather than absent, and its remedy is a rename the
 * filer can make without a corpus, so it must see exactly the tokens that filter removes. Two spellings
 * of "which words in this command are paths" is the drift #959 is about, one document along.
 *
 *
 * @returns deduplicated, in the order the command names them
 */
export function commandPathTokens(command: string): string[] {
  // #419's rule, unchanged: bash ignores an unquoted `#` and everything after it, so token extraction
  // must too, or a prose tail becomes a list of files nothing on disk could ever match.
  const withoutTrailingComment = command.replace(/(?:^|\s)#.*$/, "");
  const named = withoutTrailingComment.split(/\s+/).filter(Boolean)
    .map((raw) => acceptancePathToken(raw))
    .filter((token) => token !== null);
  return [...new Set((named as string[]))];
}

/**
 * One raw whitespace-delimited token, reduced to the repo-relative path it names, or `null`.
 */
function acceptancePathToken(rawToken: string): string | null {
  const unquoted = rawToken.replace(/^['"`]+/, "").replace(/['"`]+$/, "");
  // `--config=packages/x.ts` and `A11Y_PYTHON=.venv/bin/python` both carry their path after the LAST `=`.
  const assigned = unquoted.includes("=") ? unquoted.slice(unquoted.lastIndexOf("=") + 1) : unquoted;
  const token = assigned.replace(/^['"`]+/, "").replace(/^\.\//, "");
  if (token.startsWith("-") || !ACCEPTANCE_PATH_TOKEN.test(token)) return null;
  if (GLOB_METACHARACTERS.test(token)) return null;
  if (!FILE_EXTENSION.test(token)) return null;
  return token;
}

// #4322: `cd <dir>` AT A COMMAND'S OWN POSITION -- the start of the line, after `&&` `||` `;` `|` `(`, or opening a `bash -c '...'` string.
// A `cd` inside an `echo "cd /x"` is prose and sits after none of those, so it is not matched. Not anchored to the START the way
// `LEADING_CD` is: the second spelling #4220 carries hides the `cd` one quote deep.
const CD_AT_COMMAND_POSITION = /(?:^|&&|\|\||[;|(]|\b(?:ba|z)?sh\s+-\w*c\s+['"])\s*cd\s+(?:"([^"]*)"|'([^']*)'|([^\s&;|'")]+))/g;

/**
 * #4322: AN ACCEPTANCE THAT `cd`s INTO THIS PROJECT'S OWN PRIMARY CHECKOUT IS REFUSED. CI has no such path (#4318 died three times on
 * `cd: <a checkout>: No such file or directory`), and on the host it reads the PRIMARY checkout, which carries the change
 * only after the merge, so the line passes or fails for the wrong tree. The runner's working directory already is the repository.
 *
 * A `cd` into ANOTHER repository's checkout is not this check's business (the `Hand-run:` convention, unchanged), and a body that
 * DECLARES `Hand-run:` keeps that declaration's meaning: a human runs it and chose the directory. The refusal is for the undeclared line.
 *
 * @param body the row body whose Acceptance commands are read
 * @param tool the CLI to name in the refusal
 * @param [deps] a test names the checkouts; `null` is "cannot tell" and skips that check
 * @param deps.primaryCheckout the project's own primary checkout, `primaryCheckoutOfHost()` by default
 * @param deps.builtInCheckout #852's: the caller passes `builtInCheckoutOf` (`built-in-checkout.ts`), since this file cannot read
 *   the row's tracker without a cycle; `null` is "cannot tell"
 */
export function primaryCheckoutCdReason(body: string, tool: string, { primaryCheckout = primaryCheckoutOfHost(), builtInCheckout = null }: { primaryCheckout?: string | null; builtInCheckout?: string | null; } = {}): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands" || handRunDeclaration(body) !== null) return null;
  const hitsIn = (checkout: string | null) => (checkout === null ? [] : section.commands.filter((command) => cdIntoCheckout(command, checkout) !== null));
  const hits = hitsIn(primaryCheckout);
  if (hits.length > 0) {
    return `${tool}: REFUSING -- the Acceptance \`cd\`s into this project's own primary checkout (${primaryCheckout}): `
      + `${hits.map((command) => `\`${command}\``).join(", ")}. CI has no such path, so the \`acceptance\` job dies on `
      + "`No such file or directory` (#4318 did, three times), and on the host the line reads the PRIMARY checkout, which "
      + "carries the change only after the merge -- it would pass or fail for the wrong tree. Drop the `cd` and run the "
      + "command from the repository root, the way every row that works does. A `cd` into ANOTHER repository's checkout is not "
      + "refused here, and a command a human is meant to run takes a `Hand-run: <who runs it and why>` line.";
  }
  const builtHits = hitsIn(builtInCheckout);
  if (builtInCheckout === null || builtHits.length === 0) return null;
  return `${tool}: REFUSING -- the Acceptance \`cd\`s into the clone of the repository this row is built in (${builtInCheckout}): `
    + `${builtHits.map((command) => `\`${command}\``).join(", ")}. The row's tracker is a second tracker, so its pull request lands in `
    + "that repository, and the line would run in that clone's PRIMARY checkout, which carries the change only after the merge -- it "
    + "would pass or fail for the wrong tree, and CI has no such path. Run the command from the worktree root, the way every row that "
    + "works does. A `cd` into a repository this row is not built in is not refused here, and a command a human is meant to run takes "
    + "a `Hand-run: <who runs it and why>` line.";
}

/**
 * The project's own primary checkout, READ FROM THE HOST'S DECLARATION and not typed here (#4322 done-when 4): a project checked out
 * elsewhere is protected the same way. `null` is "cannot tell" -- no declaration is readable, as on a CI runner -- and never "there is
 * none", so the callers skip the check rather than pass it.
 */
function primaryCheckoutOfHost(): string | null {
  try {
    const host = homeHostConfig();
    return host.projects.find((project) => project.id === host.primary)?.checkout ?? null;
  } catch (cause) {
    if (cause instanceof HostConfigRefusal) return null;
    throw cause;
  }
}

/**
 * The directory inside `checkout` that `command` `cd`s into, or null. A subdirectory counts: it is the same checkout.
 * Only the two spellings #4220 carries (a bare `cd <path> && cmd`, and the same inside `bash -c '...'`) are claimed; `--prefix` and `-C`
 * are not (#4322, done-when 2).
 * @param command the command whose `cd` target is looked for
 * @param checkout the project's own primary checkout
 */
export function cdIntoCheckout(command: string, checkout: string): string | null {
  const root = checkout.replace(/\/+$/, "");
  for (const match of command.matchAll(CD_AT_COMMAND_POSITION)) {
    const target = (match[1] ?? match[2] ?? match[3]).replace(/\/+$/, "");
    if (target === root || target.startsWith(`${root}/`)) return target;
  }
  return null;
}

// agent-org#870: A COMMAND THAT LOADS TYPESCRIPT THROUGH `tsx`. The spellings are `no-loader.test.ts`'s `NAMES_TSX` -- a flag (`--import tsx`,
// `--import=tsx`, `--loader tsx`) or a runner (`pnpm exec tsx`, `tsx file.ts`) -- with TWO narrowings, both deliberate:
//  - that pattern's bare arm is `(^|\s)tsx`, and so also names `git grep -qE tsx -- .github/workflows`, a good line (#524's own Acceptance). Here the
//    bare runner must stand at a command's own position (the start, after `&&` `||` `;` `|` `(`, opening a `bash -c '...'` string, behind env
//    assignments), the same position `CD_AT_COMMAND_POSITION` reads. `(?![\w.-])` keeps `tsx-codemod` and `tsx.test.ts` out and lets `tsx/esm` through.
//  - its one-shot-runner arm (the registry's `x` runner) is NOT claimed. That runner fetches `tsx` itself, so it is not the `ERR_MODULE_NOT_FOUND` of
//    #844, and it is the spelling of the placeholder Acceptance in the fixtures of many test files (`<runner> tsx --test x`), outside this row's Region.
const TSX_FLAG_OR_EXEC = /(?:(?:--import|--loader)[= ]|\bexec\s+)['"]?tsx(?![\w.-])/;

const TSX_AT_COMMAND_POSITION = /(?:^|&&|\|\||[;|(]|\b(?:ba|z)?sh\s+-\w*c\s+['"])\s*(?:\w+=\S*\s+)*tsx(?![\w.-])/;

/**
 * agent-org#870: AN ACCEPTANCE THAT LOADS TYPESCRIPT THROUGH `tsx` IS REFUSED. 37 shipped `.acceptance/` files carry the spelling and each new one
 * fails the first time a reviewer runs it (`ERR_MODULE_NOT_FOUND: Cannot find package 'tsx'`, #844 and no verdict posted), because `no-loader.test.ts`
 * reads units and package scripts and never an Acceptance. Node strips the types itself, so the way out is the same line without the loader.
 *
 * A body that DECLARES `Hand-run:` keeps that declaration's meaning, as it does for `primaryCheckoutCdReason`: a human runs it, on a host they chose.
 *
 * @param body the row body whose Acceptance commands are read
 * @param tool the CLI to name in the refusal
 */
export function tsxAcceptanceReason(body: string, tool: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands" || handRunDeclaration(body) !== null) return null;
  const hits = section.commands.filter(loadsTypeScriptThroughTsx);
  if (hits.length === 0) return null;
  return `${tool}: REFUSING -- the Acceptance loads TypeScript through \`tsx\`: ${hits.map((command) => `\`${command}\``).join(", ")}. `
    + "`tsx` is not a dependency of this tool (#4389), so the line dies on `ERR_MODULE_NOT_FOUND: Cannot find package 'tsx'` "
    + "on every host and in CI, and no verdict is posted. Node strips the types itself: drop the loader (`--import tsx`, `--import=tsx`, "
    + "`--loader tsx`) and run `node --test <file>`, or run the script as `node <file>` in place of `tsx <file>` or `pnpm exec tsx <file>`. "
    + "A command a human is meant to run takes a `Hand-run: <who runs it and why>` line.";
}

/** Whether `command` loads TypeScript through `tsx`, which is no dependency of this tool (#4389) and so cannot run on any host or in CI. */
export function loadsTypeScriptThroughTsx(command: string): boolean {
  return TSX_FLAG_OR_EXEC.test(command) || TSX_AT_COMMAND_POSITION.test(command);
}

export function commandExitStatus(command: string, { cwd, env }: { cwd: string; env?: NodeJS.ProcessEnv; }): number {
  try {
    execSync(command, { stdio: "inherit", shell: "/bin/bash", cwd, ...(env ? { env } : {}) });
    return 0;
  } catch (error) {
    const status = (error as { status?: number }).status;
    return typeof status === "number" ? status : 1;
  }
}

function absentPathsRefusal(absent: { path: string; command: string; }[], tool: string) {
  if (absent.length === 0) return null;
  const named = absent.map(({ path, command }) => `\`${path}\` (named by \`${command}\`)`).join("; ");
  return `${tool}: REFUSING -- the Acceptance names ${absent.length} path(s) that neither exist in `
    + `this checkout nor appear in this row's \`## Region\`: ${named}. There are two ways to satisfy `
    + "this and one of them is right: FIX THE SPELLING, if the file already exists under another name -- "
    + "or DECLARE IT IN THE `## Region`, if this row is going to create it, which is how a row reserves a "
    + "file it has not written yet and what B4 reads to keep two rows off it. `Acceptance:` has been "
    + "merge-blocking since 2026-09-17, so a command naming a path that is neither does not merge red, it "
    + "does not merge -- and by then the fix costs a rewrite by somebody with less context than you have "
    + "now. Globs, paths outside the tree's tracked top-level directories, and names with no file "
    + "extension are not checked here, so a path missing from this list was not confirmed to exist.";
}

function vouchedPathsRefusal(vouched: { path: string; command: string; twins?: string[]; }[], tool: string) {
  if (vouched.length === 0) return null;
  const named = vouched.map(({ path, command, twins = [] }) =>
    `\`${path}\` (named by \`${command}\`; a tracked file already has that name: `
    + `${twins.map((twin) => `\`${twin}\``).join(", ")})`).join("; ");
  return `${tool}: REFUSING -- the Acceptance names ${vouched.length} path(s) that do not exist in this `
    + "checkout and are excused only by this row's own `## Region`, while a tracked file of the same name "
    + `lives elsewhere: ${named}. A path written once and copied into both sections is vouched for by its `
    + "own copy, so the Region cannot tell a file about to be created from a directory misremembered. "
    + "There are two ways to satisfy this and one of them is right: FIX THE SPELLING in BOTH sections, if "
    + "the tracked file named above is the one you meant -- or DECLARE THE INTENT with a `New-file: <path>` "
    + "line in the body, if this row really is creating a second file of that name, which is a real case "
    + "and stays allowed once said. Every tracked file with the name is listed rather than one picked.";
}

/**
 * `lab-fetch.yml`'s own `{{ ... }}` parameters and `*` globs, as a pattern a concrete path matches.
 */
export function labPathPattern(labPath: string): RegExp {
  // SPLIT on the placeholders rather than substituting a sentinel through them: a sentinel has to be a
  // character no path contains, and every such character is one a regex literal may not carry (`no-
  // control-regex`). Splitting leaves only real literal text to escape.
  const escaped = labPath.split(/\{\{[^}]*\}\}|\*/)
    .map((literal: string) => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[A-Za-z0-9._+-]+");
  return new RegExp(`^${escaped}$`);
}

/**
 * Where `lab:fetch` actually writes, from the playbook's own "Name it after what it actually is" task:
 * `runs/fetched/<out>.<artifact><extension of the source>`.
 *
 * The extension comes from the LAB path for the reason that task states -- every artifact was JSON until
 * `promoted-weights` (safetensors) and `promoted-changeset` (markdown), and a hardcoded `.json` here would
 * name a file after a format it is not. A globbed source keeps the extension after its last dot.
 */
export function labFetchLocalPath(artifact: string, out: string, labPath: string): string {
  const extension = /(\.[A-Za-z0-9]+)$/.exec(labPath)?.[1] ?? ".json";
  return `runs/fetched/${out}.${artifact}${extension}`;
}

/**
 * Every `-e artifact=<name>` a `lab:fetch` invocation carries, with that same command's `-e out=`.
 */
export function labFetchesIn(commands: string[]): { artifact: string; out: string; command: string; }[] {
  const fetches: { artifact: string; out: string; command: string; }[] = [];
  for (const command of commands.filter((candidate) => /\blab:fetch\b/.test(candidate))) {
    const out = /-e\s+out=([A-Za-z0-9._-]+)/.exec(command)?.[1] ?? "candidate";
    for (const [, artifact] of command.matchAll(/-e\s+artifact=([A-Za-z0-9._-]+)/g)) {
      fetches.push({ artifact, out, command });
    }
  }
  return fetches;
}

/**
 * A command name -> the program under the tool's `src/` that runs it: `src/commands.ts`'s `COMMANDS` (#3068).
 */
export type CommandTable = Record<string, string>;

/**
 * The command name when `tokens` run the tool through its `bin` (`atomaut <command>`, `pnpm exec atomaut <command>`),
 * else null. A flag where the command should be is no command.
 */
export function agentOrgCommand(tokens: string[]): string | null {
  const at = tokens[0] === "atomaut" ? 0
    : tokens[0] === "npx" && tokens[1] === "atomaut" ? 1
      : tokens[0] === "pnpm" && tokens[1] === "exec" && tokens[2] === "atomaut" ? 2 : -1;
  const command = tokens[at + 1];
  return at === -1 || command === undefined || command.startsWith("-") ? null : command;
}

/**
 * The literal file/glob arguments of a `tsx --test <...>` command, in order -- split out of
 * `testFileArgumentsResolve` so the #510 requirements check below reads the SAME tokenisation rather than
 * risking a second, independently-written answer to "what files does this command name" (this file's own
 * most-repeated lesson, one row up).
 */
export function tsxTestFileArgs(command: string): string[] {
  const withoutTrailingComment = stripLeadingCd(command).replace(/(?:^|\s)#.*$/, "");
  const tokens = withoutTrailingComment.split(/\s+/).filter(Boolean);
  // #3026: ONLY WHAT FOLLOWS `--test` IS THE RUNNER'S ARGUMENTS. The runner's own prefix (`pnpm exec`, an
  // env assignment) is no file, and `testFileArgumentsResolve` reported `pnpm, exec` as "matched no file" for
  // the very spelling the engineer brief tells a row to use.
  const afterRunner = tokens.slice(tokens.indexOf("--test") + 1);
  return afterRunner
    .filter((token) => !token.startsWith("-"))
    .map((token) => token.replace(/^['"]|['"]$/g, ""));
}

export function suiteScripts(script: string) {
  try {
    return JSON.parse(readFileSync("package.json", "utf8")).scripts;
  } catch (cause) {
    throw new Error("acceptance-commands: could not read package.json to find what `pnpm run " + script
      + "` runs -- refusing to report a whole-suite command as needing nothing.", { cause });
  }
}
