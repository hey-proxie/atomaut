/**
 * Nothing that ships imports the merge batching work (HEY-643): an installation with nothing new configured behaves as before, and no batch can reach the live queue.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SEARCHED = ["src", "plugins", "host", "scripts"];
const OWN = [join("src", "merge-batch"), join("scripts", "trials", "merge-batch.ts")];
const IMPORTS_IT = /(?:from|import)\s*\(?\s*["'][^"']*merge-batch/;

const sources = (): string[] => SEARCHED.flatMap((folder) => readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !file.includes("node_modules"))
  .map((file) => join(folder, file)))
  .filter((file) => OWN.every((own) => !file.startsWith(own)));

test("nothing outside the merge batching work imports it", () => {
  const files = sources();
  assert.ok(files.includes(join("src", "ticket-mode", "retro-figures", "day-cache.ts")), "the walk reads the board's own sources");
  assert.deepEqual(files.filter((file) => IMPORTS_IT.test(readFileSync(join(ROOT, file), "utf8"))), []);
});

test("the rule finds an import of it, however it is written", () => {
  assert.match('import "../merge-batch/measure.ts";', IMPORTS_IT);
  assert.match('import { entry } from "../merge-batch/program.ts";', IMPORTS_IT);
  assert.match('await import("../../merge-batch/measure.ts")', IMPORTS_IT);
});
