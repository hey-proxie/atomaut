/**
 * This repository's lint: @hey-proxie/clean-code-lint's `recommended`, `ai`, `jsdoc` and `package-json` configs,
 * vendored as `vendor/hey-proxie-clean-code-lint-*.tgz` until the package is published. `recommended` reads `engines.node` in `package.json` to choose its rules for newer Node versions. No rule is weakened here. The rules the tree broke when the
 * package was adopted are named in `lint-rules-to-adopt.json` and are off until their reports are fixed, a group at a time. That list only shrinks, except when the package itself is upgraded, and so does
 * `eslint-suppressions.json`, ESLint's bulk suppressions for the rules that are on. This run reads no types. The rules that need them are in `eslint.types.config.ts`, which `npm run lint:types` runs.
 * This is a .ts file because a new .js file is script source to the mjs ratchet, and the repository's new code is TypeScript. ESLint loads it through `jiti`, pinned beside it.
 */
import { readFileSync } from "node:fs";

import cleanCode from "@hey-proxie/clean-code-lint";
import type { Linter } from "eslint";
import astro from "eslint-plugin-astro";
import tseslint from "typescript-eslint";

import type { BlockingBaseline } from "./src/packaging/blocking-calls/blocking-calls-growth-fixture.types.ts";
import type { BaselineFile } from "./src/packaging/ratchets/test-spawns-ratchet.types.ts";

/** The plugin's configs this repository takes. `recommended-type-checked` is not among them, because this run reads no types. */
const CLEAN_CODE: Linter.Config[] = [
  ...cleanCode.configs.recommended, ...cleanCode.configs.ai, ...cleanCode.configs.jsdoc, ...cleanCode.configs["package-json"],
];

/** The rules that are not on yet, fewest reports first. `src/packaging/ratchets/lint-rules-to-adopt.e2e.test.ts` holds the list to its base, and `scripts/lint/lint-cache.ts` keys the cache on it. */
const rulesToAdopt = JSON.parse(readFileSync(new URL("lint-rules-to-adopt.json", import.meta.url), "utf8")) as string[];
const NOT_YET_ADOPTED: Linter.Config = { rules: Object.fromEntries(rulesToAdopt.map((rule) => [rule, "off"])) };

/**
 * A11-188: an `.astro` file's frontmatter takes the same rules as a `.ts` file: every entry that applies to all source files also applies to `.astro`.
 * @param entry the config entry to widen
 */
const withAstro = (entry: Linter.Config): Linter.Config =>
  entry.files?.some((pattern) => typeof pattern === "string" && pattern.includes("{js,")) ? { ...entry, files: [...entry.files, "**/*.astro"] } : entry;

/**
 * A11-433: NO NEW SYNCHRONOUS SPAWN OR HERDR CALL IN THE BOARD. Such a call holds the board loop for as long as it takes, the most-fixed bug class since August (A11-282, A11-377, A11-395).
 * The files that still make one are `blocking-calls.baseline.json`'s `files`, which only shrinks, and its `commands`, the CLI entry points a person runs, by name; both are read here, so
 * the list has one home. src/packaging/blocking-calls/blocking-calls-ratchet.e2e.test.ts holds the list to the tree and to its base. `scripts/lint/lint-cache.ts` keys the cache on the JSON too.
 */
const blockingCalls = JSON.parse(readFileSync(new URL("blocking-calls.baseline.json", import.meta.url), "utf8")) as BlockingBaseline;
/** A spawn reached by a computed name (`cp["execSync"]`) or through an alias (`const s = cp.spawnSync`) is not seen here; the run-time ledger (`blocking-ledger.ts`) still times it. */
const SYNC_SPAWN = "/^(?:spawnSync|execFileSync|execSync)$/";
const SYNC_HERDR = "/^(?:herdrRun|readAgents|readAgentSessions|openPane|closedNote)$/";
const BLOCKING_CALL = "A11-433: a synchronous spawn or herdr call holds the board loop for as long as it takes. Use the asynchronous form (`realExecAsync`, `ctx.herdrCall`, the code host's promise "
  + "operations). blocking-calls.baseline.json lists the files that still may, and it only shrinks: do not add this file to it";
const blockingCallBan = {
  files: ["src/ticket-mode/**/*.ts", "plugins/**/*.ts"],
  ignores: ["**/*.test.ts", "**/*.test.support.ts", "**/fixtures/**", ...blockingCalls.files, ...Object.keys(blockingCalls.commands)],
  rules: {
    "no-restricted-syntax": ["error",
      { selector: `ImportDeclaration[source.value=/^(?:node:)?child_process$/] > ImportSpecifier[imported.name=${SYNC_SPAWN}]`, message: BLOCKING_CALL },
      { selector: `CallExpression[callee.name=${SYNC_SPAWN}]`, message: BLOCKING_CALL },
      { selector: `CallExpression[callee.property.name=${SYNC_SPAWN}]`, message: BLOCKING_CALL },
      { selector: `VariableDeclarator > ObjectPattern > Property[key.name=${SYNC_SPAWN}]`, message: BLOCKING_CALL },
      { selector: `ImportSpecifier[imported.name=${SYNC_HERDR}]`, message: BLOCKING_CALL },
      { selector: `CallExpression[callee.name=${SYNC_HERDR}]`, message: BLOCKING_CALL },
      { selector: `CallExpression[callee.property.name=${SYNC_HERDR}]`, message: BLOCKING_CALL },
      { selector: "CallExpression[callee.property.name='herdr']", message: BLOCKING_CALL },
    ],
  },
};

/**
 * A TEST STARTS A PROGRAM, OR MAKES A GIT REPOSITORY, ONLY THROUGH A SHARED HELPER: every program costs the whole suite processor time, and a helper is the one place to make them all cheaper.
 * A `*.e2e.test.ts` file is named as one that needs the real thing, so the ban leaves it out; its programs are still counted (`src/test-host/test-spawn-limit.ts`).
 * The test files that still do it themselves are `test-spawns.baseline.json`'s `files`, which only shrinks; src/packaging/ratchets/test-spawns-ratchet.e2e.test.ts holds it to the tree and to its base.
 * This block and `blockingCallBan` set the same rule, and a later block REPLACES the options of an earlier one, so their files must stay apart: that one ignores every `.test.ts`.
 */
const testSpawns = JSON.parse(readFileSync(new URL("test-spawns.baseline.json", import.meta.url), "utf8")) as BaselineFile;
const CHILD_PROCESS = "/^(?:node:)?child_process$/";
const STARTERS = "/^(?:spawn|spawnSync|execFile|execFileSync|exec|execSync|fork)$/";
/** A call of a `git` wrapper, unless it is inside the function handed to `copiedRepository`, which is where a test makes the repository its cases copy. */
const GIT_CALL = "CallExpression[callee.name=/[gG]it/]:not(CallExpression[callee.name='copiedRepository'] CallExpression)";
const MAKES_REPOSITORY = "[value=/^(?:init|clone)$/]";
const TEST_SPAWN = "A test starts a program or makes a git repository only through a shared helper: `copiedRepository` (src/lib/test-runs/copied-repository-fixture.ts) for a repository, made in the function handed to it, `fixtureGit` (src/lib/git/git-fixture.ts) "
  + "for a git command, `runNode` (src/lib/stand-ins/canary-run-fixture.ts) for a Node child. A case that needs the real program goes in a `*.e2e.test.ts` file; every other test starts none. test-spawns.baseline.json lists the test files that do not yet, and it only shrinks: do not add this file to it";
const testSpawnBan = {
  files: ["**/*.test.ts", "**/*.test.tsx", "**/*.test.mjs"],
  ignores: ["**/*.e2e.test.{ts,tsx,mjs}", ...testSpawns.files],
  rules: {
    "no-restricted-syntax": ["error",
      { selector: `ImportDeclaration[source.value=${CHILD_PROCESS}][importKind!='type'] > ImportSpecifier[importKind!='type'][imported.name=${STARTERS}]`, message: TEST_SPAWN },
      { selector: `ImportDeclaration[source.value=${CHILD_PROCESS}][importKind!='type'] > :matches(ImportDefaultSpecifier, ImportNamespaceSpecifier)`, message: TEST_SPAWN },
      { selector: `ImportExpression[source.value=${CHILD_PROCESS}]`, message: TEST_SPAWN },
      { selector: `CallExpression[callee.name='require'][arguments.0.value=${CHILD_PROCESS}]`, message: TEST_SPAWN },
      { selector: `${GIT_CALL} > Literal${MAKES_REPOSITORY}`, message: TEST_SPAWN },
      { selector: `${GIT_CALL} > ArrayExpression > Literal${MAKES_REPOSITORY}`, message: TEST_SPAWN },
    ],
  },
};

/** Dependencies, vendored tarballs, and the UI package's build and generated types (A11-188). */
const NOT_SOURCE: Linter.Config = { ignores: ["node_modules/**", "ui/dist/**", "ui/.astro/**", "vendor/**"] };

/**
 * A11-188: the UI package's `.astro` files, through eslint-plugin-astro's parser (its `recommended` config sets the parser and the Astro rules).
 * The last entry of `recommended` names no `files`, so it is scoped here: the Astro rules judge `.astro` files and no `.ts` file.
 */
const ASTRO: Linter.Config[] = astro.configs["flat/recommended"].map((entry) => ({ ...entry, files: entry.files ?? ["**/*.astro"] }));

const FOLLOWED_IMPORTS = "import-x/extensions";
const followedByThePackage = cleanCode.configs.recommended.flatMap((entry: Linter.Config) => (entry.settings?.[FOLLOWED_IMPORTS] ?? []) as string[]);
/** `import-x/no-cycle` follows an import only into a file of these kinds. The lint package names no `.astro`, so a circle through two pages would be missed. */
const ASTRO_IMPORTS: Linter.Config = { files: ["**/*.astro"], settings: { [FOLLOWED_IMPORTS]: [...followedByThePackage, ".astro"] } };

/** A11-188: `.tsx` is the UI package's React islands; it takes the same parser as `.ts`. */
const TYPESCRIPT_PARSER: Linter.Config = { files: ["**/*.ts", "**/*.tsx"], languageOptions: { parser: tseslint.parser } };

/**
 * Addresses that are plain http on purpose: Apple's name for the plist format, which its tools compare as text, and the hosts kept for examples and tests, which nothing reaches. A test gives one to see it refused.
 */
const PLAIN_HTTP: Linter.Config = {
  files: ["**/*.ts", "**/*.tsx"],
  rules: { "unicorn/prefer-https": ["error", { ignore: ["http://www.apple.com/DTDs/PropertyList-1.0.dtd", /^http:\/\/(?:[\w\-]+\.)*example\.(?:com|ts\.net)\b/iv, /^http:\/\/192\.0\.2\.\d/v, /^http:\/\/[\w.\-]+\.test\b/v] }] },
};

/** The host timer's `ExecStart`, the command table and the removal log all store this program's file name, and its module is named after it. */
const STORED_FILE_NAME: Linter.Config = {
  files: ["src/prune-tmp.ts", "src/prune-tmp/prune-tmp-program.ts"],
  rules: { "unicorn/name-replacements": ["error", { checkFilenames: false }] },
};

/**
 * Comments that programs used to read. `command:`: what a command does is said in `COMMAND_TABLE` (`src/commands.ts`), where a type requires it and `atomaut --help` prints it.
 * `no-token:`: a test is judged by running it, with a `gh` that refuses real calls, and not by what it says about itself.
 * `requires:` and `writes:`: what a test needs is read from its code. `slow-core:`: the files whose programs end on time are listed in `scripts/slow-core/ends-on-time.ts`.
 */
const COMMENTS_AS_DATA = ["command:", "no-token:", "requires:", "slow-core:", "writes:"];

/** Comments that hide a report of ESLint or TypeScript. `noInlineConfig` makes ESLint's do nothing, but only warns that they are there, and it does not reach TypeScript's. */
const IGNORE_COMMENTS = ["eslint-disable", "eslint-enable", "@ts-expect-error", "@ts-ignore", "@ts-nocheck"];

const REFUSED_COMMENTS: Linter.Config = {
  files: ["**/*.{js,mjs,ts,tsx,astro}"],
  rules: { "no-warning-comments": ["error", { terms: [...COMMENTS_AS_DATA, ...IGNORE_COMMENTS], location: "start", decoration: ["*"] }] },
};

/**
 * Files that only pass on what others define, on purpose: each is an address that code outside `src/` imports from, so what stands behind it can move.
 * Plugins take the messaging contract, its suite and its stand-in from `src/plugins/`, and other projects import `atomaut/tree-wide-guard`.
 */
const ENTRY_POINTS: Linter.Config = {
  files: ["src/lib/tree-wide-guard.ts", "src/plugins/conformance/messaging.ts", "src/plugins/contracts/messaging.ts", "src/plugins/fakes/messaging.ts"],
  rules: { "unicorn/no-barrel-files": "off" },
};

/** These files are installed as CommonJS, which any Node a repository runs can load, so they have `require` where others have `import`. */
const INSTALLED_AS_COMMONJS: Linter.Config = { files: ["preload.ts", "preload/folder-plan.ts", "preload/links.ts"].map((file) => `src/ticket-mode/memory-folder/${file}`), rules: { "@typescript-eslint/no-require-imports": "off" } };

/**
 * A command answers its exit code, and its entry file ends the process (`src/lib/processes/command-end.ts`). These files end it themselves, and have to:
 * a service that was told to stop, cannot listen or lost its thread; a run that lost its output, passed its limit or was interrupted; and a child whose plugin may leave a timer open.
 * `leased-start.ts` runs inside the test runner's config, and ends that run once the leased one is done. `test-host.ts` is loaded before the tests, and ends a run it refuses before any of them loads. `cli-flags.ts` is held equal to the toolchain's own. The two tests are about ending a process.
 */
const ENDS_THE_PROCESS: Linter.Config = {
  files: [
    "scripts/slow-core/run.ts",
    "src/event-receiver/event-receiver-program.ts",
    "src/lib/cli-flags.ts",
    "src/lib/stand-ins/in-process-command.test.ts",
    "src/plugins/health-report/check-child-program.ts",
    "src/suite-slots/leased-start.ts",
    "src/test-host/test-host.ts",
    "src/ticket-mode/board-thread.ts",
    "src/ticket-mode/jobserver/leased-command/output-loss.ts",
    "src/ticket-mode/server/pending-saves.test.support.ts",
    "src/ticket-mode/server/serving/stop-signals.ts",
    "src/ticket-mode/server/start-exit.ts",
    "src/ticket-mode/ticket-process/supervise-main.ts",
    "ui/test/run-limit/run-limit.ts",
  ],
  rules: { "unicorn/no-process-exit": "off" },
};

/**
 * Modules that do their work when they are loaded. ES modules load in the order they are imported, so a file that imports one of these imports it before the rest, or the others read the
 * environment too early. `walk-scope.ts` starts to watch what a guard reads. The others are for tests: each names a made-up project in `ATOMAUT_HOST`, or a removal log of its own.
 */
const WORKS_WHEN_LOADED = [
  "walk-scope", "host-units-project", "scratch-project", "drain-roster-fixture", "row-claim-file-overlap-fixture", "declared-project.test.support", "wake-keyed-stale-dependencies.test.support",
  "janitor-fixture", "prune-worktrees-fixture", "prune-worktrees-e2e-fixture", "reviewer-instance-fixture",
];

/** The rule's own groups, after one for the modules above. */
const LOADED_FIRST: Linter.Config = {
  files: ["**/*.{ts,tsx,astro}"],
  rules: {
    "simple-import-sort/imports": ["error", {
      groups: [[String.raw`/(?:${WORKS_WHEN_LOADED.map((name) => name.replaceAll(".", String.raw`\.`)).join("|")})\.ts$`], [String.raw`^\u0000`], ["^node:"], [String.raw`^@?\w`], ["^"], [String.raw`^\.`]],
    }],
  },
};

/** No comment turns a rule off: a rule that is wrong for some files is set in this file, where a reviewer sees it. */
const NO_IGNORE_COMMENTS: Linter.Config = { linterOptions: { noInlineConfig: true } };

export default [
  NOT_SOURCE,
  NO_IGNORE_COMMENTS,
  ...ASTRO,
  ...CLEAN_CODE.map(withAstro),
  ASTRO_IMPORTS,
  PLAIN_HTTP,
  STORED_FILE_NAME,
  REFUSED_COMMENTS,
  ENTRY_POINTS,
  INSTALLED_AS_COMMONJS,
  ENDS_THE_PROCESS,
  LOADED_FIRST,
  NOT_YET_ADOPTED,
  TYPESCRIPT_PARSER,
  blockingCallBan,
  testSpawnBan,
];
