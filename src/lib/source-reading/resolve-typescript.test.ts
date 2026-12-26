// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * `tryResolveTypescript` returns each place's rejection beside its `null`, so a caller that can go on without a parser can name the fallback in its refusal.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ProjectTypescriptResolver } from "./resolve-typescript.types.ts";

const RESOLVER = fileURLToPath(new URL("./resolve-typescript.ts", import.meta.url));
const WITH_API = "module.exports = { version: VERSION, ScriptTarget: { Latest: 99 }, createSourceFile() {}, forEachChild() {} };";
/**
 * TypeScript 7 is the native compiler: `require("typescript")` returns it without throwing and `ts.ScriptTarget` is `undefined`, so resolving the project's copy
 * first crashed `pr:open` in `acceptance-commands.ts`.
 */
const NATIVE_COMPILER ="module.exports = { version: VERSION };";

const scratchDirectories: string[] = [];
after(() => { for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true }); });

/**
 * A directory whose `node_modules/typescript` is `entry` (a CommonJS body with VERSION in it), reporting `version`.
 *
 * @param version the version the package reports
 * @param entry the CommonJS body of the package's `index.js`, with VERSION in it
 */
function directoryHolding(version: string, entry: string): string {
  const directory = scratch();
  const home = join(directory, "node_modules", "typescript");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "package.json"), JSON.stringify({ name: "typescript", version, main: "index.js" }));
  writeFileSync(join(home, "index.js"), entry.replace("VERSION", () => JSON.stringify(version)));
  return directory;
}

function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "resolve-typescript-"));
  scratchDirectories.push(directory);
  return directory;
}

/**
 * The resolver is copied into a scratch tool tree, so the tool's own `node_modules` is the one this test lays out and the project's is another.
 *
 * @param toolTree the scratch folder that stands for the tool
 */
async function resolverIn(toolTree: string) {
  mkdirSync(join(toolTree, "lib", "source-reading"), { recursive: true });
  cpSync(RESOLVER, join(toolTree, "lib", "source-reading", "resolve-typescript.ts"));
  const module = await import(pathToFileURL(join(toolTree, "lib", "source-reading", "resolve-typescript.ts")).href);
  return module.resolveTypescript as ProjectTypescriptResolver;
}

test("a project whose typescript has no JS API (7.x) falls back to the tool's own, which does", async () => {
  const resolve = await resolverIn(directoryHolding("6.0.3-tool", WITH_API));
  assert.equal(resolve({ from: directoryHolding("7.0.2-project", NATIVE_COMPILER) }).version, "6.0.3-tool");
});

test("positive control: the same call against a project WITH the API returns the project's, first", async () => {
  const resolve = await resolverIn(directoryHolding("6.0.3-tool", WITH_API));
  assert.equal(resolve({ from: directoryHolding("5.9.0-project", WITH_API) }).version, "5.9.0-project");
});

/** Each member the tool calls is required by the type it is used as. */
const INCOMPLETE = {
  "ScriptTarget as a bare object, so `ScriptTarget.Latest` is undefined": "module.exports = { version: VERSION, ScriptTarget: {}, createSourceFile() {}, forEachChild() {} };",
  "no `createSourceFile`": "module.exports = { version: VERSION, ScriptTarget: { Latest: 99 }, forEachChild() {} };",
  "no `forEachChild`": "module.exports = { version: VERSION, ScriptTarget: { Latest: 99 }, createSourceFile() {} };",
};
for (const [broken, entry] of Object.entries(INCOMPLETE)) {
  test(`a project whose typescript has ${broken} is rejected: every member the tool uses is required`, async () => {
    const resolve = await resolverIn(directoryHolding("6.0.3-tool", WITH_API));
    assert.equal(resolve({ from: directoryHolding("7.0.2-project", entry) }).version, "6.0.3-tool");
  });
}

test("when no place has the API, it refuses naming each candidate rejected and why", async () => {
  const resolve = await resolverIn(directoryHolding("7.0.2-tool", NATIVE_COMPILER));
  const project = directoryHolding("7.0.2-project", NATIVE_COMPILER);
  assert.throws(() => resolve({ from: project }), (error: unknown) => {
    assert.ok(Error.isError(error));
    assert.match(error.message, /pnpm add -D typescript/);
    assert.ok(error.message.includes(project), error.message);
    assert.equal(error.message.match(/no JS compiler API/g)?.length, 2, `both candidates should be named as rejected: ${error.message}`);
    assert.ok(error.cause instanceof AggregateError);
    assert.equal(error.cause.errors.length, 2);
    return true;
  });
});

test("tryResolveTypescript: with no usable typescript anywhere it returns null AND each place's rejection, where resolveTypescript throws", async () => {
  const tool = directoryHolding("7.0.2-tool", NATIVE_COMPILER);
  const project = directoryHolding("7.0.2-project", NATIVE_COMPILER);
  await resolverIn(tool);
  const module = await import(pathToFileURL(join(tool, "lib", "source-reading", "resolve-typescript.ts")).href);
  const resolution = module.tryResolveTypescript({ from: project });
  assert.equal(resolution.typescript, null);
  assert.match(resolution.rejected, /pnpm add -D typescript/);
  assert.ok(resolution.rejected.includes(project), resolution.rejected);
  assert.equal(resolution.rejected.match(/no JS compiler API/g)?.length, 2, resolution.rejected);
});

test("tryResolveTypescript CONTROL: with a usable typescript it returns it and a null `rejected`", async () => {
  const tool = directoryHolding("6.0.3-tool", WITH_API);
  await resolverIn(tool);
  const module = await import(pathToFileURL(join(tool, "lib", "source-reading", "resolve-typescript.ts")).href);
  const resolution = module.tryResolveTypescript({ from: directoryHolding("5.9.0-project", WITH_API) });
  assert.equal(resolution.typescript.version, "5.9.0-project");
  assert.equal(resolution.rejected, null);
});
