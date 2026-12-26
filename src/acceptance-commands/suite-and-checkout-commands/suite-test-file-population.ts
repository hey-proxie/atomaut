/**
 * Which test files a command runs or names: a whole-suite command runs the `*.test.ts` globs of the `package.json` scripts it invokes.
 */
import { globSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { isFile, LEADING_CD, stripLeadingCd, SUITE_COMMAND, testFileRequirements, type JobCapabilities, unmetRequirements } from "../command-classes-and-declarations.ts";
import { acceptanceTree, insidePrimary } from "./acceptance-command-runner.ts";
import type { UnmetRequirement } from "./suite-test-file-population.types.ts";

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
 *
 * @param command the command line to classify
 */
export function runsTheWholeSuite(command: string): boolean {
  return suiteScriptsFor(command).length > 0;
}

/**
 * EVERY `package.json` script a command invokes, in the order it invokes them -- empty when it is not a
 * whole-suite command at all.
 *
 * THE RESOLUTION IS THE POINT (#2153). `pnpm test` and `pnpm run test:all` are not the same population and
 * must not be charged the same one; naming the script is what lets `suiteTestFiles` read that script's
 * OWN glob instead of a single hard-wired one. `pnpm test` resolves to the `test` script, and
 * `suiteTestFiles` follows its `pnpm run` delegation from there -- this function does not decide that
 * `test` means `test:ts`, because `package.json` already says so.
 *
 * PLURAL, AND #2207 IS WHY. This returned the FIRST match, from one non-global `exec`. The pattern's own
 * `(?:^|&&|\|\||;)` alternation exists to recognise a whole-suite call anywhere in a CHAIN, so
 * `pnpm run test:ts && pnpm run test:org` is a command this grammar accepts -- and it was charged
 * `test:ts`'s 220 files while the shell ran both scripts' 641. The org half's token requirement went
 * unread and the chain classified `runnable` in a job with no token: the 2026-09-09 failure again, from
 * the direction #2153 left open. A command runs every script it names, so it is charged every script it
 * names, and the union is `testFilesRunBy`'s to take.
 *
 * Deduplicated, because `pnpm test && pnpm test` runs one population twice and requires it once.
 *
 * @param command the command line whose scripts are named
 */
export function suiteScriptsFor(command: string): string[] {
  return [...new Set(command.trim().matchAll(SUITE_COMMAND).map((match) => match[1]))];
}

const suiteFilesCache: Map<string, string[]> = new Map();

/**
 * A script running another script: `pnpm run X`, or the same through a project's own passthrough, `node scripts/pnpm.mjs run X`
 * (a11ign/a11ign#3151). A box with only `corepack pnpm` has no `pnpm` on PATH for a chain's second word, so a project that
 * spells its chains through the passthrough would otherwise resolve to no glob and refuse every whole-suite acceptance.
 * The passthrough is recognised by its file name, `pnpm.mjs`, wherever the project keeps it.
 */
const SCRIPT_DELEGATION = /\b(?:p?npm|node\s+\S*pnpm\.mjs)\s+run\s+([\w:-]+)/g;

/** A file name a test runner is pointed at, whatever the runner: `x.test.ts`, `x.test.mjs`, `x.spec.tsx`. */
const NAMED_TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/**
 * For any command that names test files (or runs a whole suite -- #2221: whatever its runner), every
 * requirement a REAL file it names declares that this job's
 * `capabilities` do not satisfy -- grouped by requirement, naming every declaring file, so a refusal reads
 * as a fact about the tests rather than an opaque code. Glob arguments and files that do not exist are
 * skipped here on purpose: whether a file exists at all is `testFileArgumentsResolve`'s own question, and
 * a glob's members are not individually readable without expanding it, which this check does not attempt.
 *
 * @param command the command line whose test files are read
 * @param capabilities what this job can satisfy
 */
export function unmetCommandRequirements(command: string, capabilities: JobCapabilities): UnmetRequirement[] {
  const byRequirement: Map<string, string[]> = new Map();
  const namedFiles = testFilesRunBy(command).filter((argument) => !/[*?[{]/.test(argument) && isFile(argument));
  for (const fileArgument of namedFiles) recordUnmetRequirements(byRequirement, fileArgument, capabilities);
  return [...byRequirement].map(([requirement, files]) => ({ requirement, files }));
}

/**
 * Adds each requirement the file declares that `capabilities` do not satisfy to `byRequirement`, under the file.
 * @param byRequirement the files declaring each unmet requirement, updated in place
 * @param fileArgument the test file that is read
 * @param capabilities what this job can satisfy
 */
function recordUnmetRequirements(byRequirement: Map<string, string[]>, fileArgument: string, capabilities: JobCapabilities): void {
  const text = readFileSync(fileArgument, "utf8");
  const requests = unmetRequirements(testFileRequirements(text), capabilities);
  for (const request of requests) {
    if (!byRequirement.has(request)) byRequirement.set(request, []);
    (byRequirement.get(request) as string[]).push(fileArgument);
  }
}

/**
 * The files a command runs: every one it NAMES, plus -- for a whole-suite command -- the UNION over every
 * script it invokes. NOT `runsTheWholeSuite` + a fixed population (#2153): the same command string decides
 * both halves, so they cannot answer about different suites. The union rather than the first script
 * (#2207): a chain runs each of them, and charging it one leaves the rest's requirements unread.
 *
 * KEYED ON THE FILES, NOT ON THE RUNNER'S NAME (#2221). The requirement checks used to open by asking
 * whether the command was `tsx --test` or a whole suite, so `rstest run --include <file>` -- the form a
 * row is now REQUIRED to write -- was charged nothing, and the same corpus-requiring file was refused
 * spelled one way and handed to the runner spelled the other.
 *
 * @param command the command line whose files are listed
 */
export function testFilesRunBy(command: string): string[] {
  const named = namedTestFiles(command);
  const scripts = suiteScriptsFor(command);
  if (scripts.length === 0) return named;
  return [...new Set([...scripts.flatMap((script) => suiteTestFiles(script)), ...named])];
}

/**
 * The test files a command NAMES, in order, for whichever runner spells them.
 *
 * `tsx --test` takes every non-flag token, as it always did -- that arm is the regression control (#2221's
 * ceo amendment) and a fixture there need not be called `*.test.ts`. Any other command is read for tokens
 * that LOOK like a test file, because its other arguments are also real paths -- `--config
 * scripts/rstest/rstest.config.ts` names a file that exists and is no test -- and a flag's `=value`
 * (`--include=<file>`) is a file the runner is given, so it is read too. A token that is no file falls
 * out later on `existsSync`, so `rstest`, `run` and the flags need no list here.
 *
 * @param command the command line whose test files are named
 */
export function namedTestFiles(command: string): string[] {
  const base = leadingCdTarget(command);
  const files = /\btsx\s+--test\b/.test(command) ? tsxTestFileArguments(command) : otherRunnerTestFiles(command);
  return base === null ? files : files.map((file) => (isAbsolute(file) ? file : resolve(base, file)));
}

/**
 * The literal file/glob arguments of a `tsx --test <...>` command, in order -- split out of
 * `testFileArgumentsResolve` so the #510 requirements check below reads the SAME tokenisation rather than
 * risking a second, independently-written answer to "what files does this command name" (this file's own
 * most-repeated lesson, one row up).
 *
 * Only the tokens after `--test` are the runner's arguments: the runner's own prefix, such as `pnpm exec` or an env
 * assignment, is no file.
 *
 * @param command the `tsx --test` command line
 */
export function tsxTestFileArguments(command: string): string[] {
  const withoutTrailingComment = stripLeadingCd(command).replace(/(?:^|\s)#.*$/, "");
  const tokens = withoutTrailingComment.split(/\s+/).filter(Boolean);
  const afterRunner = tokens.slice(tokens.indexOf("--test") + 1);
  return afterRunner
    .filter((token) => !token.startsWith("-"))
    .map((token) => token.replaceAll(/^['"]|['"]$/g, ""));
}

/**
 * The directory a leading `cd <dir> &&` moves to, or null. The runner's file arguments are relative to it,
 * so `namedTestFiles` resolves them there rather than against this process's own directory -- a file
 * named after a `cd` is the file the command runs, not the same relative path somewhere else.
 * A file it names is looked up in the worktree the command runs in, not in the primary checkout.
 *
 * @param command the command line whose leading `cd` is read
 */
export function leadingCdTarget(command: string): string | null {
  const match = LEADING_CD.exec(command);
  if (match === null) return null;
  const target = match[1] ?? match[2] ?? match[3];
  const tree = acceptanceTree();
  const rest = tree?.primary ? insidePrimary(target, tree.primary) : null;
  return tree && rest !== null ? resolve(tree.worktree, `.${rest}`) : target;
}

/**
 * @param command the command line whose test-file tokens are read
 * @returns the tokens of a non-`tsx` command that look like a test file
 */
function otherRunnerTestFiles(command: string): string[] {
  const withoutTrailingComment = stripLeadingCd(command).replace(/(?:^|\s)#.*$/, "");
  return withoutTrailingComment.split(/\s+/).filter(Boolean)
    .map((token) => token.replace(/^--?[\w-]+=/, "").replaceAll(/^['"]|['"]$/g, ""))
    .filter((token) => NAMED_TEST_FILE.test(token));
}

/**
 * Every test file ONE named suite script runs, FROM THAT SCRIPT'S OWN GLOB rather than a second copy of it.
 *
 * TAKES THE SCRIPT NAME, AND #2153 IS WHY. This used to read `test:all`'s glob for every caller while
 * `runsTheWholeSuite` recognised only `pnpm test`/`pnpm run test:ts` -- so the narrow commands were charged
 * the wide population (419 of 641 files they never load, one of which refused them) and the wide ones
 * were not recognised at all and charged nothing. The predicate names the script now, and the population
 * comes from that same script: one fact, read once, in the file that already states it.
 *
 * The glob is read out of `package.json` because a hand-written copy here would be the same fact in two
 * places -- and the copy that drifts is the one that decides whether a PR's check goes red. If the file
 * cannot be read, or the named script resolves to no glob at all, this THROWS rather than returning `[]`:
 * an empty population would make that whole-suite command pass the capability gate, which is exactly the
 * hole this function was added to close -- and an unrecognised script name must reach that throw rather
 * than fall through to "this command names no test files", which is how `pnpm run test:all` used to pass.
 *
 * @param script a `package.json` script name, e.g. `test`, `test:ts`, `test:org`, `test:all`
 */
export function suiteTestFiles(script: string): string[] {
  const cached = suiteFilesCache.get(script);
  if (cached) return cached;
  const globs = suiteGlobsOf(suiteScripts(script), script);
  if (globs.length === 0) {
    throw unknownSuitePopulation(script);
  }
  const files = [...new Set(globs.flatMap((glob) => globSync(glob)))];
  suiteFilesCache.set(script, files);
  return files;
}

function unknownSuitePopulation(script: string): Error {
  return new Error(`acceptance-commands: \`${script}\` names no \`*.test.ts\` glob and delegates to no `
    + "script that does, so the suite's population is unknown. Refusing to treat that as an empty "
    + "population -- that acceptance command would then pass the capability gate having examined "
    + "nothing.");
}

function suiteScripts(script: string) {
  try {
    return JSON.parse(readFileSync("package.json", "utf8")).scripts;
  } catch (error) {
    throw new Error("acceptance-commands: could not read package.json to find what `pnpm run " + script
      + "` runs -- refusing to report a whole-suite command as needing nothing.", { cause: error });
  }
}

/**
 * Every `.test.ts` glob a `package.json` script runs, INCLUDING the ones it delegates to.
 *
 * `test` carries no glob of its own -- it is `pnpm run test:ts && pnpm run test:python` -- so resolving it
 * means following what it invokes. Doing that here rather than hard-wiring `test -> test:ts` keeps the
 * mapping where `package.json` already states it: the day `test` stops delegating to `test:ts`, this
 * follows, and a retyped pair would not. A delegate with no glob (`test:python`, whose population is the
 * pytest tree) contributes nothing, which is the right answer rather than a special case.
 *
 * `seen` is cycle protection, not memoisation: `a -> b -> a` in a scripts file would otherwise recurse
 * forever, and a scripts file is not this module's to trust.
 *
 * @param scripts the `package.json` scripts table
 * @param name the script to resolve
 * @param seen the names already visited, so a cycle ends
 */
function suiteGlobsOf(scripts: Record<string, unknown> | undefined, name: string, seen: Set<string> = new Set()): string[] {
  if (seen.has(name)) return [];
  seen.add(name);
  const script = scripts?.[name];
  if (typeof script !== "string") return [];
  const own = script.matchAll(/"([^"]*\*[^"]*\.test\.ts)"/g).map((match) => match[1]).toArray();
  const delegated = script.matchAll(SCRIPT_DELEGATION)
    .flatMap((match) => suiteGlobsOf(scripts, match[1], seen)).toArray();
  return [...own, ...delegated];
}
