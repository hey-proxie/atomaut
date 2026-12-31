/**
 * `check:changed` FOLLOWS WHAT CHANGED IN A FILE, NOT THE FILE (HEY-298). Each case builds a small tree, gives the old text of what changed, and names the tests that are selected:
 * only what reaches the changed declaration, every loader for a statement with no name, the whole file wherever the graph cannot say more, and a tree reader only inside what it lists.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { builtUsers } from "../../../scripts/rstest/built-paths.ts";
import { unitsOfSource } from "../../../scripts/rstest/declaration-graph.ts";
import { readUnits } from "../../../scripts/rstest/declaration-units.ts";
import { buildImporterMap, loadSources } from "../../../scripts/rstest/import-graph.ts";
import { selectTests, suiteTestFiles, type TestSelection } from "../../../scripts/rstest/select-tests.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { Tree } from "./check-changed-declarations.types.ts";

const selected = (files: Tree, before: Record<string, string | null>): string[] => {
  const selection = select(files, before);
  assert.equal(selection.kind, "selected", JSON.stringify(selection));
  return selection.kind === "selected" ? selection.tests.map((entry) => entry.file) : [];
};

/** The selection over `files` for the paths of `before`, which holds what each changed file held, null for a new one. A changed path that is not in `files` is deleted. */
function select(files: Tree, before: Record<string, string | null>): TestSelection {
  const root = temporaryDirectory("check-changed-declarations-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const sources = loadSources(root, Object.keys(files));
  return selectTests({ changed: Object.keys(before), testFiles: suiteTestFiles(Object.keys(files)), importers: buildImporterMap(root, sources), sources, declarations: { root, oldTexts: new Map(Object.entries(before)) } });
}

const uses = (name: string, from = "./lib.ts"): string => `import { test } from "node:test";\nimport { ${name} } from "${from}";\ntest("x", () => ${name});\n`;
const LIB = "export const one = (): number => 1;\nexport const two = (): number => 2;\nexport type Id = string;\n";
const CHANGED = LIB.replace("=> 1;", "=> 10;");
const TREE: Tree = {
  "src/lib.ts": CHANGED,
  "src/mid.ts": 'import { one } from "./lib.ts";\nexport const viaMid = (): number => one();\nexport const apart = 0;\n',
  "src/one.test.ts": uses("one"),
  "src/two.test.ts": uses("two"),
  "src/via.test.ts": uses("viaMid", "./mid.ts"),
  "src/apart.test.ts": uses("apart", "./mid.ts"),
};

test("a changed function selects only the tests that reach it, and says which declaration", () => {
  const selection = select(TREE, { "src/lib.ts": LIB });
  assert.deepEqual(selection.kind === "selected" ? selection.tests.map((entry) => [entry.file, entry.why]) : [], [
    ["src/one.test.ts", "reaches one in src/lib.ts (changed)"],
    ["src/via.test.ts", "reaches one in src/lib.ts (changed)"],
  ]);
});

testEach("a comment, a type or a layout change selects no importer", [
  { name: "a comment", now: `/** one */\n${LIB}` },
  { name: "a type", now: LIB.replace("Id = string", "Id = number") },
  { name: "an annotation", now: LIB.replace("(): number => 1", "(): 1 => 1") },
  { name: "layout", now: LIB.replace("=> 1;", "=>\n  1;") },
], ({ now }) => {
  assert.deepEqual(selected({ ...TREE, "src/lib.ts": now }, { "src/lib.ts": LIB }), []);
});

test("an export that is added reaches nobody, and one that is gone reaches who took it", () => {
  const bare = 'const inner = () => 1;\nexport const one = () => inner();\n';
  const files = { "src/lib.ts": `export ${bare}`, "src/one.test.ts": uses("one") };
  assert.deepEqual(selected(files, { "src/lib.ts": bare }), []);
  assert.deepEqual(selected({ ...files, "src/lib.ts": bare.replace("export const one", "const one") }, { "src/lib.ts": bare }), ["src/one.test.ts"]);
});

test("a changed statement with no name selects every test that loads the file, at any depth", () => {
  const files = { ...TREE, "src/lib.ts": `${LIB}process.env.X = "2";\n` };
  assert.deepEqual(selected(files, { "src/lib.ts": `${LIB}process.env.X = "1";\n` }), ["src/apart.test.ts", "src/one.test.ts", "src/two.test.ts", "src/via.test.ts"]);
});

test("a changed function that a statement with no name calls is a load effect too", () => {
  const files = { ...TREE, "src/lib.ts": `${CHANGED}one();\n` };
  assert.deepEqual(selected(files, { "src/lib.ts": `${LIB}one();\n` }), ["src/apart.test.ts", "src/one.test.ts", "src/two.test.ts", "src/via.test.ts"]);
});

test("a binding nothing reads, filled by a call, is a load effect", () => {
  const registering = "const handler = () => 1;\nconst registered = [handler].forEach((each) => each());\nexport const two = 2;\n";
  const files = { "src/lib.ts": registering.replace("=> 1;", "=> 10;"), "src/two.test.ts": uses("two") };
  assert.deepEqual(selected(files, { "src/lib.ts": registering }), ["src/two.test.ts"]);
});

test("a statement run only when the file is the script is no load effect, and a test that names the script's path runs it", () => {
  const main = "if (process.argv[1] === import.meta.filename) one();\n";
  const files = { ...TREE, "src/lib.ts": `${CHANGED}${main}`, "src/spawns.test.ts": 'const script = new URL("./lib.ts", import.meta.url);\nscript;\n' };
  assert.deepEqual(selected(files, { "src/lib.ts": `${LIB}${main}` }), ["src/one.test.ts", "src/spawns.test.ts", "src/via.test.ts"]);
});

test("what a thread runs of its own module is reached by what starts it", () => {
  const worker = 'import { isMainThread } from "node:worker_threads";\nconst work = () => 1;\nexport const start = () => new Worker(new URL(import.meta.url));\nif (!isMainThread) work();\n';
  const files = { "src/lib.ts": worker.replace("=> 1;", "=> 10;"), "src/start.test.ts": uses("start"), "src/unrelated.test.ts": uses("other") };
  assert.deepEqual(selected(files, { "src/lib.ts": worker }), ["src/start.test.ts"]);
});

test("a file imported for its effect is used whole", () => {
  const files = { "src/lib.ts": CHANGED, "src/entry.ts": 'import "./lib.ts";\nexport const entry = 1;\n', "src/entry.test.ts": uses("entry", "./entry.ts") };
  assert.deepEqual(selected(files, { "src/lib.ts": LIB }), ["src/entry.test.ts"]);
});

test("an array filled after it was declared leaves its reader on the whole tree", () => {
  assert.equal(isReaderSelected('const dirs = [join(SRC, "a")];\ndirs.push(SRC);\nfor (const dir of dirs) readdirSync(dir);\n', "scripts/new.ts"), true);
});

test("a re-export and `export *` pass a changed declaration on", () => {
  const files = { ...TREE, "src/barrel.ts": 'export * from "./lib.ts";\n', "src/renamed.ts": 'export { one as uno } from "./lib.ts";\n', "src/barrel.test.ts": uses("one", "./barrel.ts"), "src/renamed.test.ts": uses("uno", "./renamed.ts") };
  assert.deepEqual(selected(files, { "src/lib.ts": LIB }), ["src/barrel.test.ts", "src/one.test.ts", "src/renamed.test.ts", "src/via.test.ts"]);
});

test("an imported name that now comes from elsewhere changes the declarations that use it", () => {
  const files = { "src/a.ts": "export const v = 1;\n", "src/b.ts": "export const v = 2;\n", "src/lib.ts": 'import { v } from "./b.ts";\nexport const one = v;\nexport const two = 2;\n', "src/one.test.ts": uses("one"), "src/two.test.ts": uses("two") };
  assert.deepEqual(selected(files, { "src/lib.ts": files["src/lib.ts"].replace("./b.ts", "./a.ts") }), ["src/one.test.ts"]);
});

testEach("a use of the whole file is reached by anything that changes in it", [
  { name: "`import * as`", user: 'import * as lib from "./lib.ts";\nlib.two;\n' },
  { name: "`import()`", user: 'const lib = await import("./lib.ts");\nlib.two;\n' },
  { name: "a relative path in a string", user: 'const at = new URL("./lib.ts", import.meta.url);\nat;\n' },
  { name: "a file URL with no `./` before the path", user: 'const at = new URL("lib.ts", import.meta.url);\nat;\n' },
  { name: "the file's path in a string", user: 'const at = "src/lib.ts";\nat;\n' },
], ({ user }) => {
  assert.deepEqual(selected({ "src/lib.ts": CHANGED, "src/whole.test.ts": user }, { "src/lib.ts": LIB }), ["src/whole.test.ts"]);
});

test("an import that spells the whole path is followed by name, not as a string that names the file", () => {
  const files = { "src/lib.ts": CHANGED, "src/b.ts": 'import { two } from "../src/lib.ts";\nexport const b = two;\n', "src/b.test.ts": uses("b", "./b.ts") };
  assert.deepEqual(selected(files, { "src/lib.ts": LIB }), []);
});

testEach("the whole file counts as changed where the graph cannot say more", [
  { name: "it does not compile", now: "export const one = (;\n", before: LIB },
  { name: "what it re-exports with `*` changed", now: `${LIB}export * from "./mid.ts";\n`, before: LIB },
], ({ now, before }) => {
  assert.deepEqual(selected({ ...TREE, "src/lib.ts": now }, { "src/lib.ts": before }), ["src/apart.test.ts", "src/one.test.ts", "src/two.test.ts", "src/via.test.ts"]);
});

test("a deleted file is followed as a whole file, and a new one by all its declarations", () => {
  const without = Object.fromEntries(Object.entries(TREE).filter(([path]) => path !== "src/lib.ts"));
  assert.deepEqual(selected(without, { "src/lib.ts": LIB }), ["src/apart.test.ts", "src/one.test.ts", "src/two.test.ts", "src/via.test.ts"]);
  assert.deepEqual(selected(TREE, { "src/lib.ts": null }), ["src/one.test.ts", "src/two.test.ts", "src/via.test.ts"]);
});

const LISTS = 'import { readdirSync } from "node:fs";\nimport { join } from "node:path";\nimport { fileURLToPath } from "node:url";\nconst SRC = fileURLToPath(new URL(".", import.meta.url));\n';
const source = (directory: string): Record<string, null> => ({ [`${directory}/new.ts`]: null });
const isReaderSelected = (body: string, changed: string, extra: Tree = {}): boolean =>
  selected({ ...extra, [changed]: "export {};\n", "src/reader.test.ts": `${LISTS}${body}` }, { [changed]: null }).includes("src/reader.test.ts");

testEach("a tree reader is selected inside what it lists and not outside it", [
  { name: "a folder's direct children", body: 'readdirSync(join(SRC, "a"));\n', inside: "src/a", outside: "src/a/deep" },
  { name: "a recursive listing", body: 'readdirSync(join(SRC, "a"), { recursive: true });\n', inside: "src/a/deep", outside: "src/b" },
  { name: "a walker", body: 'const walk = (dir: string): unknown => readdirSync(dir).map((name) => walk(join(dir, name)));\nwalk(join(SRC, "a"));\n', inside: "src/a/deep", outside: "src/b" },
  { name: "each of a list of folders", body: '["a", "b"].map((name) => readdirSync(join(SRC, name)));\n', inside: "src/b", outside: "src/c" },
], ({ body, inside, outside }) => {
  assert.equal(isReaderSelected(body, `${inside}/new.ts`), true);
  assert.equal(isReaderSelected(body, `${outside}/new.ts`), false);
});

testEach("a listing of a temporary directory is no tree reader, however it is reached", [
  { name: "through a local helper's property", body: 'const scratch = () => ({ tmp: join(temporaryDirectory("x"), "tmp"), at: SRC });\nreaddirSync(scratch().tmp);\n' },
  { name: "through names mapped under it", body: 'const root = temporaryDirectory("x");\nconst [home] = ["home"].map((name) => join(root, name));\nSRC;\nreaddirSync(home);\n' },
  { name: "through a callback a local helper calls", body: 'const within = (body: (dir: string) => void) => body(temporaryDirectory("x"));\nSRC;\nwithin((dir) => readdirSync(dir));\n' },
  { name: "through an imported fixture", body: 'import { fixture } from "./fixture.ts";\nSRC;\nreaddirSync(fixture().tmp);\n' },
], ({ body }) => {
  const extra = { "src/fixture.ts": 'import { temporaryDirectory } from "./lib/temporary-fixture.ts";\nexport function fixture() { return { tmp: temporaryDirectory("x") }; }\n' };
  assert.equal(isReaderSelected(`import { temporaryDirectory } from "./lib/temporary-fixture.ts";\n${body}`, "src/a/new.ts", extra), false);
});

test("a string that only mentions a tree-walking helper reads nothing, and an import of the toolchain's does", () => {
  assert.equal(isReaderSelected('const title = "move tree-wide-guard and walk-scope";\ntitle;\n', "scripts/new.ts"), false);
  assert.equal(isReaderSelected('import { walkTree } from "@hey-proxie/toolchain/lib/tree-wide-guard";\nwalkTree;\n', "scripts/new.ts"), true);
});

test("a listing under a folder that holds no source reads none of it", () => {
  assert.equal(isReaderSelected('const of = (dir: string) => readdirSync(join(dir, "node_modules"));\nexport { of };\nSRC;\n', "scripts/new.ts"), false);
});

test("a listed directory that cannot be read keeps the reader on the whole tree", () => {
  assert.equal(isReaderSelected("const of = (dir: string) => readdirSync(dir);\nexport { of };\nSRC;\n", "scripts/new.ts"), true);
});

test("`moduleSource` reads the module and its folder, and nothing else", () => {
  const helper = { "src/lib/source-reading/source-text-reads.ts": "export const moduleSource = (file: string) => file;\n" };
  const body = 'import { moduleSource } from "./lib/source-reading/source-text-reads.ts";\nmoduleSource("host-units.ts");\n';
  assert.equal(isReaderSelected(body, "src/host-units/part.ts", helper), true);
  assert.equal(isReaderSelected(body, "src/host-units.ts", helper), true);
  assert.equal(isReaderSelected(body, "src/other/part.ts", helper), false);
});

test("the tests of `tool-source.ts` are selected on any source change", () => {
  const files = { "src/packaging/tool-copy/tool-source.ts": "export const toolSources = () => [];\n", "src/packaging/census.test.ts": uses("toolSources", "./tool-copy/tool-source.ts"), "scripts/new.ts": "export {};\n" };
  assert.deepEqual(selected(files, source("scripts")), ["src/packaging/census.test.ts"]);
});

test("a plugin's README selects no test, and one that names it still runs", () => {
  const files = { "plugins/README.md": "x\n", "src/names.test.ts": 'const at = "plugins/README.md";\nat;\n', "src/other.test.ts": "export {};\n" };
  assert.deepEqual(selected(files, { "plugins/README.md": null }), ["src/names.test.ts"]);
});

testEach("an entry run by a path built from parts is reached by what it loads", [
  { name: "from the checkout's root", spawn: 'join(ROOT, "src", "entry.ts")' },
  { name: "from the file's own folder", spawn: 'join(import.meta.dirname, "..", "src", "entry.ts")' },
  { name: "with `toolFile`", spawn: 'toolFile("src/entry.ts")' },
], ({ spawn }) => {
  const files = {
    "src/lib.ts": "export const one = () => 2;\n",
    "src/entry.ts": 'import { one } from "./lib.ts";\nexport const serve = () => one();\n',
    "scripts/start.ts": `export const start = () => run(${spawn});\n`,
    "src/serve.test.ts": uses("start", "../scripts/start.ts"),
    "src/apart.test.ts": uses("apart", "./apart.ts"),
  };
  assert.deepEqual(selected(files, { "src/lib.ts": "export const one = () => 1;\n" }), ["src/serve.test.ts"]);
});

test("a file that starts the checkout's entry and names a command runs that command's module, and no other reader of the table does", () => {
  const files = {
    "src/mode/serve.ts": "export const serve = () => 2;\n",
    "src/commands.ts": 'export const COMMANDS = { "mode:serve": { program: "mode/serve.ts" }, "mode:other": { program: "mode/other.ts" } };\n',
    "src/bin.ts": 'import { COMMANDS } from "./commands.ts";\nexport const main = () => import(COMMANDS["mode:serve"]);\n',
    "scripts/start.ts": 'export const start = () => spawn(node, [join(ROOT, "src", "bin.ts"), "mode:serve"]);\n',
    "src/serve.test.ts": uses("start", "../scripts/start.ts"),
    "scripts/unit-file.ts": 'export const unitFile = () => `ExecStart=${join(ROOT, "src", "bin.ts")}` + "mode:serve";\n',
    "src/unit-file.test.ts": uses("unitFile", "../scripts/unit-file.ts"),
    "src/own.test.ts": 'run(new URL("./bin.ts", import.meta.url), "mode:serve");\n',
    "src/other.test.ts": 'run(new URL("./bin.ts", import.meta.url), "mode:other");\n',
    "src/table.test.ts": uses("COMMANDS", "./commands.ts"),
  };
  assert.deepEqual(selected(files, { "src/mode/serve.ts": "export const serve = () => 1;\n" }), ["src/own.test.ts", "src/serve.test.ts"]);
});

testEach("a re-export that is gone reaches who took it from the file", [
  { name: "removed", now: "" },
  { name: "renamed", now: 'export { one as uno } from "./lib.ts";\n' },
], ({ now }) => {
  const files = { "src/lib.ts": LIB, "src/barrel.ts": now, "src/a.test.ts": uses("one", "./barrel.ts") };
  assert.deepEqual(selected(files, { "src/barrel.ts": 'export { one } from "./lib.ts";\n' }), ["src/a.test.ts"]);
});

testEach("a path built from parts leads to the test that uses it", [
  { name: "a comment in a file the test reads", now: "// why\nexport const run = () => 1;\n", before: "export const run = () => 1;\n" },
  { name: "a changed statement of a file the test runs", now: "console.log(2);\n", before: "console.log(1);\n" },
], ({ now, before }) => {
  const files = { "src/cli.ts": now, "src/cli.test.ts": 'run(join(import.meta.dirname, "cli.ts"));\n' };
  assert.deepEqual(selected(files, { "src/cli.ts": before }), ["src/cli.test.ts"]);
});

test("without old texts, as reuse asks, a path built from parts still leads to its test", () => {
  const files = { "src/cli.ts": "export const run = () => 2;\n", "src/cli.test.ts": 'run(join(import.meta.dirname, "cli.ts"));\n' };
  const root = temporaryDirectory("check-changed-declarations-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const sources = loadSources(root, Object.keys(files));
  const selection = selectTests({ changed: ["src/cli.ts"], testFiles: ["src/cli.test.ts"], importers: buildImporterMap(root, sources), sources });
  assert.deepEqual(selection.kind === "selected" && selection.tests.map((entry) => entry.file), ["src/cli.test.ts"]);
});

test("what runs on the main thread when a file is imported is its load effect", () => {
  const now = "const set = () => 2;\nif (isMainThread) set();\nexport const one = 1;\n";
  const files = { "src/lib.ts": now, "src/a.test.ts": uses("one") };
  assert.deepEqual(selected(files, { "src/lib.ts": now.replace("=> 2", "=> 1") }), ["src/a.test.ts"]);
});

testEach("a tree reader whose directory cannot be said reads the whole tree", [
  { name: "a template that climbs", source: "readdirSync(`${join(SRC, \"a\")}/../${name}`);\n" },
  { name: "a URL that climbs", source: "readdirSync(new URL(`../${name}/`, import.meta.url));\n" },
  { name: "`moduleSource` handed on", source: 'import { moduleSource } from "./lib/source-reading/source-text-reads.ts";\n["wake.ts"].map(moduleSource);\n' },
], ({ source }) => {
  assert.equal(isReaderSelected(source, "scripts/new.ts"), true);
});

test("a segment that cannot be read leaves the listing open under what was read before it", () => {
  const body = 'const KIND = basename("/x/things");\nreaddirSync(join(SRC, "a", KIND));\n';
  assert.equal(isReaderSelected(body, "src/a/things/new.ts"), true);
  assert.equal(isReaderSelected(body, "src/b/new.ts"), false);
});

test("this checkout's command table is read: what starts `ticket:serve` runs the server", () => {
  const sources = loadSources(join(import.meta.dirname, "..", "..", ".."), ["src/commands.ts", "src/commands/ticket-mode/server-cli.ts", "scripts/loop-load-program/instance.ts"]);
  const users = builtUsers(sources, unitsOfSource).get("src/commands/ticket-mode/server-cli.ts") ?? [];
  assert.ok(users.some((user) => user.path === "scripts/loop-load-program/instance.ts"));
});

const nodesReachable = (root: unknown): object[] => [...reachable(root)].filter((each) => "getSourceFile" in each);

/** Every object reachable from `root` through its fields and the entries of its maps and sets. */
function reachable(root: unknown): Set<object> {
  const found = new Set<object>();
  const walk = (value: unknown): void => {
    if (typeof value !== "object" || value === null || found.has(value)) return;
    found.add(value);
    const inside = value instanceof Map || value instanceof Set ? value.values().toArray() : Object.values(value);
    for (const each of inside) walk(each);
  };
  walk(root);
  return found;
}

test("HEY-618: no cached unit reaches a syntax node, which would hold the whole tree of its file", () => {
  const raw = 'import "./side.ts";\nimport { a } from "./a.ts";\nexport const one = a();\nexport function two() { return one; }\nexport default two;\nrun();\n';
  const units = unitsOfSource({ path: "src/kept.ts", text: raw, raw });
  assert.ok(units.units.length >= 5, "the units of the text");
  assert.ok(nodesReachable(readUnits("src/kept.ts", raw)).length >= 5, "the walk finds the nodes of a text just read");
  assert.equal(nodesReachable(units).length, 0);
});
