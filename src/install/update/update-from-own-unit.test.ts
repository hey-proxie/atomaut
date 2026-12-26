// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- each host is a temporary home of real files, and the service manager is a stand-in script in it; no token, key or GitHub call is made
/** HEY-280: an update started from its own unit renames that unit and lives, and one that was killed on the way is finished by the next. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { byText } from "../../lib/text/by-text.ts";
import { cutShortHost, LEFT_AT, oldNamedHost, SHIPPED_OLD_COMMAND, type OldHost } from "./update-cut-short-fixture.ts";
import type { Ran } from "./update-cut-short-fixture.types.ts";

const ON_SYSTEMD = { skip: process.platform !== "linux" };
const RENAMED = ["atomaut-auto-update.service", "atomaut-auto-update.timer", "atomaut-herdr.service", "atomaut-instance.service", "atomaut-ui.service", "atomaut-watchdog.service", "atomaut-watchdog.timer"];

const assertFinished = (ran: Ran) => assert.deepEqual([ran.code, ran.signal], [0, null], ran.stderr);

/** What a run leaves on `host`, with what differs between two hosts (the home's path, a time in a name) taken out. */
function leftOn(host: OldHost) {
  const units = Object.fromEntries(host.unitFiles().map((name) => [name, host.read(join(".config", "systemd", "user", name)).replaceAll(host.home, "HOME")]));
  const folders = [".", ".local/state", ".cache", ".local/bin"].flatMap((directory) => readdirSync(host.at(directory)).filter((name) => name !== "stand-in").map((name) => `${join(directory, name)}${host.isLink(join(directory, name))} ? " (link)" : ""}`));
  return { units, folders: folders.toSorted(byText), active: host.activeUnits(), hostFile: host.read(".atomaut/host.json").replaceAll(host.home, "HOME") };
}

test("HEY-280: an update that runs in agent-org-auto-update.service renames that unit and is not ended by it", ON_SYSTEMD, async () => {
  const host = oldNamedHost();
  const ran = await host.migrate();
  assertFinished(ran);
  assert.equal(ran.stderr, "");
  assert.deepEqual(host.unitFiles(), RENAMED);
  assert.ok(["atomaut-auto-update.timer", "atomaut-watchdog.timer"].every((timer) => host.activeUnits().includes(timer)), host.activeUnits().join(" "));
  assert.equal(host.calls().includes("--user stop agent-org-auto-update.service"), false);
  assert.ok(host.calls().indexOf("--user stop agent-org-auto-update.timer") > host.calls().indexOf("--user restart atomaut-auto-update.timer"), "the old timer stops once the new one runs");
});

test("HEY-280: from the state of 2026-12-19, one run leaves only new units, with the timers running", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  assertFinished(await host.migrate());
  assert.deepEqual(host.unitFiles(), [...RENAMED, "atomaut-terminal.service"].toSorted(byText));
  assert.deepEqual(host.activeUnits().filter((unit) => unit.endsWith(".timer")), ["atomaut-auto-update.timer", "atomaut-watchdog.timer"]);
});

test("HEY-280: from the state of 2026-12-19, the host file names no old path, look-alikes stay, and the old launcher is gone", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  assertFinished(await host.migrate());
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

test("HEY-280: a run killed after any call to the service manager is finished by the next, always in the same state", { ...ON_SYSTEMD, timeout: 120_000 }, async () => {
  const whole = oldNamedHost();
  assertFinished(await whole.migrate());
  const wanted = leftOn(whole);
  const cuts = whole.calls().map((_call, index) => index + 1);
  assert.ok(cuts.length > 20, `${cuts.length} calls`);
  const cutThenFinish = async (calls: number) => {
    const host = oldNamedHost();
    host.cutAfter(calls);
    const cut = await host.migrate();
    assert.equal(cut.signal, "SIGKILL", `call ${calls} cuts it`);
    host.cutAfter(null);
    assertFinished(await host.migrate());
    assert.deepEqual(leftOn(host), wanted, `cut after call ${calls}: ${whole.calls()[calls - 1]}`);
  };
  const lanes = [0, 1, 2, 3].map(async (lane) => {
    const mine = cuts.filter((cut) => cut % 4 === lane);
    for (const calls of mine) await cutThenFinish(calls);
  });
  await Promise.all(lanes);
});

test("HEY-280: on a jump from before the renames, the instance starts on the moved queue and herdr keeps its live run", ON_SYSTEMD, async () => {
  const host = oldNamedHost();
  host.queueWith({ phase: "running" });
  const ran = await host.migrate({ ATOMAUT_HOME: undefined, ATOMAUT_HOST: undefined, AGENT_ORG_HOST: host.at(".agent-org", "host.json") });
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
  assertFinished(await host.migrate());
  assert.equal(host.unitFiles().includes("agent-org-herdr.service"), false);
});

test("HEY-280: the old launcher stays while a run is pinned to a release that shipped it, and goes with the next update after", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  host.queueWith({ phase: "needs-human", workspace: "w1", toolRoot: host.at(".agent-org", "tool", "versions", SHIPPED_OLD_COMMAND) });
  assertFinished(await host.migrate());
  assert.ok(existsSync(host.at(".local", "bin", "agent-org")));
  host.queueWith({ phase: "needs-human", workspace: "w1", toolRoot: host.at(".agent-org", "tool", "versions", LEFT_AT) });
  assertFinished(await host.migrate());
  assert.equal(existsSync(host.at(".local", "bin", "agent-org")), false);
});

test("HEY-280: what the running update writes to the old home lands in the new one, and the next update has nothing to say", ON_SYSTEMD, async () => {
  const host = cutShortHost();
  assertFinished(await host.migrate());
  host.put(".agent-org/update-status.json", "{\"installed\":\"v0.427.3\"}");
  assert.equal(host.read(".atomaut/update-status.json"), "{\"installed\":\"v0.427.3\"}");
  const next = await host.migrate();
  assertFinished(next);
  assert.deepEqual([next.stdout, next.stderr], ["", ""]);
});
