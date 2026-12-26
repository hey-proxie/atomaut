// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `wake.ts`, whose default readers spawn `gh`; nothing here calls one, and the only processes run are `mv`, `sh` and a `pnpm` shim on a scratch PATH (#3386)
/**
 * The cases of `wake-keyed-stale-dependencies.test.ts` that run a program: the old `mv` remedy, the default install's `pnpm`, and the printed remedy run by `sh`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { delimiter, join } from "node:path";
import { installDeclared, linkKeyedDependencies, printedCommands, scratchDirectory, stale } from "./wake-keyed-stale-dependencies.test.support.ts";
import type { SavedPath, ShimBody } from "./wake-keyed-stale-dependencies.types.ts";

/**
 * A `pnpm` on `PATH` that logs `<cwd> <argv>` and either installs what the manifest declares or exits 1 with `stderr`. Returns the directory to prepend and the log.
 * @param fails the stderr the shim fails with, or null to install what the manifest declares
 */
function pnpmShim(fails: string | null) {
  const directory = scratchDirectory("shim-");
  const log = join(directory, "log");
  writeFileSync(join(directory, "pnpm"), String.raw`#!/usr/bin/env node
const { appendFileSync, readFileSync, mkdirSync, writeFileSync, symlinkSync } = require("node:fs");
appendFileSync(${JSON.stringify(log)}, process.cwd() + " " + process.argv.slice(2).join(" ") + "\n");
if (${JSON.stringify(fails)} !== null) { console.error(${JSON.stringify(fails)}); process.exit(1); }
const m = JSON.parse(readFileSync("package.json", "utf8"));
for (const name of Object.keys({ ...m.devDependencies, ...m.dependencies })) {
  mkdirSync("node_modules/.pnpm/" + name + "@1/node_modules/" + name, { recursive: true });
  writeFileSync("node_modules/.pnpm/" + name + "@1/node_modules/" + name + "/index.js", "");
  symlinkSync(".pnpm/" + name + "@1/node_modules/" + name, "node_modules/" + name);
}
`);
  chmodSync(join(directory, "pnpm"), 0o755);
  return { directory, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
}

/**
 * Run `body` with `directory` first on `PATH`, so the default install (the real `execFileSync("pnpm")`) reaches the shim. `npm_execpath` is deleted because `pnpm run` sets it, and `pnpmCliInvocation` would then run that pnpm and not the shim.
 * @param directory the directory of the shim, put first on PATH
 * @param body the code to run while the shim is on PATH
 */
function withPath<T>(directory: string, body: ShimBody<T>): T {
  const before = putShimFirst(directory);
  try {
    return body();
  } finally {
    process.env.PATH = before.PATH;
    if (before.npm_execpath !== undefined) process.env.npm_execpath = before.npm_execpath;
  }
}

function putShimFirst(directory: string): SavedPath {
  const before = { PATH: process.env.PATH, npm_execpath: process.env.npm_execpath };
  process.env.PATH = `${directory}${delimiter}${before.PATH}`;
  delete process.env.npm_execpath;
  return before;
}

test("(3a) FAILING CONTROL: the old remedy, `mv` over a clone that has a `node_modules`, nests the tree's and leaves `eslint` missing", () => {
  const { tree, clone } = stale();
  installDeclared(tree);
  execFileSync("mv", [join(tree, "node_modules"), join(clone, "node_modules")]);
  assert.ok(existsSync(join(clone, "node_modules", "node_modules", "eslint")), "the tree's directory landed INSIDE the clone's");
  assert.ok(!existsSync(join(clone, "node_modules", "eslint")), "so the package the clone lacked is still not where a tree links from");
});

test("(1) the DEFAULT install is `pnpm` in the tree: a real process, not a seam", () => {
  const { tree, clone } = stale();
  const shim = pnpmShim(null);
  assert.equal(withPath(shim.directory, () => linkKeyedDependencies({ path: tree, repoRoot: clone })), null);
  assert.deepEqual(shim.calls(), [`${tree} install --no-lockfile --ignore-scripts`]);
  assert.ok(existsSync(join(tree, "node_modules", "eslint")));
});

test("(3c) the default install's failure is quoted from pnpm's own stderr", () => {
  const { tree, clone } = stale();
  const shim = pnpmShim(" ERR_PNPM_NO_MATCHING_VERSION  nothing satisfies 9.0.0");
  const reason = String(withPath(shim.directory, () => linkKeyedDependencies({ path: tree, repoRoot: clone })));
  assert.match(reason, /failed \(ERR_PNPM_NO_MATCHING_VERSION  nothing satisfies 9\.0\.0\)/);
});

test("(2) the printed remedy, RUN over a clone that already has a `node_modules`, puts every declared package at `<clone>/node_modules/<name>` and nests nothing", () => {
  const { tree, clone } = stale();
  const reason = String(linkKeyedDependencies({ path: tree, repoRoot: clone, install: () => { throw new Error("offline"); } }));
  const commands = printedCommands(reason);
  assert.equal(commands.length, 2, `the install and the carry, as commands: ${reason}`);
  assert.ok(!/\bmv\b/.test(commands.join(" ")), "and not `mv`");
  const shim = pnpmShim(null);
  for (const command of commands) execFileSync("sh", ["-c", command], { env: { ...process.env, PATH: `${shim.directory}${delimiter}${process.env.PATH}` } });
  assert.ok(existsSync(join(clone, "node_modules", "eslint", "index.js")), "the package the clone lacked resolves THROUGH its link");
  assert.ok(existsSync(join(clone, "node_modules", "tsx", "index.js")), "and the one it had is the tree's now: one install, not two mixed");
  assert.ok(!existsSync(join(clone, "node_modules", "node_modules")), "and nothing is nested");
  assert.ok(!existsSync(join(clone, "node_modules", "tsx", "kept")), "(the clone's old `node_modules` was replaced, which is the remedy and not a loss: it is derived)");
  assert.ok(existsSync(join(tree, "node_modules", "eslint")), "the tree under review keeps its own");
  execFileSync("sh", ["-c", commands[1]]);
  assert.ok(!existsSync(join(clone, "node_modules", "node_modules")));
});

test("(2) the printed remedy also works over a clone with NO `node_modules` at all", () => {
  const { tree, clone } = stale();
  rmSync(join(clone, "node_modules"), { recursive: true });
  const commands = printedCommands(String(linkKeyedDependencies({ path: tree, repoRoot: clone, install: () => { throw new Error("offline"); } })));
  const shim = pnpmShim(null);
  for (const command of commands) execFileSync("sh", ["-c", command], { env: { ...process.env, PATH: `${shim.directory}${delimiter}${process.env.PATH}` } });
  assert.ok(existsSync(join(clone, "node_modules", "eslint", "index.js")));
});
