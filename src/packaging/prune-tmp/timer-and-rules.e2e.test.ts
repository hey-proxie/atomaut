// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneTmp` here is handed a fake `run` and `--fixtures-only` never reads the pull request list; the one `gh`-reaching family (review leftovers) is not run, and nothing imported reaches the real `gh`
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- `installTmpfiles` and `toolForm` never run `git`; the orphan check that does (`orphanOrigin`) is not imported here
/**
 * a11ign/a11ign#3849: the janitor's `--timer` run as a program, and the shipped tmpfiles rule run by `systemd-tmpfiles`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOST, CLI, HOUR_MS, fresh, fixture, leftover, cliFamilies } from "./janitor-fixture.ts";
import { shipped, directives } from "./timer-and-rules.test.support.ts";

test("A11-348: --timer is the fixtures, the unfinished trees and the aged entries, and no other family", () => {
  assert.deepEqual(cliFamilies(["--apply", "--timer"]), ["fixture", "doomed", "aged"]);
  assert.deepEqual(cliFamilies(["--apply", "--fixtures-only"]), ["fixture", "doomed"]);
  assert.equal(cliFamilies(["--apply"]), undefined);
  const root = fresh("timer");
  const review = fixture(root, "rv-2049-leftover", { hoursOld: 99 });
  const old = leftover(root, "agr.log", { hoursOld: 99 });
  const timer = (...flags: string[]) => {
    const result = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--timer", ...flags], { encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: HOST } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const listed = timer();
  assert.match(listed, /WOULD REMOVE 1 of 1/);
  assert.match(listed, new RegExp(String.raw`${old}  \[aged\] -- the agent user's own, and no process holds it, and nothing has written here for \d+\.\dh`));
  assert.ok(existsSync(old), "a dry run removes nothing");
  timer("--apply");
  assert.equal(existsSync(old), false);
  assert.ok(existsSync(review), "the review family still waits for its announced cycle");
});

const haveTmpfiles = spawnSync("systemd-tmpfiles", ["--version"], { encoding: "utf8" }).status === 0;

test("#3849: the user tmpfiles rule ages `run-*` out after a day and leaves a young one, read from the SHIPPED file", { skip: haveTmpfiles ? false : "systemd-tmpfiles is not installed here, so the rule cannot be run" }, () => {
  const rule = directives(shipped("a11ign-tmp.tmpfiles.conf.in"));
  assert.match(rule, /^e %h\/\.cache\/atomaut\/tmp - - - mM:1d$/m, "the rule names the private tmp root and a one-day age");
  const home = fresh("home");
  const root = join(home, ".cache", "atomaut", "tmp");
  const old = join(root, "run-old"), young = join(root, "run-new");
  for (const directory of [old, young]) {
    mkdirSync(join(directory, "file-0"), { recursive: true });
    writeFileSync(join(directory, "file-0", "t.test.ts"), "x");
  }
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * HOUR_MS);
  for (const path of [old, join(old, "file-0"), join(old, "file-0", "t.test.ts")]) utimesSync(path, threeDaysAgo, threeDaysAgo);
  const config = join(fresh("conf"), "a11ign-tmp.conf");
  writeFileSync(config, rule.replaceAll("%h", () => home));
  const clean = () => spawnSync("systemd-tmpfiles", ["--user", "--clean", config], { encoding: "utf8" });
  const result = clean();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(old), false, "the old run is gone, directories and all, in ONE pass");
  assert.ok(existsSync(join(young, "file-0", "t.test.ts")), "the new run is untouched");
});
