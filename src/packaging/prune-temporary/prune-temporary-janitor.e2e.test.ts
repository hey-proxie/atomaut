/**
 * a11ign/a11ign#3849: the janitor's families, the fixtures a process holds or a test is still using, and the removal budget of a run, as the
 * tests of the tool read them. The shared fixtures live in packaging/prune-tmp/janitor-fixture.ts; the aged family, the timer and the rules are split
 * out beside it.
 */
import { CLI, fixture, fresh, HOST } from "../prune-tmp/janitor-fixture.ts";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

test("#3868: the CLI prints the count on its first line", () => {
  const root = fresh("cli-count");
  fixture(root, "watch-cli-cnt1", { hoursOld: 6 });
  mkdirSync(join(root, "other"));
  const environment = { ...process.env, ATOMAUT_HOST: HOST };
  const listed = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--fixtures-only"], { encoding: "utf8", env: environment });
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.split("\n", 1)[0], "tmp-entries: 2");
});
