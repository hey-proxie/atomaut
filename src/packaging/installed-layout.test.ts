// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Which `typescript` the tool reads, asked in this process of a scratch copy of the resolver.
 * The installed layout itself, which needs `git`, `pnpm` and the tool run as a program, is in `installed-layout.e2e.test.ts`.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL_ROOT = fileURLToPath(new URL("../..", import.meta.url));

const scratchDirs: string[] = [];
after(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * `resolve-typescript.ts` copied into a scratch tool tree (so its own `node_modules` is the one this test lays out), and imported.
 * @param toolTree the scratch tool tree the resolver is copied into
 */
async function resolverIn(toolTree: string) {
  mkdirSync(join(toolTree, "lib"), { recursive: true });
  cpSync(join(TOOL_ROOT, "src", "lib", "resolve-typescript.ts"), join(toolTree, "lib", "resolve-typescript.ts"));
  const module = await import(pathToFileURL(join(toolTree, "lib", "resolve-typescript.ts")).href);
  return module.resolveTypescript as (where?: { from?: string }) => { version: string };
}

/**
 * A directory whose `node_modules/typescript` is a package that is only `version`.
 * @param version the version the fake `typescript` package reports
 */
function directoryHolding(version: string): string {
  const dir = scratch();
  const home = join(dir, "node_modules", "typescript");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "package.json"), JSON.stringify({ name: "typescript", version, main: "index.js" }));
  writeFileSync(join(home, "index.js"), `module.exports = { version: ${JSON.stringify(version)}, ScriptTarget: { Latest: 99 }, createSourceFile() {}, forEachChild() {} };\n`);
  return dir;
}

function scratch(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "installed-layout-")));
  scratchDirs.push(dir);
  return dir;
}

test("typescript: the PROJECT's is read before the tool's own, so the tool parses the project's code with the project's compiler", async () => {
  const resolve = await resolverIn(directoryHolding("1.0.0-tool"));
  assert.equal(resolve({ from: directoryHolding("2.0.0-project") }).version, "2.0.0-project");
});

test("typescript: a project without one gets the tool's own (what pnpm's linked peer is)", async () => {
  const resolve = await resolverIn(directoryHolding("1.0.0-tool"));
  assert.equal(resolve({ from: scratch() }).version, "1.0.0-tool");
});

test("typescript: with neither, it REFUSES naming the package, the project's directory and the remedy -- never a bare MODULE_NOT_FOUND", async () => {
  const resolve = await resolverIn(scratch());
  const project = scratch();
  assert.throws(() => resolve({ from: project }), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /no `typescript` with the JS compiler API/);
    assert.ok(error.message.includes(project), error.message);
    assert.match(error.message, /pnpm add -D typescript/);
    assert.ok(error.cause instanceof AggregateError, "the two underlying failures are not carried as the cause");
    return true;
  });
});
