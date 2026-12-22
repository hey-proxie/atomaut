import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import {
  ENV_ASSIGNMENT, LEADING_CD, SUITE_SCRIPTS, handRunDeclaration, isFile, needsToken,
  stripLeadingCd, testFileRequirements, type JobCapabilities, unmetRequirements,
} from "./command-classes-and-declarations.ts";
import { TRAILING_COMMENTARY, extractAcceptanceSection, labFetchArtifacts, suiteScriptsFor } from "./suite-and-checkout-commands-m1.ts";
import { agentOrgCommand, commandExitStatus, commandPathTokens, labFetchLocalPath, labFetchesIn, labPathPattern, suiteScripts, tsxTestFileArgs } from "./suite-and-checkout-commands-m2.ts";
import type { CommandTable } from "./suite-and-checkout-commands-m2.ts";
export { acceptancePathTokens, acceptancePathsReason, agentOrgCommand, cdIntoCheckout, declaredNewFiles, loadsTypeScriptThroughTsx, primaryCheckoutCdReason, runsTheWholeSuite, tsxAcceptanceReason, tsxTestFileArgs, unresolvedAcceptancePaths } from "./suite-and-checkout-commands-m2.ts";
export type { CommandTable } from "./suite-and-checkout-commands-m2.ts";
export { endsInOperator, endsInsideQuote, extractAcceptanceSection, extractSection, labFetchArtifacts, suiteScriptsFor } from "./suite-and-checkout-commands-m1.ts";

/** The one file that states where every fetchable artifact lives on the lab -- #1973, `labFetchArtifacts`. */
const LAB_FETCH_PLAYBOOK = "packages/control/ansible/lab-fetch.yml";

// #859 (a11ign#4957, cause 2): AN ACCEPTANCE RUNS IN THE CLAIMED WORKTREE. `execSync` was given no `cwd`, so a command ran wherever `pr:open`
// happened to be started, and the rows' own `cd <primary checkout> && ...` ran the PRIMARY checkout, which carries the change only after the
// merge: the Acceptance tested the wrong tree. Refusing that `cd` at filing is #852's; this is the run, and the rewrite that keeps the rows
// filed before it correct without amending their claimed bodies.

// The `cd` that OPENS a command: the start of the line, or the start of the `bash -c '...'` string that is the command (the second spelling
// #4220 carries, and four of the fourteen rows' own). A `cd` after `&&` or `;` is not leading and is left where it is.
const RUN_LEADING_CD = /^(\s*(?:(?:ba|z)?sh\s+-\w*c\s+['"]\s*)?cd\s+)("[^"]*"|'[^']*'|[^\s&;|'")]+)/;

/**
 * Runs one Acceptance command FOR REAL, in the top level of the worktree the process was started in, and prints the rewrite line first when a
 * leading `cd` into the primary checkout was pointed at that worktree. The ONE runner: `pr-open.ts`'s check and CI's `main` both call it.
 *
 * @param command the Acceptance command to run
 * @param [options] the run's seams: the child's environment and where the process was started
 * @param options.env the child's environment (the process's, when absent)
 * @param options.cwd where the process was started, and is the
 *   directory the command runs in when it is no working tree at all
 * @returns the command's exit code
 */
export function runAcceptanceCommand(command: string, { env, cwd = process.cwd() }: { env?: NodeJS.ProcessEnv; cwd?: string; } = {}): number {
  const tree = acceptanceTree(cwd);
  let toRun = command;
  if (tree?.primary) {
    const rewrite = rewriteLeadingCd(command, tree.primary, tree.worktree);
    if (rewrite) {
      toRun = rewrite.command;
      console.log(rewrite.line);
    }
  }
  return commandExitStatus(toRun, { cwd: tree?.worktree ?? cwd, env });
}

/**
 * `command` with a LEADING `cd` into `primary` (or a directory in it) pointed at `worktree` instead, or null when it has none. The target is
 * rewritten to `.` or `./sub` -- relative, because the command runs with `cwd` at the worktree's top level and so the path needs no quoting
 * the original did not -- and `line` says so, for the run to print first. A `cd` into another repository's checkout is not this check's.
 */
export function rewriteLeadingCd(command: string, primary: string, worktree: string): { command: string; line: string; } | null {
  const match = RUN_LEADING_CD.exec(command);
  if (match === null) return null;
  const token = match[2];
  const quote = /^["']/.test(token) ? token[0] : "";
  const target = quote ? token.slice(1, -1) : token;
  const rest = insidePrimary(target, primary);
  if (rest === null || primary === worktree) return null;
  const relative = `.${rest}`;
  return {
    command: `${match[1]}${quote}${relative}${quote}${command.slice(match[0].length)}`,
    line: `RUN-IN-WORKTREE: a leading \`cd ${target}\` is into the primary checkout (${primary}); run in this worktree (${worktree}) as \`cd ${relative}\``,
  };
}

/** What follows `primary` in `target` (`""`, or `"/sub/dir"`), or null when `target` is not in that checkout. */
function insidePrimary(target: string, primary: string): string | null {
  const root = primary.replace(/\/+$/, "");
  const path = target.replace(/\/+$/, "");
  return path === root || path.startsWith(`${root}/`) ? path.slice(root.length) : null;
}

/**
 * The top level of the git working tree `cwd` is in, and the PRIMARY checkout of the repository that tree belongs to (the parent of its
 * common `.git`, which is the primary checkout for a linked worktree too). `null` is "cannot tell" -- `cwd` is no working tree -- and the
 * callers then run as they always did; `primary` is `null` for a bare or separate-git-dir repository, which has no such checkout to name.
 */
export function acceptanceTree(cwd: string = process.cwd()): { worktree: string; primary: string | null; } | null {
  try {
    return gitTreeOf(cwd);
  } catch {
    return null;
  }
}

function gitTreeOf(cwd: string): { worktree: string; primary: string | null; } | null {
  const [worktree, common] = execFileSync("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
    { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "ignore"] }).split("\n");
  if (!worktree) return null;
  return { worktree, primary: basename(common ?? "") === ".git" ? dirname(common) : null };
}

/**
 * The refusal `row-file` prints, or `null`. NAMES THE PATH MEANT, because that is the whole remedy: there
 * is exactly one right answer here, unlike the two-armed rule above, and a refusal that made the filer go
 * and read an Ansible playbook to find it would be followable only in principle (#741).
 * @param body the row body whose Acceptance commands are read
 * @param tool the CLI to name in the refusal
 * @param [deps] the rule's seams: the playbook the fetch's paths are checked against
 * @param deps.playbook the playbook text, so the rule can be checked without the file
 */
export function labFetchPathReason(body: string, tool: string, deps: { playbook?: string; } = {}): string | null {
  const hits = labFetchPathHits(body, deps);
  if (hits.length === 0) return null;
  const named = hits.map(({ labPath, localPath, artifact }) =>
    `\`${labPath}\` (where \`${artifact}\` lives ON THE LAB) should be \`${localPath}\``).join("; ");
  return `${tool}: REFUSING -- the Acceptance fetches ${hits.length === 1 ? "an artifact" : "artifacts"} `
    + `with \`lab:fetch\` and then reads the LAB's path for ${hits.length === 1 ? "it" : "them"}, not the `
    + `path the fetch writes here: ${named}. \`lab-fetch.yml\`'s own "Name it after what it actually is" `
    + "task renames every artifact to `runs/fetched/<out>.<artifact><ext>` so two candidates cannot "
    + "overwrite each other. This matters because of the DIRECTION OF THE ERROR: `jq -e` exits 1 on a "
    + "false predicate and 2 on a missing file, and a shell `&&` chain cannot tell them apart -- so a run "
    + "whose data genuinely failed its bound and this typo both read as \"the Acceptance did not pass\", "
    + "and only one of them is your code. Use the path named above.";
}

/**
 * EVERY ACCEPTANCE READ THAT NAMES THE LAB'S PATH FOR AN ARTIFACT THE SAME ACCEPTANCE FETCHES -- #1973.
 *
 * `jq -e` exits 1 on a FALSE predicate and 2 on a MISSING FILE, and a shell `&&` chain cannot tell them
 * apart. So a row whose data genuinely failed its bound and a row that read the wrong path both surface as
 * "the Acceptance did not pass", and only the second is an apparatus fault. #1929 had exactly that: it
 * fetched `artifact=acceptance-report` and then read `runs/model-candidate/acceptance-report.json`, which
 * is where that file lives ON THE LAB -- locally the fetch had written
 * `runs/fetched/candidate.acceptance-report.json`, and the `jq` never evaluated its own predicate.
 *
 * NARROW ON PURPOSE, and each condition is load-bearing rather than defensive:
 *
 *   the SAME Acceptance must fetch it   a row may legitimately read a lab path in a command that runs ON
 *                                       the lab. The defect is only ever the pairing.
 *   the path must EQUAL the mapping     a pure string comparison against a checked-in file, which is what
 *                                       makes this answerable with no corpus and no lab. A path that
 *                                       merely looks lab-ish is not refused.
 *   EVERY command is scanned,          including the fetch's own. Skipping it was written first and
 *   including the fetch's own          MUTATION TESTING KILLED NOTHING: `-e artifact=<name>` names a NAME,
 *                                      never a path, so the fetch line already cannot be its own offender
 *                                      -- and the skip silently LOST the `fetch && read` one-liner, which
 *                                      is a shape this repo's Acceptance sections use routinely.
 *
 * WHAT IT THEREFORE DOES NOT CATCH: a read of some OTHER artifact's lab path, and a read whose path sits
 * inside a quoted argument `acceptancePathToken` cannot isolate. Both are silent misses, not wrong answers.
 *
 * @param body a row body
 * @param [deps] the rule's seams: the playbook the fetch's paths are checked against
 * @param deps.playbook the playbook text, so the rule can be checked without the file
 */
export function labFetchPathHits(body: string, deps: { playbook?: string; } = {}): { artifact: string; labPath: string; localPath: string; command: string; }[] {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return [];
  const fetches = labFetchesIn(section.commands);
  if (fetches.length === 0) return [];
  const artifacts = labFetchArtifacts(deps.playbook ?? readFileSync(LAB_FETCH_PLAYBOOK, "utf8"));
  return fetches.filter(({ artifact }) => artifacts[artifact])
    .flatMap((fetch) => fetchedPathHits(fetch, artifacts[fetch.artifact], section.commands));
}

function fetchedPathHits({ artifact, out }: { artifact: string; out: string; }, declaredPath: string, commands: string[]): ReturnType<typeof labFetchPathHits> {
  const pattern = labPathPattern(declaredPath);
  return commands.flatMap((command) => commandPathTokens(command).filter((token) => pattern.test(token))
    .map((path) => ({ artifact, labPath: path, localPath: labFetchLocalPath(artifact, out, declaredPath), command })));
}

/**
 * #2099: THE SAME VERDICT, AT FILING TIME. `pr-open` already writes a refusal a reader can follow; what
 * it cannot do is write it before a builder has claimed the row and built the change. This is that
 * refusal moved to where the filer still has the context -- #879's shape, which `pnpm test` (see
 * `wholeSuiteAcceptanceReason`) has had since #1943 and `gh` has not.
 *
 * A DECLARATION, NEVER A BLANKET REFUSAL, and the ruling is `product-manager`'s on this row: #2084 is a
 * CORRECTLY FILED row whose Acceptance is a deliberate hand-run `gh` command, named per the template's
 * own rule for a command a runner cannot make. Refusing every `gh` Acceptance would refuse a correct row
 * -- and the template already solved exactly this for `fleet` with a declaration rather than a refusal.
 *
 * ONLY THE BARE SPELLING, deliberately. A `$ `-prefixed line classifies `prose` and keeps the
 * `EXECUTED NOTHING` refusal it already gets, which is correct and is not what this row changes: the
 * fault there is that the line was never written as a command, and it needs a different fix from this one.
 *
 * @param body a row body @param tool the CLI to name in the refusal
 */
export function handRunAcceptanceReason(body: string, tool: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands" || handRunDeclaration(body) !== null) return null;
  const hits = section.commands.filter((command) => needsToken(stripTrailingCommentary(command)));
  if (hits.length === 0) return null;
  return `${tool}: REFUSING to file -- the Acceptance section names ${hits.map((c) => `\`${c}\``).join(", ")}, `
    + "and the `acceptance` job that runs a PR body's commands is given NO credential at all, because it "
    + "alone executes commands taken from an untrusted PR body. Run by it, a `gh` line dies on the "
    + "missing credential; `pr-open` refuses the same string later, when it costs a rewrite by somebody "
    + "with less context than you have now. If a human is meant to run it -- which is a perfectly good "
    + "row -- say so in the body: a `Hand-run: <who runs it and why>` line, the `Acceptance:`/`Closes:`/"
    + "`Not-before:` family, makes the job report `NOT RUN` naming your reason instead. The PR that "
    + "closes the row must then paste that run under a `## Hand-run output` heading (#2118) -- a declared "
    + "hand-run with no pasted output is refused, so know the cost now rather than at `pr-open`. "
    + "Otherwise name a command this job can run.";
}

const suiteFilesCache: Map<string, string[]> = new Map();

/**
 * A script running another script: `pnpm run X`, or the same through a project's own passthrough, `node scripts/pnpm.mjs run X`
 * (a11ign/a11ign#3151). A box with only `corepack pnpm` has no `pnpm` on PATH for a chain's second word, so a project that
 * spells its chains through the passthrough would otherwise resolve to no glob and refuse every whole-suite acceptance.
 * The passthrough is recognised by its file name, `pnpm.mjs`, wherever the project keeps it.
 */
const SCRIPT_DELEGATION = /\b(?:p?npm|node\s+\S*pnpm\.mjs)\s+run\s+([\w:-]+)/g;

// #2724: EVERY `pnpm run <script>` NAMED, whatever the script -- unlike `SUITE_COMMAND`, which only
// recognises the four names in `SUITE_SCRIPTS`. `board:settle` matches this and not that: it names no
// `*.test.ts` glob, so `testFilesRunBy` returns nothing for it and `unmetCommandClosureRequirements` never
// walked its module at all. `g`/`matchAll` for the same reason #2207 gives `SUITE_COMMAND` a global flag: a
// chain names more than one script.
const PACKAGE_SCRIPT_RUN = /(?:^|&&|\|\||;)\s*p?npm\s+run\s+([\w:-]+)(?![:\w-])/g;

const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;

// The tool's own `src/`, where the table's programs live: this module sits in it, so the directory is known from
// where the classifier is running rather than read from any declaration.
const TOOL_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * #2724: every operational script's resolved entry file that `command` invokes via `pnpm run <script>` --
 * the `SPAWNS_GH`-through-a-script-name population #621's closure walk could reach for a `.test.ts` entry
 * but never for an arbitrary package script name, because nothing before this asked `pnpm run <script>` what
 * file it runs. `SUITE_SCRIPTS` is excluded: those name a `*.test.ts` glob, already walked by
 * `testFilesRunBy`'s own suite-script branch, not a single module this function would resolve to one file.
 */
export function operationalScriptEntries(command: string, commands: CommandTable | null): string[] {
  const manifest = readableScripts();
  if (manifest === null) return [];
  const { scripts } = manifest;
  const names = [...command.trim().matchAll(PACKAGE_SCRIPT_RUN)].map((match) => match[1])
    .filter((name) => !SUITE_SCRIPTS.includes(name));
  return [...new Set(names)]
    .map((name) => (typeof scripts[name] === "string" ? singleNodeInvocation(scripts[name], commands) : null))
    .filter((entry) => entry !== null);
}

function readableScripts() {
  try {
    return { scripts: JSON.parse(readFileSync("package.json", "utf8")).scripts };
  } catch {
    return null;
  }
}

/**
 * #2724: the ONE file `scriptBody` runs, when it is nothing but a bare `node <file>` invocation -- optional
 * leading env assignments (the same shape `firstRealToken` already strips), optional trailing flags, but no
 * `&&`/`||`/`|`/`;` of its own. `board:settle`'s body (`node packages/agent-org/src/settle-closed-rows.ts`)
 * is exactly this shape; a script that chains further commands, or does not invoke `node` at all, resolves
 * to `null` -- this only ever ADDS a file to check, never guesses one where the shape is ambiguous.
 *
 * #3063: `atomaut <command> [flags]` (also `pnpm exec atomaut`) is the one exception to "the
 * file named is the file run": the project runs the tool through its `bin`, so the file is the PROGRAM the tool's
 * command table names for `<command>`, under the tool's `src/`. `commands` is that table (`commandTable`); a
 * command it does not name, or no table, resolves to `null`.
 */
export function singleNodeInvocation(scriptBody: string, commands: CommandTable | null = commandTable()): string | null {
  if (/&&|\|\||\||;/.test(scriptBody)) return null;
  const tokens = scriptBody.trim().split(/\s+/).filter((token) => !ENV_ASSIGNMENT.test(token));
  const command = agentOrgCommand(tokens);
  if (command !== null) return commands && Object.hasOwn(commands, command) ? programFile(commands[command]) : null;
  return tokens[0] === "node" && SCRIPT_FILE.test(tokens[1] ?? "") ? tokens[1] : null;
}

/**
 * The absolute path under the tool's `src/` of `program`, or null when it names no script file or climbs out of
 * `src/` (a `..` segment, or an absolute path): a file the tool would not run is no file this should charge.
 */
function programFile(program: unknown): string | null {
  if (typeof program !== "string" || !SCRIPT_FILE.test(program)) return null;
  const file = resolve(TOOL_SRC, program);
  const fromSrc = relative(TOOL_SRC, file);
  return fromSrc === ".." || fromSrc.startsWith(`..${sep}`) || isAbsolute(fromSrc) ? null : file;
}

/**
 * The tool's command table: `COMMANDS` exported by `./commands.ts`, which a11ign/a11ign#3068 adds. NULL while
 * that file does not exist -- the one state this reads as "no table" -- and a THROW when it exists without a
 * `COMMANDS` object, because a table this cannot read would resolve every `atomaut <command>` to nothing,
 * which is the silent weakening this exists to prevent. Read with `require`, which loads an ES module
 * synchronously, since the classifier is synchronous all the way up.
 */
export function commandTable(): CommandTable | null {
  const required = requireCommandsModule();
  if (required === null) return null;
  const { loaded } = required;
  if (loaded === null || typeof loaded.COMMANDS !== "object" || loaded.COMMANDS === null) {
    throw new Error("src/commands.ts exists but exports no `COMMANDS` object (command name -> program file under "
      + "src/), which is what the acceptance classifier reads `atomaut <command>` through (" + homeProjectDeclaration().tracker[0].repo + "#3063)");
  }
  return loaded.COMMANDS;
}

function requireCommandsModule() {
  try {
    return { loaded: createRequire(import.meta.url)("../commands.ts") };
  } catch (cause) {
    if (isCommandsModuleAbsent(cause)) return null;
    throw cause;
  }
}

function isCommandsModuleAbsent(cause: unknown): boolean {
  return (cause as { code?: string; }).code === "MODULE_NOT_FOUND" && String((cause as Error).message).includes("commands.ts");
}

/** A file name a test runner is pointed at, whatever the runner: `x.test.ts`, `x.test.mjs`, `x.spec.tsx`. */
const NAMED_TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/**
 * For any command that names test files (or runs a whole suite -- #2221: whatever its runner), every
 * requirement a REAL file it names declares that this job's
 * `capabilities` do not satisfy -- grouped by requirement, naming every declaring file, so a refusal reads
 * as a fact about the tests rather than an opaque code. Glob arguments and files that do not exist are
 * skipped here on purpose: whether a file exists at all is `testFileArgumentsResolve`'s own question, and
 * a glob's members are not individually readable without expanding it, which this check does not attempt.
 */
export function unmetCommandRequirements(command: string, capabilities: JobCapabilities): { requirement: string; files: string[]; }[] {
  const byRequirement: Map<string, string[]> = new Map();
  for (const fileArg of testFilesRunBy(command).filter((arg) => !/[*?[{]/.test(arg) && isFile(arg))) {
    const text = readFileSync(fileArg, "utf8");
    unmetRequirements(testFileRequirements(text), capabilities).forEach((req) => {
      if (!byRequirement.has(req)) byRequirement.set(req, []);
      (byRequirement.get(req) as string[]).push(fileArg);
    });
  }
  return [...byRequirement.entries()].map(([requirement, files]) => ({ requirement, files }));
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
 */
export function namedTestFiles(command: string): string[] {
  const base = leadingCdTarget(command);
  const files = /\btsx\s+--test\b/.test(command) ? tsxTestFileArgs(command) : otherRunnerTestFiles(command);
  return base === null ? files : files.map((file) => (isAbsolute(file) ? file : resolve(base, file)));
}

/**
 * The directory a leading `cd <dir> &&` moves to, or null. The runner's file arguments are relative to it,
 * so `namedTestFiles` resolves them there rather than against this process's own directory -- a file
 * named after a `cd` is the file the command runs, not the same relative path somewhere else.
 */
export function leadingCdTarget(command: string): string | null {
  const match = LEADING_CD.exec(command);
  if (match === null) return null;
  const target = match[1] ?? match[2] ?? match[3];
  // #859: the command RUNS in the worktree (`runAcceptanceCommand`), so a file it names is looked up there, not in the primary checkout.
  const tree = acceptanceTree();
  const rest = tree?.primary ? insidePrimary(target, tree.primary) : null;
  return tree && rest !== null ? resolve(tree.worktree, `.${rest}`) : target;
}

/** @returns the tokens of a non-`tsx` command that look like a test file */
function otherRunnerTestFiles(command: string): string[] {
  const withoutTrailingComment = stripLeadingCd(command).replace(/(?:^|\s)#.*$/, "");
  return withoutTrailingComment.split(/\s+/).filter(Boolean)
    .map((token) => token.replace(/^--?[\w-]+=/, "").replace(/^['"]|['"]$/g, ""))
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
  const scripts = suiteScripts(script);
  const globs = suiteGlobsOf(scripts, script);
  if (globs.length === 0) {
    throw new Error(`acceptance-commands: \`${script}\` names no \`*.test.ts\` glob and delegates to no `
      + "script that does, so the suite's population is unknown. Refusing to treat that as an empty "
      + "population -- that acceptance command would then pass the capability gate having examined "
      + "nothing.");
  }
  const files = [...new Set(globs.flatMap((glob) => globSync(glob)))];
  suiteFilesCache.set(script, files);
  return files;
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
 */
function suiteGlobsOf(scripts: Record<string, unknown> | undefined, name: string, seen: Set<string> = new Set()): string[] {
  if (seen.has(name)) return [];
  seen.add(name);
  const script = scripts?.[name];
  if (typeof script !== "string") return [];
  const own = [...script.matchAll(/"([^"]*\*[^"]*\.test\.ts)"/g)].map((match) => match[1]);
  const delegated = [...script.matchAll(SCRIPT_DELEGATION)]
    .flatMap((match) => suiteGlobsOf(scripts, match[1], seen));
  return [...own, ...delegated];
}

export function stripTrailingCommentary(command: string): string {
  return command.replace(TRAILING_COMMENTARY, "").trimEnd();
}

