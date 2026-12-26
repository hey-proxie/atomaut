// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git builds one scratch repository and a node child imports the copied tool; nothing reaches a remote
/**
 * The tool's `src` copied as the standalone repository lays it out, imported by a child that real git answers: the layout in which counting
 * directories up from a module lands outside the project. One scratch repository and one child serve every module.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT, HOST_ENV } from "../../project/project-config.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { linkToolchain } from "../tool-copy/copied-tool-fixture.ts";
import { fixtureProject, MODULES, removeScratch, scratch, writeHost } from "./standalone-roots.test.support.ts";
import type { StandaloneTree } from "./standalone-roots.types.ts";

after(removeScratch);

/** The TOOL's own `src`, which is what is copied. */
const SRC = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CHILD_TIMEOUT_MS = 60_000;

/** The fixture project with a git history holding its root file. */
function committedProject(): string {
  const checkout = fixtureProject(HOME_CHECKOUT);
  const git = (...arguments_: string[]) => {
    const run = spawnSync("git", ["-C", checkout, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() });
    assert.equal(run.status, 0, run.stderr);
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  return checkout;
}

/**
 * `src` copied as the standalone repository lays it out, tests left behind: `<scratch>/tool/src`.
 * The toolchain is linked beside it, the tool's one declared dependency, so `tool/src` resolves its bare specifiers.
 * A `package.json` with `"type":"module"` is written beside it, since without it tsx loads the `.ts` files as CommonJS.
 */
function standaloneTree(): StandaloneTree {
  const aboveTool = scratch();
  const source = join(aboveTool, "tool", "src");
  cpSync(SRC, source, { recursive: true, filter: (from) => !/\.test\.[mc]?[jt]s$/.test(from) });
  linkToolchain(join(aboveTool, "tool"));
  writeFileSync(join(source, "..", "package.json"), '{"type":"module"}');
  return { source, aboveTool };
}

/**
 * Import every module of `<source>` in one child and return what each reads, in the order of `MODULES`.
 * @param source the tree the modules are imported from
 * @param host the host file set as `$ATOMAUT_HOST`
 */
function readAllIn(source: string, host: string): unknown[] {
  const reads = MODULES.map((module) => `(${String(module.read)})(await import(${JSON.stringify(join(source, module.file))}))`);
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `console.log(JSON.stringify([${reads.join(",")}]));`],
    { env: { ...process.env, [HOST_ENV]: host }, encoding: "utf8", timeout: CHILD_TIMEOUT_MS });
  assert.equal(child.status, 0, `the child failed:\n${child.stderr}`);
  return JSON.parse(child.stdout.trim().split("\n").at(-1) as string);
}

test("the copied tool/src layout: every module reads the fixture checkout, with real git, and none the directory above tool/", () => {
  const checkout = committedProject();
  const { source, aboveTool } = standaloneTree();
  const got = readAllIn(source, writeHost(HOME_CHECKOUT, checkout));
  assert.equal(got.length, MODULES.length);
  for (const [index, module] of MODULES.entries()) {
    assert.deepEqual(got[index], module.expectedInFixture(checkout), module.name);
    assert.notDeepEqual(got[index], aboveTool, `${module.name}: that is the up-three answer`);
  }
});
