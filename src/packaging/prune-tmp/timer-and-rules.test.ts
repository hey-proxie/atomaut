// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneTmp` here is handed a fake `run` and `--fixtures-only` never reads the pull request list; the one `gh`-reaching family (review leftovers) is not run, and nothing imported reaches the real `gh`
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- `installTmpfiles` and `toolForm` never run `git`; the orphan check that does (`orphanOrigin`) is not imported here
/**
 * a11ign/a11ign#3849: the timer's families and report, the shipped service's directives, `host:install`'s copy of the tmpfiles rule, and the
 * user tmpfiles rule read from the shipped file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOST, CLI, SHIPPED, HOUR_MS, fresh, noPause, run, fixture, leftover, cliFamilies, formatDryRunReport, installTmpfiles, toolForm } from "./janitor-fixture.ts";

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

test("A11-348: the report tallies thousands of young aged entries by reason instead of printing each", () => {
  const root = fresh("aged-tally");
  for (let i = 0; i < 25; i += 1) leftover(root, `fresh-${i}.log`, { hoursOld: 1 });
  const report = formatDryRunReport(run(root, { families: ["aged"], dryRun: true }));
  assert.equal(report.split("\n").filter((line) => line.includes("[aged]") && !line.includes("...and")).length, 10);
  assert.match(report, /\.\.\.and 15 more \[aged\] -- written less than 24\.0h ago, so a run may still be using it/);
});

const shipped = (name: string): string => readFileSync(join(SHIPPED, name), "utf8");
const directives = (text: string): string => text.split("\n").filter((line) => !line.startsWith("#")).join("\n");

test("#3849: the service runs niced and at the idle IO class, with the --timer apply, and cannot outlive its timer's interval", () => {
  const service = directives(shipped("tmp-prune.service.in"));
  assert.match(service, /^Nice=19$/m, "nice -n 19");
  assert.match(service, /^IOSchedulingClass=idle$/m, "ionice -c3 is the idle class");
  assert.match(service, /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/prune-tmp\.ts --apply --timer$/m);
  const timer = directives(shipped("tmp-prune.timer.in"));
  assert.match(timer, /^OnUnitInactiveSec=1min$/m);
  const timeout = Number(/^TimeoutStartSec=(\d+)$/m.exec(service)?.[1]);
  assert.ok(timeout > 0 && timeout < 60, "a stuck run must be ended before the next one would start");
});

test("#3849: installed as the tool, the janitor runs prune-tmp.ts from the tool, niced, and told where the host's declaration is", () => {
  const rendered = shipped("tmp-prune.service.in")
    .replaceAll("@@checkout@@", "/p").replaceAll("@@binDir@@", "/b").replaceAll("@@home@@", "/h").replaceAll("@@workersDir@@", "/w");
  assert.match(rendered, /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/prune-tmp\.ts --apply --timer$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  const installed = toolForm("tmp-prune.service.in", rendered, { tool: "/tool", checkout: "/project", beforeTicks: [] });
  assert.match(installed, /^WorkingDirectory=\/tool$/m);
  assert.match(installed, /^Environment=ATOMAUT_HOST=\/project\/\.agent-org\/host\.json$/m);
  assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/prune-tmp\.ts --apply --timer$/m);
  assert.match(installed, /^Nice=19$/m);
});

test("#3849: host:install copies the shipped tmpfiles rule verbatim into the user's rule directory, and installs nothing when none ships", () => {
  const tmpfilesDirectory = join(fresh("rules"), "user-tmpfiles.d");
  const out: string[] = [];
  const written = installTmpfiles({ tmpfilesDir: tmpfilesDirectory, out: (line: string) => { out.push(line); } });
  assert.deepEqual(written, ["a11ign-tmp.conf"]);
  assert.equal(readFileSync(join(tmpfilesDirectory, "a11ign-tmp.conf"), "utf8"), shipped("a11ign-tmp.tmpfiles.conf.in"), "the installed bytes are the shipped bytes");
  assert.match(out.join(""), /installed a11ign-tmp\.conf/);
  const none = join(fresh("none"), "user-tmpfiles.d");
  assert.deepEqual(installTmpfiles({ shippedDir: fresh("noshipped"), tmpfilesDir: none, out: noPause }), []);
  assert.equal(existsSync(none), false);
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

