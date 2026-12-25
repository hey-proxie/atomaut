/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import type { DoctorDeps } from "./doctor-deps.ts";
import { fakeAgentOrgPlugins } from "../../plugins/fakes/doctor-seam.ts";
import { diagnose } from "./diagnose.ts";
import { deps, KEY, byName, execOf, HOST_WITH_PROJECT } from "./fake-machine-fixture.ts";
import assert from "node:assert/strict";
import { defaultDoctorDeps } from "./machine-deps.ts";
import { realExecAsync } from "../../plugins/active.ts";
import { report } from "./report.ts";
import { spawnSync } from "node:child_process";

test("doctor hands the plugins its own execAsync, not a wrapped synchronous exec, so a plugin check run on the board thread does not hold its loop (A11-376)", async () => {
  const handed: unknown[] = [];
  const execAsync: NonNullable<DoctorDeps["execAsync"]> = async () => ({ status: 0, stdout: "", stderr: "" });
  const seam = fakeAgentOrgPlugins();
  await diagnose(deps({ execAsync, agentOrgPlugins: { ...seam, load: (providers, catalog, options) => { handed.push(options.deps.execAsync); return seam.load(providers, catalog, options); } } }));
  assert.ok(handed.length > 0, "the doctor loaded the plugins");
  assert.ok(handed.every((given) => given === execAsync), "every load was handed the doctor's execAsync");
});

test("the doctor's real deps run a plugin's programs without holding the event loop (A11-376)", () => {
  const real = defaultDoctorDeps();
  assert.equal(real.execAsync, realExecAsync);
});

test("doctor passes every check on a working install, and never prints the key", async () => {
  const checks = await diagnose(deps());
  assert.deepEqual(checks.map(({ name, ok }) => [name, ok]), [
    ["node", true], ["pnpm", true], ["launcher", true], ["atomaut command", true], ["host file", true], ["host file format", true], ["herdr", true], ["herdr claude integration", true], ["herdr codex integration", true], ["herdr opencode integration", true], ["herdr version", true], ["claude login", true], ["claude token", true], ["ticket writer", true], ["instance service", true],
    ["instance answering", true], ["live-run hour", true], ["update readings", true], ["draw-report hour", true], ["herdr service", true], ["herdr scope", true], ["ui service", true], ["ui answering", true], ["ui build", true], ["terminal address", true], ["terminal service", true],
    ["terminal answering", true], ["tracker key", true], ["linear mcp", true], ["linear calls", true], ["tracker states", true], ["ticket label", true], ["dependency epic", true], ["tracker (linear)", true], ["gh wrapper", true], ["gh stack", true], ["code host (github)", true],
    ["publisher (none)", true], ["reviewer (none)", true], ["local ports", true], ["local terminal", true], ["exposure (local)", true], ["messaging (none)", true], ["pairing", true],
    ["auto-update service", true], ["watchdog service", true], ["update lag", true], ["flaky tests", true], ["chromium", true], ["chromium headless shell", true],
  ]);
  assert.ok(!report(checks).includes(KEY));
  assert.match(report(checks), /ok {4}ui answering: http:\/\/127\.0\.0\.1:4801 answers/);
});

test("HEY-120: doctor has a `claude login` row and a `claude token` row, each a warning on an install where claude cannot be read and no token is set, and neither fails it", async () => {
  const rows = byName(await diagnose(deps()));
  assert.deepEqual([rows["claude login"].ok, rows["claude login"].warning, rows["claude login"].fix], [true, true, "run `claude auth login` on this host"]);
  assert.deepEqual([rows["claude token"].ok, rows["claude token"].warning], [true, true]);
  const expired = byName(await diagnose(deps({ exec: (file, args) => (file === "claude" && args[0] === "auth" ? { status: 1, stdout: JSON.stringify({ loggedIn: false }), stderr: "" } : execOf()(file, args)) })));
  assert.deepEqual([expired["claude login"].ok, expired["claude login"].fix], [false, "run `claude auth login` on this host"], "an expired login fails the doctor, as it stops every worker");
});

test("doctor's pairing check says how to pair a new device for the board and for the terminal, and always passes", async () => {
  const pairing = byName(await diagnose(deps({ which: () => null, serviceState: () => "not-registered" }))).pairing;
  assert.equal(pairing.ok, true);
  assert.match(pairing.detail, /atomaut ticket:pair`/);
  assert.match(pairing.detail, /atomaut ticket:pair --terminal`/);
});

test("doctor names the fix for a missing launcher, herdr, host file and service", async () => {
  const checks = byName(await diagnose(deps({
    which: () => null, readFile: () => { throw new Error("ENOENT"); }, serviceState: () => "not-registered",
  })));
  assert.match(checks.launcher.fix ?? "", /export PATH="\$HOME\/\.local\/bin:\$PATH"/);
  assert.equal(checks.herdr.ok, false);
  assert.match(checks["host file"].fix ?? "", /atomaut onboard/);
  assert.equal(checks["tracker key"], undefined, "a host file that does not read names no tracker, so no tracker plugin's check runs: the host file's row is the failure");
  assert.equal(checks["instance service"].fix, "run `atomaut start instance`");
  assert.equal(checks["ui service"].fix, "run `atomaut start ui`");
  assert.equal(checks["instance answering"].ok, false);
});

test("A11-292: the doctor and onboard import on a machine where no project resolves, so the doctor can still say so", () => {
  for (const file of ["doctor.ts", "onboard.ts"]) assertImportsWithNoProject(file);
});

function assertImportsWithNoProject(file: string): void {
  const url = new URL(`../${file}`, import.meta.url).href;
  const imported = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(url)});`],
    { env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent", ATOMAUT_HOST: "/nonexistent/host.json" }, encoding: "utf8", cwd: "/" });
  assert.equal(imported.status, 0, `${file}: ${imported.stderr.split("\n").find((line) => /Error|REFUSED/.test(line)) ?? imported.stderr}`);
}

test("HEY-74: doctor's report carries a warning, right after the host file row, for a settings folder whose project.json is not committed", async () => {
  const host = JSON.stringify({ ...JSON.parse(HOST_WITH_PROJECT), projects: [{ id: "p", checkout: "/src/p", settings: "/settings/p" }] });
  const asked: string[] = [];
  const checks = await diagnose(deps({ readFile: () => host, git: async (root, args) => {
    asked.push(root);
    return { status: 0, stdout: args.includes("rev-parse") ? "true\n" : " M .agent-org/project.json\n" };
  } }));
  const at = checks.findIndex((check) => check.name === "settings p");
  assert.equal(checks[at - 1].name, "host file");
  assert.deepEqual([checks[at].ok, checks[at].warning, checks[at].detail], [true, true, "settings changed and not committed: review with git diff"]);
  assert.deepEqual([...new Set(asked)], ["/settings/p"]);
});

test("doctor's report has the `host file tool` row for a host that names a `tool`, after the host file's (HEY-400)", async () => {
  const fake = deps();
  const readFile = (path: string) => (path.endsWith("/host.json") ? JSON.stringify({ ...JSON.parse(fake.readFile(path)), tool: "/home/me/repos/agent-org" }) : fake.readFile(path));
  const names = (await diagnose({ ...fake, readFile })).map(({ name }) => name);
  assert.equal(names[names.indexOf("host file") + 1], "host file tool");
});
