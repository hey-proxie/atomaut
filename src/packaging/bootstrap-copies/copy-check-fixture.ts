/**
 * The fixtures of the toolchain copy check: the installed toolchain and its declared range, the scratch repository, files and worktrees the probes
 * read, and the walk that derives the copies from the tick's closure. The probe tables and the tests are in `bootstrap-copies-match-toolchain.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { localImports } from "../../lib/local-import-closure.ts";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const LIB = join(ROOT, "src", "lib");
/** The three modules the tick's unit runs (`work-tick.ts`, the gate it calls, and the wake it hands orders through). */
export const TICK_ENTRIES = ["src/work-gate.ts", "src/work-tick.ts", "src/wake.ts"].map((path) => join(ROOT, path));
/** A `// COPIED FROM` line, or the same line inside a file's leading doc comment: the lint keeps only a doc comment, so a copy with no `//` comment of its own has its header there. */
const COPY_HEADER = /^(?:\/\/| \*) COPIED FROM `[^`]+` at /m;
export const TOOLCHAIN = "@hey-proxie/toolchain";

export type Module = Record<string, unknown>;
export type Context = ReturnType<typeof makeContext>;

/** The stems of the files in `closure` that sit directly in `lib` and carry a `COPIED FROM` header. */
export function copiedStemsIn(closure: string[], lib: string): string[] {
  return closure
    .filter((file) => dirname(file) === lib && file.endsWith(".ts"))
    .filter((file) => COPY_HEADER.test(readFileSync(file, "utf8").split("\n").slice(0, 8).join("\n")))
    .map((file) => file.slice(lib.length + 1, -".ts".length))
    .sort();
}

export const STEMS = copiedStemsIn(closureOf(TICK_ENTRIES), LIB);

/** The nearest installed toolchain package, found the way node's own resolution walks up from `ROOT`. */
function installedToolchain(): { version: string; dir: string } | null {
  for (let dir = ROOT; ; dir = dirname(dir)) {
    const found = toolchainAt(dir);
    if (found !== null || dirname(dir) === dir) return found;
  }
}

function toolchainAt(dir: string): { version: string; dir: string } | null {
  const manifest = join(dir, "node_modules", TOOLCHAIN, "package.json");
  if (!existsSync(manifest)) return null;
  return { version: JSON.parse(readFileSync(manifest, "utf8")).version, dir: dirname(manifest) };
}

export function declaredRange(): string {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const range = manifest.dependencies?.[TOOLCHAIN] ?? manifest.devDependencies?.[TOOLCHAIN];
  assert.equal(typeof range, "string", `package.json declares no ${TOOLCHAIN}, so there is no version to compare the copies with`);
  return range;
}

/**
 * Whether `version` satisfies `range`: an exact version, or a `^` or `~` range, the three forms this manifest has used. Any other form is refused rather than guessed.
 * @param version the installed version
 * @param range the range package.json declares
 */
export function satisfies(version: string, range: string): boolean {
  const { operator, want } = declaredRangeOf(range);
  const have = parseVersion(version);
  if (have === undefined) return false;
  return satisfiesRange(have, want, operator);
}

/**
 * The declared range's operator and bound version, parsed. Throws when the range is not an exact version, `^x.y.z` or `~x.y.z`.
 * @param range the declared range
 * @returns the operator (empty for an exact version) and the bound's three numbers
 */
function declaredRangeOf(range: string): { operator: string; want: number[] } {
  const [, operator = "", bound] = /^([\^~]?)(\d+\.\d+\.\d+)$/.exec(range) ?? [];
  const want = bound === undefined ? undefined : parseVersion(bound);
  if (want === undefined) throw new Error(`the declared range ${JSON.stringify(range)} is not an exact version, ^x.y.z or ~x.y.z: teach \`satisfies\` that form`);
  return { operator, want };
}

/**
 * A `x.y.z` version as its three numbers. A pre-release (like `1.2.3-beta`) is not such a version, so it is undefined and never satisfies a plain range.
 * @param text the version text
 * @returns the three numbers, or undefined
 */
function parseVersion(text: string): number[] | undefined {
  return /^(\d+)\.(\d+)\.(\d+)$/.exec(text)?.slice(1).map(Number);
}

/**
 * Whether the installed version satisfies the bound under the operator: exact needs equality, `~` the major and minor, `^` the leading non-zero part.
 * @param have the installed version's three numbers
 * @param want the bound's three numbers
 * @param operator the range's operator
 * @returns whether it satisfies
 */
function satisfiesRange(have: number[], want: number[], operator: string): boolean {
  const atLeast = have[0] - want[0] || have[1] - want[1] || have[2] - want[2];
  if (operator === "") return atLeast === 0;
  if (atLeast < 0) return false;
  if (operator === "~") return have[0] === want[0] && have[1] === want[1];
  if (want[0] > 0) return have[0] === want[0];
  return want[1] > 0 ? have[0] === 0 && have[1] === want[1] : have[0] === 0 && have[1] === 0 && have[2] === want[2];
}

export const INSTALLED = installedToolchain();
export const VERSION = INSTALLED?.version ?? "NOT INSTALLED";

/**
 * The toolchain's own `GIT_*` scrub, for the one place this file spawns git (the throwaway repository `makeContext` builds): the reference side
 * rather than the copy under test, so the fixture does not rest on the file it checks, and `git-spawn-classification.test.ts` classifies the spawn.
 * Imported only once the install satisfies the declared range, because an older toolchain has no `lib/git-env` and a static import would end the
 * file at load instead of letting the version test say why.
 * An undeclared or unreadable range is not satisfied, so the version test reports it with its own message.
 */
const GIT_ENV = INSTALLED !== null && (() => {
  try {
    return satisfies(INSTALLED.version, declaredRange());
  } catch {
    return false;
  }
})()
  ? await import("@hey-proxie/toolchain/lib/git-env")
  : null;

export const call = (module: Module, name: string, ...args: unknown[]) => (module[name] as (...a: unknown[]) => unknown)(...args);

/**
 * Runs `run` with `process.env` (and `process.argv` when given) replaced, and puts them back.
 * @param setup the settings the run uses
 * @param setup.env the environment the run sees
 * @param run the code to run under it
 */
export function inProcess<T>(setup: { env: Record<string, string> }, run: () => T): T {
  const saved = replaceEnv(setup.env);
  try {
    return run();
  } finally {
    process.env = saved;
  }
}

function replaceEnv(env: Record<string, string>): NodeJS.ProcessEnv {
  const saved = process.env;
  process.env = { ...env };
  return saved;
}

const tidy: string[] = [];
test.after(() => { for (const dir of tidy) rmSync(dir, { recursive: true, force: true }); });

let context: Context | undefined;
export const fixtures = (): Context => (context ??= makeContext());

/**
 * Everything the probes read, built once: the same files are handed to both sides, so a path in an answer is the same path.
 * The extensionless imports are found only through the extension candidates, tried as `.ts`, then `.mjs`, then `.js`.
 */
function makeContext() {
  const dir = scratch("fixture");
  const { bin, cmd, cmdWithScript } = commandFixture(dir);
  const imports = importsFixture(dir);
  const worktrees = join(dir, "worktrees");
  const kinds = { ...worktreeKinds(worktrees), ...strayKinds(worktrees) };
  const repo = repoFixture(dir);
  return { dir, bin, cmd, cmdWithScript, imports, kinds, repo, worktrees };
}

function commandFixture(dir: string) {
  const bin = join(dir, "bin");
  for (const name of ["npm", "npx", "pnpm", "corepack", "npm-cli.js", "npx-cli.js"]) put(join(bin, name));
  const cmd = join(dir, "cmd");
  put(join(cmd, "pnpm.cmd"));
  const cmdWithScript = join(dir, "cmd-script");
  put(join(cmdWithScript, "pnpm.cmd"));
  put(join(cmdWithScript, "node_modules", "pnpm", "bin", "pnpm.cjs"));
  put(join(dir, "pnpm.cjs"));
  mkdirSync(join(dir, "empty"));
  return { bin, cmd, cmdWithScript };
}

/** HEY-98's evidence as a file's lines: a block-comment opener inside a string, a relative import, then a real block comment. */
const AFTER_GLOB_LINES = ['const glob = "agent/*";', 'import { b } from "./b.ts";', "/* the closer */"];

const IMPORTER_LINES = [
  'import { b } from "./b.ts";', 'import c from "./c";', 'export * from "./d.mjs";', 'const e = await import("./e.js");', 'import "./sub";',
  'import { x as y, z } from "./b.ts";', 'import * as ns from "./c";', 'import d2, { q } from "./d.mjs";', 'import { gone } from "./missing.ts";',
  'import fs from "node:fs";', '// import { fake } from "./b.ts";', '/* import ghost from "./c"; */',
  'import { fromMjs } from "./only-mjs";', 'import { fromJs } from "./only-js";', 'import { both } from "./ts-and-mjs";', 'import { jsAndMjs } from "./mjs-and-js";',
];

const IMPORTED_FILES = [
  "b.ts", "c.ts", "d.mjs", "e.js", "sub/index.ts", "only-mjs.mjs", "only-js.js", "ts-and-mjs.ts", "ts-and-mjs.mjs", "mjs-and-js.mjs", "mjs-and-js.js",
];

function importsFixture(dir: string): string {
  const imports = join(dir, "imports");
  put(join(imports, "a.ts"), IMPORTER_LINES.join("\n"));
  put(join(imports, "after-glob.ts"), AFTER_GLOB_LINES.join("\n"));
  for (const file of IMPORTED_FILES) put(join(imports, file), "export const value = 1;\n");
  return imports;
}

function worktreeKinds(worktrees: string): Record<string, string> {
  const kinds: Record<string, string> = {};
  kinds.allOwn = linkedCheckout(worktrees, "all-own");
  kinds.stale = linkedCheckout(worktrees, "stale");
  mkdirSync(join(kinds.stale, "node_modules", "@a11ign", "copy"));
  kinds.foreign = ownCheckout(worktrees, "foreign");
  mkdirSync(join(worktrees, "other", "packages", "y"), { recursive: true });
  linkScope(kinds.foreign, "x", join(kinds.foreign, "packages", "x"));
  linkScope(kinds.foreign, "y", join(worktrees, "other", "packages", "y"));
  return kinds;
}

function linkedCheckout(worktrees: string, name: string): string {
  const checkout = ownCheckout(worktrees, name);
  linkScope(checkout, "x", join(checkout, "packages", "x"));
  return checkout;
}

function strayKinds(worktrees: string): Record<string, string> {
  const dangling = ownCheckout(worktrees, "dangling");
  linkScope(dangling, "gone", join(worktrees, "nowhere"));
  const bare = ownCheckout(worktrees, "bare");
  const unscoped = ownCheckout(worktrees, "unscoped");
  put(join(unscoped, "package.json"), '{ "name": "plain" }\n');
  return { dangling, bare, unscoped };
}

function ownCheckout(worktrees: string, name: string): string {
  mkdirSync(join(worktrees, name, "packages", "x"), { recursive: true });
  put(join(worktrees, name, "package.json"), '{ "name": "@a11ign/fixture" }\n');
  return join(worktrees, name);
}

function linkScope(worktree: string, name: string, target: string): void {
  mkdirSync(join(worktree, "node_modules", "@a11ign"), { recursive: true });
  symlinkSync(target, join(worktree, "node_modules", "@a11ign", name));
}

function repoFixture(dir: string): string {
  const repo = join(dir, "repo");
  assert.ok(GIT_ENV !== null, `the fixture repository needs ${TOOLCHAIN}/lib/git-env, and the installed ${TOOLCHAIN}@${VERSION} does not satisfy the declared range`);
  const git = repoGit(repo, GIT_ENV);
  mkdirSync(repo);
  commitBaseLayout(repo, git);
  commitFeatureLayout(repo, git);
  return repo;
}

function repoGit(repo: string, gitEnv: NonNullable<typeof GIT_ENV>) {
  return (...args: string[]) => execFileSync("git", ["-c", "user.name=Bootstrap Copies Test", "-c", "user.email=bootstrap-copies@example.invalid", ...args], {
    cwd: repo,
    env: gitEnv.sandboxGitEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }),
    encoding: "utf8",
  });
}

function commitBaseLayout(repo: string, git: (...args: string[]) => string): void {
  for (const [path, text] of [["packages/judge/src/a.ts", "a\n"], ["packages/cli/src/b.ts", "b\n"], ["scripts/move-me.mjs", "move\n"], ["docs/guide.md", "guide\n"]]) put(join(repo, path), text);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "-b", "feature");
}

function commitFeatureLayout(repo: string, git: (...args: string[]) => string): void {
  put(join(repo, "packages/judge/src/a.ts"), "a changed\n");
  put(join(repo, "packages/evidence/src/new.ts"), "new\n");
  put(join(repo, "docs/guide.md"), "guide changed\n");
  mkdirSync(join(repo, "tools"));
  git("mv", "scripts/move-me.mjs", "tools/move-me.mjs");
  git("add", "-A");
  git("commit", "-q", "-m", "feature");
}

export function scratch(label: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `bootstrap-copies-${label}-`)));
  tidy.push(dir);
  return dir;
}

export function put(path: string, text = ""): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** The closure of `entries` through `localImports`, entries included. */
export function closureOf(entries: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) visitImports(queue.pop() as string, seen, queue);
  return [...seen].sort();
}

function visitImports(file: string, seen: Set<string>, queue: string[]): void {
  if (seen.has(file)) return;
  seen.add(file);
  queue.push(...localImports(file));
}
