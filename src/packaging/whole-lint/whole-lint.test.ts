/**
 * A LINT OF THE WHOLE TREE ASKS THE BOARD FOR ITS MEMORY FIRST (HEY-573): `npm run lint` and `lint:types`, with a lint of named files and a run on a runner left as they were. Every case has a host
 * file, a slot folder and a socket path of its own, and no program is started: the lease and ESLint are both stood in for.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { eslintArguments, eslintEntryOf, lintCacheFile } from "../../../scripts/lint-cache.ts";
import type { LintRun } from "../../../scripts/lint-cache.types.ts";
import { main as lint } from "../../../scripts/lint-program.ts";
import { main as lintTypes } from "../../../scripts/lint-types-program.ts";
import type { TypedLintCommand } from "../../../scripts/typed-lint.types.ts";
import { BOOKINGS, lintScope } from "../../../scripts/whole-lint.ts";
import type { LintFacts, WholeLint } from "../../../scripts/whole-lint.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Granted } from "../../suite-slots/leased-start.types.ts";
import { parseSize } from "../../ticket-mode/jobserver/budget-arguments.ts";
import { jobserverSocket } from "../../ticket-mode/jobserver/socket.ts";
import type { Case, Manifest, Seen } from "./whole-lint.test.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
const ENTRY = eslintEntryOf(ROOT);
const COMMAND = ["node", "the-script.ts"];
const WHOLE: readonly WholeLint[] = ["lint", "lint:types"];
const IN_RUN = { ATOMAUT_RUN_UNIT: "agent-org-run-X.scope" };
const UNTYPED_TARGETS = ["src", "scripts", "plugins", "ui", "package.json", "eslint.config.ts"];
const TYPED_TARGETS = ["src", "plugins", "scripts", "ui", "eslint.config.ts"];
const TYPED_FLAGS = [ENTRY, "--no-config-lookup", "--config", "eslint.types.config.ts", "--concurrency"];

const RAN: Granted = { kind: "ran", code: 7 };
const REFUSED: Granted = { kind: "refused" };

const concurrencyOf = ({ arguments_ }: Seen): string | undefined => arguments_?.[arguments_.indexOf("--concurrency") + 1];
const leaseOf = (name: WholeLint): string[] => ["budget", "run", `--name=${name}`, "--single", `--memory=${BOOKINGS[name]}`, "--", ...COMMAND];

async function assertHandedOver(name: WholeLint): Promise<void> {
  const seen = await ran(name, { extra: IN_RUN });
  assert.deepEqual(seen.asked, [leaseOf(name)]);
  assert.equal(seen.status, 7);
  assert.equal(seen.arguments_, null, "ESLint is not run in the process that handed over");
}

/** Run the script of `name` as `case_` says: its arguments, what is in the caller's environment, and what the host's board answers. */
async function ran(name: WholeLint, case_: Case = {}): Promise<Seen> {
  const { words = [], extra = {}, limit = null, granted = RAN } = case_;
  const state = temporaryDirectory("whole-lint-");
  const hostFile = join(state, "host.json");
  writeFileSync(hostFile, JSON.stringify({ stateDir: state }));
  mkdirSync(join(state, "slots"));
  writeFileSync(jobserverSocket(state), "");
  const environment: NodeJS.ProcessEnv = { ATOMAUT_HOST: hostFile, ATOMAUT_SUITE_SLOT_DIR: join(state, "slots"), ...extra };
  const seen: Seen = { asked: [], arguments_: null, environment: undefined, status: -1 };
  const facts: LintFacts = {
    env: environment, limit: () => limit,
    lease: { platform: "linux", command: COMMAND, write: () => {}, connect: async () => ({ close: () => {} }), start: async (argv) => { seen.asked.push(argv); return granted; } },
  };
  const untyped = (run: LintRun) => {
    seen.arguments_ = eslintArguments(run, "key", null);
    seen.environment = run.env;
    return { status: 0 };
  };
  const typed = (command: TypedLintCommand) => {
    seen.arguments_ = [...command.args];
    seen.environment = command.env;
    return 0;
  };
  seen.status = name === "lint" ? await lint(words, facts, untyped) : await lintTypes(words, facts, typed);
  return seen;
}

test("a whole lint and a whole typed lint each start again under one lease of their own booking, and answer that run's status", async () => {
  for (const name of WHOLE) await assertHandedOver(name);
});

test("each booking is a size the budget reads", () => {
  for (const name of WHOLE) assert.ok((parseSize(BOOKINGS[name]) ?? 0) > 1024 ** 3, BOOKINGS[name]);
});

async function assertNestedRunsAlone(name: WholeLint): Promise<void> {
  const seen = await ran(name, { extra: { ATOMAUT_BUDGET_RUN: "1:x" } });
  assert.deepEqual(seen.asked, []);
  assert.equal(concurrencyOf(seen), "off");
  assert.equal(seen.status, 0);
}

test("inside a budget run a whole lint asks nothing and lints in one process", async () => {
  for (const name of WHOLE) await assertNestedRunsAlone(name);
});

async function assertRefusedRunsAlone(name: WholeLint): Promise<void> {
  const seen = await ran(name, { extra: IN_RUN, granted: REFUSED });
  assert.deepEqual(seen.asked, [leaseOf(name)]);
  assert.equal(concurrencyOf(seen), "off");
}

test("in a run's shell, a lint the board gave no lease goes on in one process", async () => {
  for (const name of WHOLE) await assertRefusedRunsAlone(name);
});

async function assertLimitedRunsAlone(name: WholeLint): Promise<void> {
  const seen = await ran(name, { limit: 4 * 1024 ** 3, granted: REFUSED });
  assert.equal(concurrencyOf(seen), "off");
}

test("under a memory limit alone, a whole lint lints in one process", async () => {
  for (const name of WHOLE) await assertLimitedRunsAlone(name);
});

test("off a run, a lint the board gave no lease keeps its own choice of workers", async () => {
  const untyped = await ran("lint", { granted: REFUSED });
  const typed = await ran("lint:types", { extra: { ATOMAUT_RUN_UNIT: "" }, granted: REFUSED });
  assert.deepEqual([concurrencyOf(untyped), concurrencyOf(typed)], ["auto", "2"]);
});

test("a typed lint in one process names its heap before the caller's NODE_OPTIONS, which wins", async () => {
  const seen = await ran("lint:types", { extra: { ATOMAUT_BUDGET_RUN: "1:x", NODE_OPTIONS: "--max-old-space-size=9000" } });
  assert.equal(seen.environment?.NODE_OPTIONS, "--max-old-space-size=5120 --max-old-space-size=9000");
  assert.deepEqual(seen.arguments_, [...TYPED_FLAGS, "off", ...TYPED_TARGETS]);
});

test("a lint of a named file asks nothing and lints that file only", async () => {
  const words = ["src/lib/attempt.ts", "--fix"];
  const untyped = await ran("lint", { words, extra: IN_RUN });
  assert.deepEqual(untyped.asked, []);
  assert.deepEqual(untyped.arguments_?.slice(untyped.arguments_.indexOf("--no-error-on-unmatched-pattern") + 1), words);
  assert.equal(concurrencyOf(untyped), "auto");
  const typed = await ran("lint:types", { words, extra: IN_RUN });
  assert.deepEqual(typed.asked, []);
  assert.deepEqual(typed.arguments_, [...TYPED_FLAGS, "2", ...words]);
});

async function assertStillWhole(name: WholeLint, words: readonly string[]): Promise<void> {
  const seen = await ran(name, { words });
  assert.deepEqual(seen.asked, [leaseOf(name)]);
}

test("an option's value and a folder are no named file, so the lint is still a whole one", async () => {
  const words = ["--config", "eslint.config.ts", "-c", "package.json", "--rule", "gh: off", "src"];
  assert.equal(scopeOf(words), "whole");
  for (const name of WHOLE) await assertStillWhole(name, words);
});

const scopeOf = (words: readonly string[]) => lintScope({ root: ROOT, eslintEntry: ENTRY, args: words });

test("a named file beside a path that is not on disk is still a lint of named files", () => {
  assert.equal(scopeOf(["--fix", "package.json", "src/no-such.ts"]), "as-given");
  assert.equal(scopeOf(["src/no-such.ts"]), "whole");
});

async function assertRefused(name: WholeLint, words: readonly string[]): Promise<void> {
  const seen = await ran(name, { words, extra: IN_RUN });
  assert.deepEqual([seen.status, seen.asked, seen.arguments_], [2, [], null]);
}

test("a named file beside a folder or a pattern is refused: nothing is asked and nothing is linted", async () => {
  for (const name of WHOLE) await assertRefused(name, ["package.json", "src"]);
  for (const name of WHOLE) await assertRefused(name, ["package.json", "src/**/*.ts"]);
});

async function assertPassedOn(name: WholeLint, words: readonly string[]): Promise<void> {
  const seen = await ran(name, { words, extra: IN_RUN });
  assert.deepEqual(seen.asked, []);
  assert.deepEqual(seen.arguments_?.slice(-words.length), words);
  assert.equal(seen.arguments_?.includes("src"), false);
}

test("a flag that lints no file of the tree asks nothing and adds no target", async () => {
  for (const words of [["--help"], ["--version"], ["--env-info"], ["--stdin"], ["--print-config", "package.json"]]) {
    await assertPassedOn("lint", words);
    await assertPassedOn("lint:types", words);
  }
});

test("arguments ESLint refuses ask for the whole tree, under a lease", () => {
  assert.equal(scopeOf(["--no-such-option", "package.json"]), "whole");
});

const namesOf = (environment: NodeJS.ProcessEnv = {}): string[] => Object.keys(environment).toSorted((first, second) => first.localeCompare(second));
const ON_RUNNER = ["ATOMAUT_HOST", "ATOMAUT_RUN_UNIT", "ATOMAUT_SUITE_SLOT_DIR", "CI"];

test("on a runner nothing is asked, and `lint` gets the arguments and environment it had", async () => {
  const untyped = await ran("lint", { words: ["--pass-on-unpruned-suppressions"], extra: { CI: "true", ...IN_RUN } });
  assert.deepEqual(untyped.asked, []);
  assert.deepEqual(untyped.arguments_, [ENTRY, "--cache", "--cache-strategy", "content", "--cache-location", lintCacheFile(ROOT, "key"),
    "--concurrency", "auto", "--no-warn-ignored", "--no-error-on-unmatched-pattern", "--pass-on-unpruned-suppressions", ...UNTYPED_TARGETS]);
  assert.deepEqual(namesOf(untyped.environment), ON_RUNNER);
});

test("on a runner nothing is asked, and `lint:types` gets the arguments and environment it had", async () => {
  const typed = await ran("lint:types", { extra: { CI: "true", ...IN_RUN } });
  assert.deepEqual(typed.asked, []);
  assert.deepEqual(typed.arguments_, [...TYPED_FLAGS, "2", ...TYPED_TARGETS]);
  assert.equal(typed.environment?.TSESTREE_SINGLE_RUN, "true");
  assert.deepEqual(namesOf(typed.environment), [...ON_RUNNER, "TSESTREE_SINGLE_RUN"]);
});

test("`npm run lint` and `lint:types` start through node, so each can ask first", () => {
  const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as Manifest;
  assert.equal(scripts.lint, "node scripts/lint.ts");
  assert.equal(scripts["lint:types"], "node scripts/lint-types.ts");
});
