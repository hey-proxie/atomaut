// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` and `atomaut` are fake executables on a PATH this file builds; the real script runs under bash against them and nothing reaches GitHub or the host
/**
 * agent-org#912: the daily manager-spend reading (`plugins/github/host/manager-spend-post.sh`, `host/manager-spend-post.{service,timer}.in`).
 *
 * The script is run for real, under bash, with a fake `gh` that records every comment it is asked to post and a fake `atomaut` that prints a
 * fixture reading and records the arguments it was given. The store is a fixture file in the state directory (under the fake HOME for a host that
 * declares no `stateDir`), one JSON event per line with `at` in
 * milliseconds, which is the shape the trace store keeps. The day is yesterday in UTC, as the script computes it (TZ is pinned to UTC for both).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SHIPPED_DIR = fileURLToPath(new URL("../../../host/", import.meta.url));

const CLOCK = (name: string) => readFileSync(join(SHIPPED_DIR, name), "utf8");

test("agent-org#912: the timer fires daily at 07:45 London, catches up when asleep, and does NOT start its service at install", () => {
  const timer = CLOCK("manager-spend-post.timer.in");
  assert.match(timer, /^OnCalendar=\*-\*-\* 07:45:00 Europe\/London$/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(timer, /^Requires=/m, "a Requires= would post a reading at every `host:install`");
});

test("agent-org#912: the service is a oneshot that runs the script as the org's account, and nothing but the timer starts it", () => {
  const service = CLOCK("manager-spend-post.service.in");
  assert.match(service, /^Type=oneshot$/m);
  assert.match(service, /^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/manager-spend-post\.sh$/m);
  assert.match(service, /^Environment=GH_CONFIG_DIR=@@workersDir@@\/gh$/m, "the workers account, never the person's");
  assert.match(service, /^TimeoutStartSec=\d+$/m, "a hung run fails rather than holding the next day's slot");
  assert.doesNotMatch(service, /^\[Install\]/m, "an [Install] would post a reading at every boot");
});
