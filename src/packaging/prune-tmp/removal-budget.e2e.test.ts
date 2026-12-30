/**
 * a11ign/a11ign#3849: removal is budgeted and resumable: a pause after every removal, a tree taken from its leaves over several runs, a run
 * killed mid-tree finished by the next, and the CLI's dry run and `--apply`.
 */
import { CLI, fixture, fresh, HOST } from "./janitor-fixture.ts";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "../../prune-tmp/prune-tmp-program.ts";

test("#3849: the CLI over a fixture root, dry by default and removing under --apply", async () => {
  const root = fresh("cli");
  const directory = fixture(root, "watch-cli-cli1", { hoursOld: 6 });
  const environment = { ...process.env, ATOMAUT_HOST: HOST };
  const listed = await inProcess(asProgram(pathToFileURL(CLI), [`--tmp=${root}`, "--fixtures-only"], () => main()), { ATOMAUT_HOST: HOST });
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /WOULD REMOVE 1 of 1/);
  assert.ok(existsSync(directory));
  const applied = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--fixtures-only", "--apply"], { encoding: "utf8", env: environment });
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /removed 1 of 1/);
  assert.equal(existsSync(directory), false);
});
