/** HEY-439: what a killed run left is removed at the next start, and a living run's is kept */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeRunDirectory, noteScope, removeStale } from "./copies.ts";

test("HEY-439: a dead owner's copies are removed and its scopes ended; a living owner's are kept, as is any other directory", async () => {
  const under = mkdtempSync(join(tmpdir(), "copies-"));
  const alive = await makeRunDirectory(under);
  const dead = join(under, "atomaut-break-check-999999999-5-abc");
  const reused = join(under, `atomaut-break-check-${process.pid}-1-abc`);
  const other = join(under, "something-else");
  for (const directory of [dead, reused, other]) mkdirSync(directory);
  await noteScope(dead, "left.scope");
  const ended: string[] = [];
  const control = { systemctl: async (commandArguments: readonly string[]) => {
    ended.push(commandArguments.at(-1)!);
    return "";
  } };
  await removeStale(control, under);
  assert.deepEqual([alive, dead, reused, other].map((directory) => existsSync(directory)), [true, false, false, true]);
  assert.deepEqual(ended, ["left.scope"]);
  rmSync(under, { recursive: true, force: true });
});
