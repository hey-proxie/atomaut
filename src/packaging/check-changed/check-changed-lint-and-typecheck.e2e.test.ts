// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `eslint` and `tsc` from this tree's node_modules over projects this file builds in temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * THE LINT CACHE CANNOT HIDE A LINT ERROR, AND THE TYPECHECK STAYS WHOLE-PROGRAM (A11-307).
 *
 * `scripts/lint-cache.ts` keeps ESLint's cache in a directory named by the config's text, the lockfile's text and the installed version of every ESLint package. Each case builds a project in a
 * temporary directory, lints a file that passes, changes ONE input so the file must now fail, and expects the failure:
 *   - `eslint.config.ts` turns a rule on;
 *   - a plugin's version changes and its rule now reports (the config text is the same);
 *   - the lockfile changes (the key changes, and the cache of the old key is removed).
 * And the cache is used when nothing changed. The typecheck cases run `package.json`'s own `typecheck` flags: the build info lands under `node_modules/.cache/tsc`, and a change to one file makes
 * `tsc` fail on a file that did not change.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { eslintEntryOf, lintCacheDirectory, lintCacheKey, runKeyedEslint } from "../../../scripts/lint-cache.ts";
import { lintProject, configWith, write } from "./check-changed-lint-and-typecheck.test.support.ts";
import type { Tree } from "./check-changed-checkout.test.support.types.ts";
import type { PackageScripts, PluginSwitch, TypecheckScript } from "./check-changed-lint-and-typecheck.e2e.test.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));

const ESLINT_ENTRY = eslintEntryOf(REPO);

const TSC_ENTRY = join(REPO, "node_modules", "typescript", "bin", "tsc");

const ESLINT_TIMEOUT_MS = 60_000;

/**
 * @param root the project directory the lint runs in
 * @param message the pattern the lint output must match
 */
const lintAndExpectFailure = (root: string, message: RegExp): void => {
  const failed = lint(root);
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, message);
};

/**
 * ESLint's config loader (jiti) writes its transpile cache to TMPDIR, so each run gets one of this test's own, which the runner removes.
 *
 * @param root the project directory to lint
 */
const lint = (root: string) => runKeyedEslint({ root, eslintEntry: ESLINT_ENTRY, targets: ["src/a.ts"], output: "captured", env: { ...process.env, TMPDIR: temporaryDirectory("check-changed-jiti-") } });

test("a file that passes is served from the cache, and the cache is written under node_modules/.cache/eslint", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const root = lintProject(configWith("off"));
  assert.equal(lint(root).status, 0);
  const directory = lintCacheDirectory(root, lintCacheKey(root));
  assert.ok(directory.includes(join("node_modules", ".cache", "eslint")), directory);
  assert.deepEqual(readdirSync(directory), ["results"], `no cache file in ${directory}`);
  assert.equal(lint(root).status, 0);
  assert.equal(lintCacheDirectory(root, lintCacheKey(root)), directory);
});

test("changing eslint.config.ts to make a cached file fail shows the failure, and drops the old cache", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const root = lintProject(configWith("off"));
  assert.equal(lint(root).status, 0);
  const passingKey = lintCacheKey(root);
  write(root, { "eslint.config.ts": configWith("error") });
  assert.notEqual(lintCacheKey(root), passingKey);
  lintAndExpectFailure(root, /no-debugger/);
  assert.equal(existsSync(lintCacheDirectory(root, passingKey)), false);
});

/** The source of a test plugin whose one rule reports a debugger statement when `reports` is on. */
const rule = ({ reports }: PluginSwitch): string => `export default { rules: { "needs-no-debugger": { create: (context) => ({ DebuggerStatement: (node) => { if (${reports}) context.report({ node, message: "plugin says no" }); } }) } } };\n`;

/**
 * The files of a test plugin at `version`, whose rule reports or not.
 * @param version the plugin's version, written into its package.json
 * @param switches whether the rule reports the debugger statement
 */
const plugin = (version: string, switches: PluginSwitch): Tree => ({
  "node_modules/eslint-plugin-fake/package.json": JSON.stringify({ name: "eslint-plugin-fake", version, type: "module", main: "index.js" }),
  "node_modules/eslint-plugin-fake/index.js": rule(switches),
});

test("changing a plugin's version, with the config text the same, shows the failure the new plugin finds", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const config = 'import fake from "eslint-plugin-fake";\nexport default [{ files: ["**/*.ts"], plugins: { fake }, rules: { "fake/needs-no-debugger": "error" } }];\n';
  const root = lintProject(config);
  write(root, plugin("1.0.0", { reports: false }));
  assert.equal(lint(root).status, 0);
  const before = lintCacheKey(root);
  write(root, plugin("1.1.0", { reports: true }));
  assert.notEqual(lintCacheKey(root), before);
  lintAndExpectFailure(root, /plugin says no/);
});

test("a change to the lockfile removes the cache of the old key and lints the file again", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const root = lintProject(configWith("error"));
  assert.equal(lint(root).status, 1);
  const oldKey = lintCacheKey(root);
  write(root, { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n# a plugin moved\n" });
  const again = lint(root);
  assert.equal(again.status, 1, "the error is reported again, not served from a cache of the old inputs");
  assert.equal(existsSync(lintCacheDirectory(root, oldKey)), false);
  const newKey = lintCacheKey(root);
  assert.ok(existsSync(lintCacheDirectory(root, newKey)));
});

function typecheckProject(files: Tree): string {
  const root = temporaryDirectory("check-changed-tsc-");
  write(root, { "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, module: "NodeNext", moduleResolution: "NodeNext", allowImportingTsExtensions: true, skipLibCheck: true }, include: ["*.ts"] }), ...files });
  return root;
}

const typecheck = (root: string) => spawnSync("node", [TSC_ENTRY, ...typecheckFlags()], { cwd: root, encoding: "utf8" });

/** The flags of this repository's `typecheck` script, which the cases below run as written. */
function typecheckFlags(): string[] {
  return typecheckScript().flags;
}

/** This repository's `typecheck` script, cut at its `tsc`: what starts it, and the flags it gets. */
function typecheckScript(): TypecheckScript {
  const script = (JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as PackageScripts).scripts.typecheck;
  const cut = script.indexOf(" tsc ");
  assert.ok(script.startsWith("node src/suite-slots/suite-slot-hold.ts low -- ") && cut !== -1, script);
  return { launcher: script.slice(0, cut), flags: script.slice(cut + " tsc ".length).split(" ") };
}

/** The `NODE_OPTIONS` that `tsc` would get from the `typecheck` script, run by a shell as `npm run` does, when the caller's is `inherited`. */
function typecheckNodeOptions(inherited: string | undefined): string {
  const printed = spawnSync("sh", ["-c", `${typecheckScript().launcher} node -p process.env.NODE_OPTIONS`], { cwd: REPO, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: inherited } });
  assert.equal(printed.status, 0, printed.stderr);
  return printed.stdout.trim();
}

test("the typecheck script states its heap, and a caller's own NODE_OPTIONS wins", () => {
  assert.equal(typecheckNodeOptions(undefined), "--max-old-space-size=4096");
  assert.equal(typecheckNodeOptions("--max-old-space-size=6144"), "--max-old-space-size=4096 --max-old-space-size=6144");
});

test("the typecheck script runs incrementally and keeps its build info under node_modules/.cache", () => {
  const flags = typecheckFlags();
  assert.ok(flags.includes("--incremental"), flags.join(" "));
  const location = flags[flags.indexOf("--tsBuildInfoFile") + 1];
  assert.ok(location.startsWith("node_modules/.cache/"), location);
  const root = typecheckProject({ "a.ts": "export const a: number = 1;\n" });
  assert.equal(typecheck(root).status, 0);
  assert.ok(existsSync(join(root, location)), `no build info at ${location}`);
});

test("the typecheck is whole-program: changing one file fails a file that did not change, with the build info already written", () => {
  const root = typecheckProject({ "lib.ts": "export const value: number = 1;\n", "user.ts": 'import { value } from "./lib.ts";\nexport const doubled: number = value * 2;\n' });
  assert.equal(typecheck(root).status, 0);
  write(root, { "lib.ts": 'export const value: string = "1";\n' });
  const failed = typecheck(root);
  assert.equal(failed.status, 2, failed.stdout);
  assert.match(failed.stdout, /user\.ts/);
  write(root, { "lib.ts": "export const value: number = 3;\n" });
  assert.equal(typecheck(root).status, 0);
});
