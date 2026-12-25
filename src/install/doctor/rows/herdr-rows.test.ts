/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { byName, dependencies, integrationsSaying, web, newestSeen } from "../fake-machine-fixture.ts";
import { diagnose } from "../diagnose.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { HerdrStatusFile } from "../../herdr-upkeep.ts";
import { report } from "../report.ts";
import { releaseLink } from "../../terminal-holder/terminal-release-fixture.ts";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

const MOVE = "run `atomaut start herdr --move` at a quiet moment: it stops the server that runs outside the unit and starts the unit (every pane restarts once)";
const scopeOf = async (over: Partial<DoctorDependencies>) => {
  const checks = await checksOf(over);
  return checks["herdr scope"];
};

test("A11-169: herdr scope passes for a server in atomaut-herdr.service, and fails inside the instance's cgroup and in the old transient scope, each with the --move command", async () => {
  const unit = await scopeOf({});
  assert.equal(unit.ok, true);
  assert.equal(unit.detail, "the herdr server for session tickets is in atomaut-herdr.service (/user.slice/atomaut-herdr.service), so a restart of the instance, the ui or the terminal never reaches it");
  const inside = await scopeOf({ herdrPlace: () => ({ kind: "instance", where: "/user.slice/atomaut-instance.service" }) });
  assert.equal(inside.ok, false);
  assert.equal(inside.detail, "the herdr server for session tickets is in the instance's cgroup (/user.slice/atomaut-instance.service), the same place as the instance: a restart of the instance interrupts every worker");
  assert.equal(inside.fix, MOVE);
  const scope = await scopeOf({ herdrPlace: () => ({ kind: "elsewhere", where: "/user.slice/agent-org-herdr-tickets.scope" }) });
  assert.equal(scope.ok, false, "the old transient scope survives a restart but is not the service");
  assert.match(scope.detail, /is in \/user\.slice\/agent-org-herdr-tickets\.scope, a scope the instance started/);
  assert.equal(scope.fix, MOVE);
  const unknown = await scopeOf({ herdrPlace: () => ({ kind: "unknown", why: "/proc/3655416/cgroup cannot be read" }) });
  assert.equal(unknown.ok, true);
  assert.match(unknown.detail, /could not be checked.*\/proc\/3655416\/cgroup cannot be read/);
});

test("A11-169: with no herdr server running, herdr scope passes while the herdr service is registered and fails, with its start command, when it is not", async () => {
  const none = await scopeOf({ herdrPlace: () => ({ kind: "none" }) });
  assert.equal(none.ok, true);
  const unregistered = await checksOf({ herdrPlace: () => ({ kind: "none" }), serviceState: (name) => (name === "herdr" ? "not-registered" : "running") });
  assert.equal(unregistered["herdr scope"].ok, false);
  assert.equal(unregistered["herdr scope"].fix, "run `atomaut start herdr`");
  assert.equal(unregistered["herdr service"].ok, false);
  assert.equal(unregistered["herdr service"].fix, "run `atomaut start herdr`");
});

test("A11-90: the herdr scope check is asked only when the instance is registered", async () => {
  const unregistered = await checksOf({ serviceState: (name) => (name === "instance" ? "not-registered" : "running"), herdrPlace: () => { throw new Error("not asked"); } });
  assert.equal(unregistered["herdr scope"], undefined);
});

const SEEN: HerdrStatusFile = { kind: "status", status: { checkedAt: "2026-10-24T09:50:00.000Z", herdr: { newest: "0.9.5" }, plugins: [{ repo: "devswha/herdr-web-ui", newest: "v0.4.13" }] } };
const herdrRows = async (over: Partial<DoctorDependencies>) => await checksOf(over);

const herdrRowsEntry = async (key: string, ...arguments_: Parameters<typeof herdrRows>) => {
  const rows = await herdrRows(...arguments_);
  return rows[key];
};

test("A11-184: doctor fails the claude integration when outdated and the codex integration when missing, each naming its install command; an opencode integration herdr does not list WARNS with the herdr upgrade as its fix, for a herdr build that predates OpenCode cannot be taught by the install; all three current pass", async () => {
  const broken = await herdrRows({ herdrIntegrations: integrationsSaying("claude: outdated (v8 < v10)\ncodex: not installed (/h/.codex/herdr-agent-state.sh)\n") });
  assert.deepEqual([broken["herdr claude integration"].ok, broken["herdr claude integration"].detail], [false, "outdated (v8 < v10)"]);
  assert.match(broken["herdr claude integration"].fix ?? "", /run `herdr integration install claude`/);
  assert.deepEqual([broken["herdr codex integration"].ok, broken["herdr codex integration"].detail], [false, "not installed"]);
  assert.match(broken["herdr codex integration"].fix ?? "", /run `herdr integration install codex`/);
  assert.deepEqual([broken["herdr opencode integration"].ok, broken["herdr opencode integration"].warning], [true, true]);
  assert.equal(broken["herdr opencode integration"].detail, "not listed by herdr: this herdr build predates the opencode integration, so no opencode worker can run on it");
  assert.equal(broken["herdr opencode integration"].fix, PINNED_STEP);
  assert.ok(!(broken["herdr opencode integration"].fix ?? "").includes("herdr integration install"), "the install command is not the fix for a herdr that does not know the name");
  const current = await herdrRows({});
  assert.deepEqual([current["herdr claude integration"].ok, current["herdr claude integration"].detail, current["herdr codex integration"].detail, current["herdr opencode integration"].detail], [true, "current (v10)", "current (v8)", "current (v13)"]);
  assert.equal(current["herdr claude integration"].warning, undefined);
});

test("A11-184: a herdr integration status that cannot be read is one failed row naming all three install commands", async () => {
  const rows = await herdrRows({ herdrIntegrations: () => ({ status: null, stdout: "", stderr: "spawn herdr ENOENT" }) });
  assert.equal(rows["herdr claude integration"], undefined);
  assert.equal(rows["herdr integrations"].ok, false);
  assert.equal(rows["herdr integrations"].detail, "`herdr integration status` cannot be read: spawn herdr ENOENT");
  assert.equal(rows["herdr integrations"].fix, "run `herdr integration install claude` and `herdr integration install codex` and `herdr integration install opencode`");
});

test("A11-184: with no herdr on PATH the herdr row fails and the integration, version and plugin rows are not asked", async () => {
  const rows = await herdrRows({ which: (name) => (name === "herdr" ? null : `/home/me/.local/bin/${name}`), herdrIntegrations: () => { throw new Error("not asked"); }, herdrPlugins: () => web(null) });
  assert.equal(rows.herdr.ok, false);
  assert.deepEqual(Object.keys(rows).filter((name) => name.startsWith("herdr ")).filter((name) => name !== "herdr service" && name !== "herdr scope"), []);
});

const LINUX_HAND = "mkdir -p ~/.local/bin && curl -fsSL https://github.com/herdrdev/herdr/releases/download/v0.9.3/herdr-linux-x86_64 -o ~/.local/bin/herdr.download && chmod +x ~/.local/bin/herdr.download && mv ~/.local/bin/herdr.download ~/.local/bin/herdr";
const PINNED_STEP = `at a quiet moment, with no live run on the board, run \`${LINUX_HAND}\`, then \`atomaut stop herdr\` and \`atomaut start herdr\`: every pane restarts once`;

test("A11-223: doctor reports herdr's version against the one this release pins: at the pin it is ok, and the newest release is told for information only", async () => {
  const checks = await diagnose(dependencies({ herdrStatus: () => SEEN }));
  const row = byName(checks)["herdr version"];
  assert.deepEqual([row.ok, row.warning, row.fix, row.detail], [true, undefined, null, "herdr 0.9.3, the version this release pins (herdr 0.9.5 is out; the pin moves with an atomaut release)"]);
  assert.ok(checks.every((check) => check.ok));
  const herdrVersionChecks = await checksOf({ herdrStatus: () => ({ kind: "absent" }) });
  const quiet = herdrVersionChecks["herdr version"];
  assert.deepEqual([quiet.ok, quiet.warning, quiet.detail], [true, undefined, "herdr 0.9.3, the version this release pins"]);
});

test("A11-223: a herdr newer or older than the pin is a warning with the pinned step, never `herdr update`, and the exit code is unchanged", async () => {
  for (const [printed, detail] of [["herdr 0.9.5", "herdr 0.9.5, this release pins 0.9.3"], ["herdr 0.9.1", "herdr 0.9.1, this release pins 0.9.3"]] as const) await assertPinWarning(printed, detail);
});

async function assertPinWarning(printed: string, detail: string): Promise<void> {
  const checks = await diagnose(dependencies({ herdrStatus: () => SEEN, herdrVersion: () => printed }));
  const row = byName(checks)["herdr version"];
  assert.deepEqual([row.ok, row.warning, row.detail], [true, true, detail]);
  assert.equal(row.fix, PINNED_STEP);
  assert.ok(!(row.fix ?? "").includes("herdr update"));
  assert.ok(checks.every((check) => check.ok), "nothing else fails, so doctor exits 0");
  assert.match(report(checks), new RegExp(`^WARN {2}herdr version: ${detail.replaceAll(".", String.raw`\.`)}\n {6}fix: at a quiet moment`, "m"));
}

test("A11-223: the pinned step names the build of the machine doctor runs on", async () => {
  const herdrVersionChecks = await checksOf({ herdrVersion: () => "herdr 0.9.5", platform: "darwin", arch: "arm64" });
  const mac = herdrVersionChecks["herdr version"];
  assert.match(mac.fix ?? "", /v0\.9\.3\/herdr-macos-aarch64 /);
});

test("A11-184: with no status file yet, or one that could not read the newest version, the plugins are ok and say the newest is not known, and herdr's own row does not depend on it", async () => {
  const absent = await herdrRows({ herdrPlugins: () => web(null) });
  assert.deepEqual([absent["herdr version"].ok, absent["herdr version"].warning], [true, undefined]);
  assert.deepEqual([absent["herdr plugin devswha/herdr-web-ui"].warning, absent["herdr plugin devswha/herdr-web-ui"].detail], [undefined, "at @35bf28fa; the newest release is not known until `atomaut update` has run"]);
  const why: HerdrStatusFile = { kind: "status", status: { checkedAt: "2026-10-24T09:50:00.000Z", herdr: { why: "herdr.dev answered 503" }, plugins: [{ repo: "devswha/herdr-web-ui", why: "devswha/herdr-web-ui has no release tag" }] } };
  const unread = await herdrRows({ herdrStatus: () => why, herdrPlugins: () => web(null) });
  assert.equal(unread["herdr version"].detail, "herdr 0.9.3, the version this release pins");
  assert.equal(unread["herdr version"].warning, undefined);
  assert.equal(unread["herdr plugin devswha/herdr-web-ui"].warning, undefined);
});

test("A11-223: doctor's herdr fix gives the command, not just 'install herdr': onboard, and the pinned hand command for this machine", async () => {
  const rows = await herdrRows({ which: (name) => (name === "herdr" ? null : `/home/me/.local/bin/${name}`) });
  assert.equal(rows.herdr.ok, false);
  assert.equal(rows.herdr.detail, "`herdr` is not on PATH");
  assert.equal(rows.herdr.fix, `run \`atomaut onboard\`, which installs herdr 0.9.3, or by hand: \`${LINUX_HAND}\``);
  const mac = await herdrRowsEntry("herdr", { which: (name) => (name === "herdr" ? null : `/home/me/.local/bin/${name}`), platform: "darwin", arch: "arm64" });
  assert.match(mac.fix ?? "", /v0\.9\.3\/herdr-macos-aarch64 -o ~\/\.local\/bin\/herdr\.download/);
});

test("A11-184: doctor warns when an installed herdr plugin is behind its newest release tag, with the command that moves it; at the newest tag it passes, and a plugin that is not installed has no row", async () => {
  const pinned = await herdrRowsEntry("herdr plugin devswha/herdr-web-ui", { herdrStatus: () => SEEN, herdrPlugins: () => web(null) });
  assert.deepEqual([pinned.ok, pinned.warning, pinned.detail], [true, true, "at @35bf28fa, the newest release is v0.4.13"]);
  assert.equal(pinned.fix, "run `atomaut update`, which moves it, or `herdr plugin install devswha/herdr-web-ui --ref v0.4.13 -y`");
  const older = await herdrRowsEntry("herdr plugin devswha/herdr-web-ui", { herdrStatus: () => SEEN, herdrPlugins: () => web("v0.4.12") });
  assert.deepEqual([older.warning, older.detail], [true, "at v0.4.12, the newest release is v0.4.13"]);
  const current = await herdrRowsEntry("herdr plugin devswha/herdr-web-ui", { herdrStatus: () => SEEN, herdrPlugins: () => web("v0.4.13") });
  assert.deepEqual([current.ok, current.warning, current.detail], [true, undefined, "at v0.4.13, which is the newest release"]);
  assert.equal(await herdrRowsEntry("herdr plugin devswha/herdr-web-ui", { herdrStatus: () => SEEN }), undefined, "no plugins.json lists it");
});

/**
 * herdr kept both entries when the web UI's manifest id changed at v0.4.16, so the old and the renamed copy can be listed together.
 * @param id the plugin id of the entry
 * @param ref the release ref the entry was installed at
 * @param at the install time in unix milliseconds
 */
const copy = (id: string, ref: string, at: number) => ({ plugin_id: id, plugin_root: `/h/p/${id}-1`, source: { kind: "github", owner: "devswha", repo: "herdr-web-ui", requested_ref: ref, resolved_commit: "35bf28fa1234567890", installed_unix_ms: at } });
const WEB = "herdr plugin devswha/herdr-web-ui";

test("A11-287: with the old and the renamed entry listed, doctor reads the newest one and is ok once it is at the newest release and the old one is gone", async () => {
  const renamed = JSON.stringify([copy("devswha.ovis", "v0.4.16", 2)]);
  const row = await herdrRowsEntry(WEB, { herdrStatus: () => newestSeen("v0.4.16"), herdrPlugins: () => renamed });
  assert.deepEqual([row.ok, row.warning, row.detail, row.fix], [true, undefined, "at v0.4.16, which is the newest release", null]);
  const both = JSON.stringify([copy("devswha.herdr-web-ui", "v0.4.13", 1), copy("devswha.ovis", "v0.4.16", 2)]);
  const behindRow = await herdrRowsEntry(WEB, { herdrStatus: () => newestSeen("v0.4.17"), herdrPlugins: () => both });
  assert.deepEqual([behindRow.warning, behindRow.detail], [true, "at v0.4.16, the newest release is v0.4.17"], "the old entry at v0.4.13 is not the one read");
});

test("A11-287: an older copy still listed beside the newest one is a warning naming the uninstall of each", async () => {
  const both = JSON.stringify([copy("devswha.herdr-web-ui", "v0.4.13", 1), copy("devswha.ovis", "v0.4.16", 2)]);
  const row = await herdrRowsEntry(WEB, { herdrStatus: () => newestSeen("v0.4.16"), herdrPlugins: () => both });
  assert.deepEqual([row.ok, row.warning, row.detail], [true, true, "at v0.4.16, and an older copy is still listed: devswha.herdr-web-ui"]);
  assert.equal(row.fix, "run `herdr plugin uninstall devswha.herdr-web-ui`, which `atomaut update` also runs");
  const unknown = await herdrRowsEntry(WEB, { herdrPlugins: () => both });
  assert.deepEqual([unknown.warning, unknown.detail], [true, "at v0.4.16, and an older copy is still listed: devswha.herdr-web-ui"], "whether or not the newest release is known");
});

test("A11-287: a step the last update recorded as not taking for the newest release is a failed row naming the command and the last line of herdr's output; for an older release it is not", async () => {
  const failed = { command: "herdr plugin install devswha/herdr-web-ui --ref v0.4.16 -y", tag: "v0.4.16", output: "bun install\nerror: bun install failed", at: "2026-10-25T09:50:00.000Z" };
  const old = JSON.stringify([copy("devswha.herdr-web-ui", "v0.4.13", 1)]);
  const row = await herdrRowsEntry(WEB, { herdrStatus: () => newestSeen("v0.4.16", failed), herdrPlugins: () => old });
  assert.deepEqual([row.ok, row.detail], [false, "at v0.4.13, the newest release is v0.4.16, and `herdr plugin install devswha/herdr-web-ui --ref v0.4.16 -y` did not take: error: bun install failed"]);
  assert.equal(row.fix, "run `herdr plugin install devswha/herdr-web-ui --ref v0.4.16 -y` by hand and read its output; `atomaut update` does not run it again for this release, and stops reporting this once it takes");
  const taken = await herdrRowsEntry(WEB, { herdrStatus: () => newestSeen("v0.4.16", failed), herdrPlugins: () => web("v0.4.16") });
  assert.deepEqual([taken.ok, taken.detail], [true, "at v0.4.16, which is the newest release"], "HEY-78: the plugin is there and built, by a repair or a hand fix, so the record of its install is over");
  const past = await herdrRowsEntry(WEB, { herdrStatus: () => newestSeen("v0.4.16", failed), herdrPlugins: () => web("v0.4.17") });
  assert.equal(past.ok, true, "nor is one moved past it, which a repair would move back");
  const newer = await herdrRowsEntry(WEB, { herdrStatus: () => newestSeen("v0.4.17", failed), herdrPlugins: () => old });
  assert.deepEqual([newer.ok, newer.warning], [true, true], "a newer release is out: the update tries it, so this is the ordinary warning");
});

const gone = (missing: readonly string[]) => (path: string) => !path.includes("/.ovis/") && missing.every((folder) => path !== `/h/p/devswha.herdr-web-ui-1/${folder}`);

test("A11-500: an installed herdr plugin whose folder has no node_modules or no dist fails, whatever release it is at (A11-469)", async () => {
  const both = await herdrRowsEntry(WEB, { herdrStatus: () => SEEN, herdrPlugins: () => web("v0.4.13"), exists: gone(["node_modules", "dist"]) });
  assert.deepEqual([both.ok, both.detail, both.fix], [false, "at v0.4.13, and its folder /h/p/devswha.herdr-web-ui-1 has no prebuilt release (.ovis/server/bin) and no node_modules/dist, so it cannot run", "run `atomaut doctor --fix`, which installs bun when this machine has none and reinstalls it; `atomaut update` tries that once per release where bun is installed"]);
  const released = await herdrRowsEntry(WEB, { herdrStatus: () => SEEN, herdrPlugins: () => web("v0.4.13"), exists: (path) => !/\/(node_modules|dist|from-source)$/.test(path), realpath: releaseLink });
  assert.deepEqual([released.ok, released.warning], [true, undefined], "HEY-78: a prebuilt release needs no node_modules and no dist");
  const distribution = await herdrRowsEntry(WEB, { herdrStatus: () => SEEN, herdrPlugins: () => web("v0.4.12"), exists: gone(["dist"]) });
  assert.deepEqual([distribution.ok, distribution.detail], [false, "at v0.4.12, and its folder /h/p/devswha.herdr-web-ui-1 has no dist, so it cannot run"], "the missing build is the row, not the warning that it is behind");
  const built = await herdrRowsEntry(WEB, { herdrStatus: () => SEEN, herdrPlugins: () => web("v0.4.13") });
  assert.deepEqual([built.ok, built.warning], [true, undefined]);
});

test("HEY-87: doctor shows the herdr plugin copies row among the herdr rows, only when herdr is on PATH, and says nothing when the machine keeps no copies by folder", async () => {
  const copies = { dir: "/h/.config/herdr/plugins/github-installations", left: [3, 4, 5].map((n) => ({ path: `/h/.config/herdr/plugins/github-installations/devswha.ovis/${n}-0`, plugin: "devswha.ovis" })), untracked: 0, bytes: 3 * 1024 ** 3, unreadable: [] };
  const row = await herdrRowsEntry("herdr plugin copies", { herdrPluginCopies: () => copies });
  assert.deepEqual([row.ok, row.warning, row.detail], [true, true, "3 plugin copies herdr has not freed take 3.0 GB (devswha.ovis)"]);
  assert.match(row.fix ?? "", /`atomaut stop herdr` then `atomaut start herdr`/);
  assert.equal(row.repair, undefined, "doctor --fix never restarts herdr");
  const unreadable = await herdrRows({ herdrPluginCopies: () => ({ ...copies, left: [], bytes: 0, unreadable: [{ path: copies.dir, why: "EACCES" }] }) });
  assert.deepEqual([unreadable["herdr plugin copies"], unreadable["herdr plugin installations"].warning], [undefined, true], "an installations folder that cannot be read is a warning, not an empty count");
  assert.equal(await herdrRowsEntry("herdr plugin copies", { herdrPluginCopies: () => null }), undefined, "herdr before 0.9.5");
  assert.equal(await herdrRowsEntry("herdr plugin copies", {}), undefined, "no reading given");
  const noHerdr = await herdrRows({ which: (name) => (name === "herdr" ? null : `/home/me/.local/bin/${name}`), herdrIntegrations: () => { throw new Error("not asked"); }, herdrPluginCopies: () => { throw new Error("not asked"); } });
  assert.equal(noHerdr["herdr plugin copies"], undefined, "herdr is not on PATH");
});

test("A11-184: a herdr status file that cannot be read fails one row, with the command that writes it again", async () => {
  const row = await herdrRowsEntry("herdr status", { herdrStatus: () => ({ kind: "unreadable", why: "it is not valid JSON" }) });
  assert.deepEqual([row.ok, row.detail, row.fix], [false, "the herdr status file cannot be read: it is not valid JSON", "run `atomaut update`, which writes the file again, or check its permissions"]);
});

test("HEY-364: doctor says a host has no opencode in an ok row, and names no opencode install there", async () => {
  const without = { exists: (path: string) => !path.endsWith("/opencode") };
  const rows = await herdrRows(without);
  const absent = rows["herdr opencode integration"];
  assert.deepEqual([absent.ok, absent.detail, absent.fix ?? null], [true, "not installed: this host has no opencode", null]);
  assert.equal(rows["herdr claude integration"].ok, true);
  const unread = await herdrRows({ ...without, herdrIntegrations: () => ({ status: 1, stdout: "", stderr: "refused" }) });
  assert.equal(unread["herdr integrations"].fix, "run `herdr integration install claude` and `herdr integration install codex`");
  const opencodeRow = await herdrRowsEntry("herdr opencode integration", {});
  assert.equal(opencodeRow.ok, true);
});
