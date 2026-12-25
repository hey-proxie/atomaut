// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the units are rendered into text and `systemctl` is a seam; nothing here asks which gh account acts
/**
 * HEY-110 (A11-588): THE SHIPPED SERVICES RUN THE INSTALLED TOOL, THE ONE THE LAUNCHER RUNS.
 *
 * `a11ign-event-tunnel.service` restarted about 129,000 times: its unit's `WorkingDirectory` was host.json's `tool`, a checkout frozen at v0.277.0 whose `host-exposure.ts` refuses the instance's host
 * file, while the launcher already ran `<agent-org home>/tool/current`. `runningToolOf` is the one answer both now give:
 *
 *  1. A service's `WorkingDirectory` is the `current` link when this machine has an installed tool, and host.json's `tool` (today's bytes) when it has none.
 *  2. The launcher's `@@tool@@` and a service's `WorkingDirectory` name the same path, in both cases.
 *  3. A host that names no `tool` keeps its plain rendering, whether or not a `current` link exists.
 *  4. The work-tick unit run from `current` has no `update-tool` step (a version folder is not a git checkout) and keeps each project's `beforeTick`; run from a checkout it keeps the step.
 *  5. A `current` unit with no `ATOMAUT_HOST` is still a "WOULD NOT START" finding.
 *
 * `host-units-project.ts` is imported first: it makes a fixture project the tool's before `host-units.ts` resolves one (#3233).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "../packaging/host-units-project.ts";
import { SHIPPED_DIR, TOOL_UPDATE_EXEC, shippedScriptText, shippedUnitText, withoutWorkTickUpdate } from "./shipped-unit-texts-and-declarations.ts";
import { HostConfigRefusal, parseHostConfig, renderTemplate, templateValues } from "../host/host-config.ts";
import { unitsWithoutHostEnvironment, workingDirectoryOf } from "../host-units.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

const UNITS = { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] as string[] };
const CHECKOUT_TOOL = "/srv/acme/tools/agent-org";

/** A temporary root and a host whose `tool` is `tool` (none for null), the agent-org home under the root (named by `ATOMAUT_HOME`), and `installTool` to give that home an installed tool. */
function rig(tool: string | null = CHECKOUT_TOOL) {
  const root = realpathSync(temporaryDirectory("units-run-installed-tool-"));
  const agentOrgHome = join(root, "agent-org-home");
  const environment = { ...process.env, ATOMAUT_HOME: agentOrgHome };
  const current = join(agentOrgHome, "tool", "current");
  const installTool = () => {
    const version = join(agentOrgHome, "tool", "versions", "v0.392.8");
    mkdirSync(join(version, "src"), { recursive: true });
    writeFileSync(join(version, "src", "bin.ts"), "");
    symlinkSync("versions/v0.392.8", current);
  };
  const host = acmeHost(root, tool);
  const unit = (name: string) => shippedUnitText(`acme-${name}`, { host, units: UNITS, env: environment }) ?? "";
  const launcher = () => shippedScriptText("atomaut", { host, units: UNITS, env: environment }) ?? "";
  return { root, host, env: environment, current, installTool, unit, launcher };
}

/** An org host that is nothing like a11ign's, with two projects whose checkouts are under `root`, and `tool` as given (none for null). */
function acmeHost(root: string, tool: string | null) {
  const [widgets, gadgets] = [join(root, "repos/widgets"), join(root, "repos/gadgets")];
  for (const [directory, beforeTick] of [[widgets, "npm run widgets:update"], [gadgets, undefined]] as const) {
    mkdirSync(join(directory, ".agent-org"), { recursive: true });
    writeFileSync(join(directory, ".agent-org/project.json"), JSON.stringify({ schema: 1, ...(beforeTick ? { beforeTick } : {}) }));
  }
  return parseHostConfig(JSON.stringify({
    schema: 1, home: join(root, "home"), binDir: join(root, "bin"), primary: "widgets",
    projects: [{ id: "widgets", checkout: widgets }, { id: "gadgets", checkout: gadgets }],
    gh: { workers: join(root, "workers"), leads: join(root, "leads"), leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
    ...(tool === null ? {} : { tool }),
  }), "acme host.json");
}

/** The directory the `launcher` text execs: `exec node '<tool>/src/bin.ts'`. */
const launcherTool = (launcher: string): string | undefined => /exec node '(.*)\/src\/bin\.ts'/.exec(launcher)?.[1];

/** The services a host with an `acme-` prefix installs from the tool, other than the work tick, whose own form is asserted separately. */
const SERVICES = ["worktree-prune.service", "tmp-prune.service", "compile-cache-prune.service", "trace-publish-serve.service", "otel-receiver.service", "kernel-reboot.service"];

test("HEY-110: a service's WorkingDirectory is the installed tool's current link", () => {
  const { unit, current, installTool } = rig();
  installTool();
  for (const name of [...SERVICES, "work-tick.service"]) assert.equal(workingDirectoryOf(unit(name)), current, `${name} runs the installed tool`);
});

test("HEY-110: with no installed tool a service renders host.json's tool", () => {
  const { unit } = rig();
  for (const name of [...SERVICES, "work-tick.service"]) assert.equal(workingDirectoryOf(unit(name)), CHECKOUT_TOOL, `${name} runs host.json's tool`);
});

test("HEY-110: the launcher's @@tool@@ and a service's WorkingDirectory are the same path, with an installed tool and without", () => {
  const { unit, launcher, current, installTool } = rig();
  assert.equal(launcherTool(launcher()), CHECKOUT_TOOL, "POSITIVE CONTROL: without an installed tool the launcher runs host.json's tool");
  assert.equal(launcherTool(launcher()), workingDirectoryOf(unit("worktree-prune.service")), "and so does the service");
  installTool();
  assert.equal(launcherTool(launcher()), current, "with one, the launcher runs current");
  assert.equal(launcherTool(launcher()), workingDirectoryOf(unit("worktree-prune.service")), "and so does the service");
});

test("HEY-110: a host that names no tool keeps its plain rendering, with an installed tool or without", () => {
  const { host, unit, env, installTool } = rig(null);
  const template = readFileSync(join(SHIPPED_DIR, "worktree-prune.service.in"), "utf8");
  const plain = renderTemplate(template, templateValues(host, UNITS), "worktree-prune");
  assert.equal(unit("worktree-prune.service"), plain, "POSITIVE CONTROL: with no installed tool it is the template's rendering");
  installTool();
  assert.equal(unit("worktree-prune.service"), plain, "and a `current` link on the machine does not change it: the services of such a host run the project's checkout");
  assert.equal(shippedScriptText("atomaut", { host, units: UNITS, env }) !== null, true, "the launcher is not this rule's");
});

/** The `ExecStartPre=` lines of the unit `text`. */
const preSteps = (text: string): string[] => text.split("\n").filter((line) => line.startsWith("ExecStartPre="));

test("HEY-110: the work-tick unit run from current has no update-tool step and keeps each project's beforeTick; run from a checkout it keeps the step", () => {
  const { unit, root, installTool } = rig();
  const widgets = join(root, "repos/widgets");
  assert.deepEqual(preSteps(unit("work-tick.service")), [`ExecStartPre=-${TOOL_UPDATE_EXEC}`, `ExecStartPre=-/usr/bin/env -C ${widgets} npm run widgets:update`], "a checkout: the update, then the beforeTick");
  installTool();
  const fromCurrent = unit("work-tick.service");
  assert.deepEqual(preSteps(fromCurrent), [`ExecStartPre=-/usr/bin/env -C ${widgets} npm run widgets:update`], "current: the beforeTick only");
  assert.equal(fromCurrent.includes("update-tool"), false, "no word of an update of a version folder");
});

test("HEY-110: a work-tick unit whose update step cannot be placed exactly once refuses, and never stays in the checkout's form", () => {
  const { unit } = rig();
  const text = unit("work-tick.service");
  assert.equal(text.includes(`ExecStartPre=-${TOOL_UPDATE_EXEC}`), true, "POSITIVE CONTROL: the step is there to remove");
  assert.throws(() => withoutWorkTickUpdate(text.replace(`ExecStartPre=-${TOOL_UPDATE_EXEC}`, "")), HostConfigRefusal);
  assert.throws(() => withoutWorkTickUpdate(`${text}${text}`), HostConfigRefusal);
});

test("HEY-110: a unit that runs current with no ATOMAUT_HOST is a finding, and one that names it is not", () => {
  const { host, env, current, installTool, root } = rig();
  installTool();
  const installedDirectory = join(root, "installed");
  mkdirSync(installedDirectory);
  const unit = (extra: string) => `[Service]\nWorkingDirectory=${current}\n${extra}ExecStart=/bin/true\n`;
  writeFileSync(join(installedDirectory, "acme-bare.service"), unit(""));
  writeFileSync(join(installedDirectory, "acme-told.service"), unit("Environment=ATOMAUT_HOST=/x/.agent-org/host.json\n"));
  const findings = unitsWithoutHostEnvironment({ host, units: UNITS, env, installedDir: installedDirectory });
  assert.deepEqual(findings.map((finding) => [finding.unit, finding.problem]), [["acme-bare.service", "WOULD NOT START: ATOMAUT_HOST IS UNSET"]]);
});

test("HEY-110: a unit installed before this change, which still runs host.json's tool with no ATOMAUT_HOST, is still a finding", () => {
  const { host, env, installTool, root } = rig();
  installTool();
  const installedDirectory = join(root, "installed");
  mkdirSync(installedDirectory);
  writeFileSync(join(installedDirectory, "acme-old.service"), `[Service]\nWorkingDirectory=${CHECKOUT_TOOL}\nExecStart=/bin/true\n`);
  assert.deepEqual(unitsWithoutHostEnvironment({ host, units: UNITS, env, installedDir: installedDirectory }).map((finding) => finding.unit), ["acme-old.service"]);
});

test("HEY-110: a unit on a host that names no tool is never a finding of this check", () => {
  const { host, env, current, installTool, root } = rig(null);
  installTool();
  const installedDirectory = join(root, "installed");
  mkdirSync(installedDirectory);
  writeFileSync(join(installedDirectory, "acme-bare.service"), `[Service]\nWorkingDirectory=${current}\nExecStart=/bin/true\n`);
  assert.deepEqual(unitsWithoutHostEnvironment({ host, units: UNITS, env, installedDir: installedDirectory }), []);
});
