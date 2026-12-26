import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
/** Far fewer than the tree has; a count this low means the list is of the wrong directory. */
const FEWEST_SOURCES = 1000;

/** Installed packages, tests, and the programs and data only tests start. */
const NOT_SHIPPED = /node_modules|\.test\.|\/fixtures\/|-fixture\.ts$/;

/** An `if` at the top of a file that asks whether the file was started. */
const STARTS_ITSELF = /^if \(.*(?:import\.meta\.(?:url|main)|isStartedAs|isEntryScript)/m;
const EXPORTS = /^export /m;
/** A module's own path as a whole, which is what a child process is given; `dirname(...)` of it is a folder. */
const OWN_PATH = /^(?!.*\bdirname\().*fileURLToPath\(import\.meta\.url\)/m;

const isMixed = (source: string): boolean => STARTS_ITSELF.test(source) && EXPORTS.test(source);

function sources(): string[] {
  const listed = ["src", "plugins", "scripts"].flatMap((folder) => readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" }).map((path) => join(folder, path)));
  return listed.filter((path) => path.endsWith(".ts") && !NOT_SHIPPED.test(path));
}

const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

test("no file is both a program and a module: one that starts itself exports nothing", () => {
  assert.equal(isMixed("export const limit = 1;\nif (import.meta.url === started) main();\n"), true, "CONTROL: the mix is seen");
  assert.equal(isMixed('#!/usr/bin/env node\nimport { main } from "./x-program.ts";\n\nmain();\n'), false, "CONTROL: a thin program passes");
  assert.ok(sources().length > FEWEST_SOURCES, "the sources were listed");
  assert.deepEqual(sources().filter((path) => isMixed(read(path))), [], "put the shared code in `<name>-program.ts` and leave only the start in the program");
});

test("a program's module never starts itself again by its own path, which would run nothing: it names the program", () => {
  assert.match("spawn(process.execPath, [fileURLToPath(import.meta.url)]);", OWN_PATH, "CONTROL: a module's own path is seen");
  assert.doesNotMatch("const HERE = dirname(fileURLToPath(import.meta.url));", OWN_PATH, "CONTROL: its folder is not");
  const modules = sources().filter((path) => path.endsWith("-program.ts"));
  assert.ok(modules.length > 0, "the modules were listed");
  assert.deepEqual(modules.filter((path) => OWN_PATH.test(read(path))), []);
});
