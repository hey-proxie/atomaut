/**
 * The forms of a synchronous call the board's guard counts (HEY-490). They are in a file of their own because they name `node:child_process`: in a file that does, the spawn census (`src/packaging/git-spawn/spawn-census.ts`) reads every spawn-shaped text
 * as a spawn, the listed calls of `board-thread-sync-guard.test.ts` among them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { synchronousCalls } from "./synchronous-calls.test.support.ts";

/** Each way a synchronous call is written, with how many it is. */
const COUNTED: Readonly<Record<string, readonly [string, number]>> = {
  "a named import and two calls": ['import { existsSync } from "node:fs";\nexistsSync("a");\nexistsSync("b");\n', 2],
  "a renamed one": ['import { spawnSync as run } from "child_process";\nrun("ls");\n', 1],
  "one put in an object": ['import { readFileSync } from "node:fs";\nexport const deps = { readFileSync };\n', 1],
  "a call through the default import": ['import fs from "node:fs";\nfs.statSync("a");\n', 1],
  "a call through a namespace": ['import * as cp from "node:child_process";\ncp.execSync("ls");\n', 1],
  "a required module": ['const fs = require("fs");\nfs.rmSync("a");\n', 1],
  "a name taken from an awaited import": ['const { rmSync: remove } = await import("node:fs");\nremove("a");\n', 1],
  "a call on the import itself": ['(await import("node:fs")).rmSync("a");\n', 1],
  "a re-export": ['export { readFileSync, promises } from "node:fs";\n', 1],
  "a database opened and read": ['import { DatabaseSync } from "node:sqlite";\nconst database = new DatabaseSync("a");\ndatabase.exec("BEGIN");\ndatabase.prepare("SELECT 1").get();\n', 3],
  "the trace index's statement and a held database": ['view.statement("SELECT 1").get();\nindex.db.exec("DELETE");\nthis.#db.exec(SCHEMA);\n', 3],
  "calls through an injected fs": ['export const added = (fs: LinkFs) => { fs.readdirSync("/"); fs.rmSync("/x"); };\n', 2],
  "names taken from an injected fs": ['export const added = ({ readdirSync, rmSync: remove }: LinkFs) => { readdirSync("/"); remove("/x"); };\n', 2],
  "a directory stream's reads": ['stream.readSync();\nstream.closeSync();\n', 2],
  "a defaulted seam and each call through it": ['import { execFileSync } from "node:child_process";\nexport const go = (run = execFileSync) => { run("a"); run("b"); };\n', 3],
  "a destructured default and its call": ['import { readFileSync } from "node:fs";\nexport const go = ({ read = readFileSync }) => read("a");\n', 2],
  "a defaulted seam taken from the module": ['import * as cp from "node:child_process";\nexport const go = (run = cp.execFileSync) => run("a");\n', 2],
  "an import passed on by the module": ['import { readFileSync } from "node:fs";\nexport { readFileSync };\n', 1],
  "a renamed re-export beside a type": ['export { type rmSync, readFileSync as read } from "node:fs";\n', 1],
  "a database closed": ['database.close();\nthis.#db.close();\n', 2],
  "a plugin's synchronous program runner": ['export const who = (dependencies) => dependencies.exec("which", ["gh"]);\n', 1],
};

/** What holds no thread, or is no call at all. */
const NOT_COUNTED: Readonly<Record<string, string>> = {
  "the asynchronous forms": 'import { readFile } from "node:fs/promises";\nimport { execFile } from "node:child_process";\nimport { promises } from "node:fs";\nawait readFile("a");\nexecFile("ls");\npromises.stat("a");\n',
  "a comment and a string": '// readFileSync("a")\nimport { readFileSync } from "node:fs";\n/** readFileSync("b") */\nexport const name = "readFileSync";\n',
  "a type": 'import { readFileSync, type StatSyncOptions } from "node:fs";\nimport type { DatabaseSync } from "node:sqlite";\nexport type Read = typeof readFileSync;\n',
  "a property named for one": 'export const other = { readFileSync: 1 };\n',
  "a prepare that is given no SQL, and another thing closed": 'await ports.prepare();\nserver.close();\n',
  "a regular expression's exec": 'export const match = (text) => [/a/.exec(text), PATTERN.exec(text)];\n',
  "a type's members": 'export interface Seams { readFileSync(): void }\nexport type Other = { rmSync(): void };\n',
  "a string that names one, as a default": 'export const named = ({ name = "readFileSync" }) => name;\n',
  "declarations that only carry the name": 'class Fake { readFileSync() {} rmSync = 1 }\nfunction existsSync() {}\nconst statSync = 1;\n',
  "exports that pass on no call by name": 'export * from "node:fs";\nexport * as disk from "node:fs";\nexport type { rmSync } from "node:fs";\n',
  "another module's Sync": 'import { gzipSync } from "node:zlib";\ngzipSync("a");\n',
};

test("each form of a synchronous call is counted, and nothing else", () => {
  for (const [form, [text, count]] of Object.entries(COUNTED)) assert.equal(synchronousCalls("a.ts", text), count, form);
  for (const [form, text] of Object.entries(NOT_COUNTED)) assert.equal(synchronousCalls("a.ts", text), 0, form);
});
