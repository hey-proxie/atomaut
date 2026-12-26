// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- each host is a temporary home of real files, and the service manager is answered in this process; no token, key or GitHub call is made
/**
 * HEY-280: what an update of a host with old-named units leaves behind. The program's own `main` runs here and starts nothing
 * (`update-cut-short-in-process.test.support.ts`); the runs that have to be a process, the one in its own unit and the killed ones, are in `update-from-own-unit.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { byText } from "../../lib/text/by-text.ts";
import { cutShortHost, LEFT_AT, oldNamedHost, SHIPPED_OLD_COMMAND } from "./update-cut-short-fixture.ts";
import { assertFinished, migrateHere, ON_SYSTEMD, RENAMED } from "./update-cut-short-in-process.test.support.ts";

test("HEY-280: from the state of 2026-12-19, one run leaves only new units, with the timers running", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  assertFinished(await migrateHere(host));
  assert.deepEqual(host.unitFiles(), [...RENAMED, "atomaut-terminal.service"].toSorted(byText));
  assert.deepEqual(host.activeUnits().filter((unit) => unit.endsWith(".timer")), ["atomaut-auto-update.timer", "atomaut-watchdog.timer"]);
});

test("HEY-280: from the state of 2026-12-19, the host file names no old path, look-alikes stay, and the old launcher is gone", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  assertFinished(await migrateHere(host));
  const home = host.at(".atomaut");
  assert.deepEqual(host.hostFile(), {
    clones: { atomaut: "/srv/repos/atomaut" },
    tickets: { herdrSession: "hey-280-fixture", brief: join(home, "worker-notes.md"), review: join(home, "review-notes.md") },
    projects: [{ id: "atomaut", settings: join(home, "projects", "atomaut") }],
    tool: join(home, "tool", "current"),
    notes: { ownFolder: "/srv/repos/atomaut/.agent-org/project.json", lookAlike: `${host.at(".agent-orgs")}/host.json` },
    formatVersion: 3,
  });
  assert.equal(existsSync(host.at(".local", "bin", "agent-org")), false);
  assert.equal(host.read(".atomaut/host-file").trim(), join(home, "host.json"));
});

test("HEY-280: on a jump from before the renames, the instance starts on the moved queue and herdr keeps its live run", ON_SYSTEMD, async () => {
  const host = oldNamedHost();
  host.queueWith({ phase: "running" });
  const ran = await migrateHere(host, { ATOMAUT_HOME: undefined, ATOMAUT_HOST: undefined, AGENT_ORG_HOST: host.at(".agent-org", "host.json") });
  assertFinished(ran);
  assert.equal(host.read("stand-in/queue-at-start").trim(), "found");
  assert.equal(host.isLink(".local/state/atomaut"), false, "the folder itself moved");
  assert.equal(host.calls().includes("--user stop agent-org-herdr.service"), false);
  assert.match(ran.stderr, /the herdr unit keeps its old name while 1 run is live/);
  assert.ok(host.unitFiles().includes("agent-org-herdr.service"));
  assert.equal(host.unitFiles().includes("atomaut-herdr.service"), false, "the instance `Wants=` it, so its next restart would start a second server");
  assert.match(host.read(".config/systemd/user/atomaut-instance.service"), new RegExp(`ATOMAUT_HOST=${host.at(".atomaut", "host.json")}"`));
});

test("HEY-280: a herdr whose old unit is stopped, with no server outside it, is renamed whatever runs are live", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  host.put(".config/systemd/user/agent-org-herdr.service", "[Service]\n");
  host.queueWith({ phase: "running" });
  assertFinished(await migrateHere(host));
  assert.equal(host.unitFiles().includes("agent-org-herdr.service"), false);
});

test("HEY-280: the old launcher stays while a run is pinned to a release that shipped it, and goes with the next update after", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  host.queueWith({ phase: "needs-human", workspace: "w1", toolRoot: host.at(".agent-org", "tool", "versions", SHIPPED_OLD_COMMAND) });
  assertFinished(await migrateHere(host));
  assert.ok(existsSync(host.at(".local", "bin", "agent-org")));
  host.queueWith({ phase: "needs-human", workspace: "w1", toolRoot: host.at(".agent-org", "tool", "versions", LEFT_AT) });
  assertFinished(await migrateHere(host));
  assert.equal(existsSync(host.at(".local", "bin", "agent-org")), false);
});

test("HEY-280: what the running update writes to the old home lands in the new one, and the next update has nothing to say", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  assertFinished(await migrateHere(host));
  host.put(".agent-org/update-status.json", "{\"installed\":\"v0.427.3\"}");
  assert.equal(host.read(".atomaut/update-status.json"), "{\"installed\":\"v0.427.3\"}");
  const next = await migrateHere(host);
  assertFinished(next);
  assert.deepEqual([next.stdout, next.stderr], ["", ""]);
});
