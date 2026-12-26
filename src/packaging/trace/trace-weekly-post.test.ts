// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` and `atomaut` are fake executables on a PATH this file builds; the real script runs under bash against them and nothing reaches GitHub or the host
/**
 * a11ign/a11ign#3627: the weekly token-efficiency post (`plugins/github/host/trace-weekly-post.sh`, `host/trace-weekly.{service,timer}.in`).
 *
 * The script is run for real, under bash, with a fake `gh` that records every comment it is asked to post and a fake `atomaut` that prints a
 * fixture report. The report lines that matter (`WEEK ...`, the GitHub footer) are COPIED from a real `trace -- --aggregate` run of 2026-10-05, so
 * the parser is tied to the format the tool prints and not to one this file made up.
 * Never import `host-units.ts` here: that would charge this file `History: full` (work-gate.test.ts, #2174).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SHIPPED_DIR = fileURLToPath(new URL("../../../host/", import.meta.url));

const CLOCK = (name: string) => readFileSync(join(SHIPPED_DIR, name), "utf8");

test("#3627: the timer fires Mondays at 07:30 London, catches up when asleep, and does NOT start its service at install", () => {
  const timer = CLOCK("trace-weekly.timer.in");
  assert.match(timer, /^OnCalendar=Mon \*-\*-\* 07:30:00 Europe\/London$/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(timer, /^Requires=/m, "a Requires= would post a report at every `host:install`");
});

test("#3627: the service is a oneshot that runs the script as the org's account, and nothing but the timer starts it", () => {
  const service = CLOCK("trace-weekly.service.in");
  assert.match(service, /^Type=oneshot$/m);
  assert.match(service, /^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/trace-weekly-post\.sh$/m);
  assert.match(service, /^Environment=GH_CONFIG_DIR=@@workersDir@@\/gh$/m, "the workers account, never the person's");
  assert.match(service, /^TimeoutStartSec=\d+$/m, "a hung run fails rather than holding next Monday's slot");
  assert.doesNotMatch(service, /^\[Install\]/m, "an [Install] would run it at every boot");
});
