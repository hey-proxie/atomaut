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
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fresh, noPause, run, leftover, formatDryRunReport, installTmpfiles, toolForm } from "./janitor-fixture.ts";
import { shipped, directives } from "./timer-and-rules.test.support.ts";

test("A11-348: the report tallies thousands of young aged entries by reason instead of printing each", () => {
  const root = fresh("aged-tally");
  for (let i = 0; i < 25; i += 1) leftover(root, `fresh-${i}.log`, { hoursOld: 1 });
  const report = formatDryRunReport(run(root, { families: ["aged"], dryRun: true }));
  assert.equal(report.split("\n").filter((line) => line.includes("[aged]") && !line.includes("...and")).length, 10);
  assert.match(report, /\.\.\.and 15 more \[aged\] -- written less than 24\.0h ago, so a run may still be using it/);
});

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
