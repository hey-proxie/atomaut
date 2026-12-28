/**
 * HEY-478: the shipped rule run by `systemd-tmpfiles` over a temporary home.
 */
import { fresh, HOUR_MS } from "./janitor-fixture.ts";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { Age } from "./temporary-ageout.e2e.test.types.ts";
import { directives, shipped } from "./timer-and-rules.test.support.ts";

const haveTmpfiles = spawnSync("systemd-tmpfiles", ["--version"], { encoding: "utf8" }).status === 0;

/**
 * A folder holding one file.
 * @param root the directory the folder is made in
 * @param name the folder's name
 * @param age how far back it was last written
 * @param age.old sets what the folder holds three days back
 * @param age.freshTop leaves the folder itself new
 */
function runFolder(root: string, name: string, { old, freshTop = false }: Age) {
  const top = join(root, name);
  const inner = join(top, "inner");
  const file = join(inner, "note");
  mkdirSync(inner, { recursive: true });
  writeFileSync(file, "x");
  const threeDaysAgo = new Date(Date.now() - 72 * HOUR_MS);
  const aged = freshTop ? [file, inner] : [file, inner, top];
  if (old) for (const path of aged) utimesSync(path, threeDaysAgo, threeDaysAgo);
  return { top, file };
}

test("HEY-478: a live run's old files are kept, and a killed test run's folder goes", { skip: haveTmpfiles ? false : "systemd-tmpfiles is not installed here, so the rule cannot be run" }, () => {
  const home = fresh("home");
  const root = join(home, ".cache", "atomaut", "tmp");
  const session = runFolder(root, "run-t-HEY-424", { old: true, freshTop: true });
  const oldSession = runFolder(root, "run-t-reviewer-1", { old: true });
  const killed = runFolder(root, "run-20261220T000000-1-ab", { old: true });
  const spawns = runFolder(root, "run-20261220T000000-1-ab.spawns", { old: true });
  const young = runFolder(root, "run-20261227T000000-2-cd", { old: false });
  const config = join(fresh("conf"), "a11ign-tmp.conf");
  writeFileSync(config, directives(shipped("a11ign-tmp.tmpfiles.conf.in")).replaceAll("%h", () => home));
  const result = spawnSync("systemd-tmpfiles", ["--user", "--clean", config], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual([session, oldSession, young].map(({ file }) => existsSync(file)), [true, true, true], "both sessions, whatever their age, and the young test run");
  assert.deepEqual([killed, spawns].map(({ top }) => existsSync(top)), [false, false], "the killed test run's folder and its sibling");
});
