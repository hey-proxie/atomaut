// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the units are rendered into text and `systemctl` is a seam; nothing here asks which gh account acts
/**
 * HEY-110 (A11-588): A LONG-RUNNING SERVICE THAT STILL RUNS OTHER CODE THAN THE INSTALLED TOOL IS RESTARTED ONTO IT.
 *
 * Rewriting a unit moves its next start and leaves the running process where it was, so `restartStaleLongRunning` reads where each installed long-running service's main process runs
 * (`/proc/<MainPID>/cwd`) and `try-restart`s the one that is not in `realpath(current)`. The seams are `systemctlRead` (`systemctl show`, a read), `systemctl` (the restart) and `cwdOf` (`/proc`).
 * `host-units-project.ts` is imported first: it makes a fixture project the tool's before `host-units.ts` resolves one (#3233).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "../packaging/host-units-project.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { restartStaleLongRunning } from "./long-running-restart.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { RestartPassOptions, Rig } from "./long-running-restart.types.ts";

const RECEIVER = "acme-event-receiver.service";
const OTEL = "acme-otel-receiver.service";
const TICK = "acme-work-tick.service";
const TIMER = "acme-work-tick.timer";
const OLD_CHECKOUT = "/srv/acme/tools/agent-org";

/** The installed tool's one version folder, under the agent-org home `agentOrgHome`. */
const versionFolder = (agentOrgHome: string): string => join(agentOrgHome, "tool", "versions", "v0.392.8");

/** Gives the agent-org home `agentOrgHome` an installed tool: a version folder that holds `src/bin.ts`, and the `current` link to it. */
const installTool = (agentOrgHome: string): void => {
  mkdirSync(join(versionFolder(agentOrgHome), "src"), { recursive: true });
  writeFileSync(join(versionFolder(agentOrgHome), "src", "bin.ts"), "");
  symlinkSync("versions/v0.392.8", join(agentOrgHome, "tool", "current"));
};


/**
 * A host whose `tool` is `OLD_CHECKOUT` (or none, when `withoutTool`), an agent-org home that holds an installed tool when `linked`, and the units `installed` in a directory of their own.
 * `mainPid` is what `systemctl show -p MainPID` answers per unit (0 when a unit is not named), `cwdOf` what `/proc/<pid>/cwd` answers per pid, and a unit named in `unreadable` throws when read.
 * What each seam was asked is kept in `reads`, `changes` and `cwdReads`, and what the pass said in `said` and `warned`.
 */
function rig({ withoutTool = false, linked = true, installed = [RECEIVER, OTEL, TICK, TIMER], unreadable = [] }: Rig = {}) {
  const root = realpathSync(temporaryDirectory("long-running-restart-"));
  const agentOrgHome = join(root, "agent-org-home");
  if (linked) installTool(agentOrgHome);
  const installedDirectory = join(root, "installed");
  mkdirSync(installedDirectory);
  for (const unit of installed) writeFileSync(join(installedDirectory, unit), "[Service]\n");
  const host = parseHostConfig(JSON.stringify({
    schema: 1, home: join(root, "home"), binDir: join(root, "bin"), primary: "widgets", projects: [{ id: "widgets", checkout: join(root, "widgets") }],
    gh: { workers: join(root, "workers"), leads: join(root, "leads"), leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
    ...(withoutTool ? {} : { tool: OLD_CHECKOUT }),
  }), "acme host.json");
  const [reads, changes, said, warned, cwdReads]: [string[][], string[][], string[], string[], number[]] = [[], [], [], [], []];
  const pass = ({ mainPid = {}, cwdOf = () => "" }: RestartPassOptions = {}, units = [RECEIVER, OTEL, TICK, TIMER]) =>
    restartStaleLongRunning(units, {
      host, env: { ...process.env, ATOMAUT_HOME: agentOrgHome }, prefix: "acme-", installedDir: installedDirectory,
      systemctl: (commandArguments) => { changes.push(commandArguments); return ""; },
      systemctlRead: (commandArguments) => {
        reads.push(commandArguments);
        const unit = commandArguments.at(-1) ?? "";
        if (unreadable.includes(unit)) throw new Error("the user manager cannot be reached");
        return `${mainPid[unit] ?? 0}\n`;
      },
      cwdOf: (pid) => { cwdReads.push(pid); return cwdOf(pid); },
      out: (line) => { said.push(line); }, err: (line) => { warned.push(line); },
    });
  return { pass, version: versionFolder(agentOrgHome), reads, changes, said, warned, cwdReads };
}

test("HEY-110: a service whose process runs other code than current is try-restarted, and the line says where it ran and where it runs now", () => {
  const staged = rig();
  const restarted = staged.pass({ mainPid: { [RECEIVER]: 4242 }, cwdOf: () => OLD_CHECKOUT });
  assert.deepEqual(restarted, [RECEIVER]);
  assert.deepEqual(staged.changes, [["reset-failed", RECEIVER], ["try-restart", RECEIVER]], "one restart, of that unit, after its failures are forgotten (HEY-296), and nothing else changed");
  assert.deepEqual(staged.said, [`restarted ${RECEIVER}: it ran ${OLD_CHECKOUT}, not ${staged.version}\n`]);
});

test("HEY-110: a service whose process already runs in current is left alone: no state-changing systemctl, no line", () => {
  const staged = rig();
  const restarted = staged.pass({ mainPid: { [RECEIVER]: 4242, [OTEL]: 4243 }, cwdOf: () => staged.version });
  assert.deepEqual(staged.cwdReads, [4242, 4243], "POSITIVE CONTROL: both processes were read, so the silence below is a verdict and not a skip");
  assert.deepEqual([restarted, staged.changes, staged.said], [[], [], []]);
});

test("HEY-110: a unit with no main process (MainPID 0) is skipped, and its cwd is never read", () => {
  const staged = rig();
  const restarted = staged.pass({ mainPid: { [RECEIVER]: 0, [OTEL]: 0 }, cwdOf: () => OLD_CHECKOUT });
  assert.deepEqual(staged.reads.map((read) => read.at(-1)), [RECEIVER, OTEL], "POSITIVE CONTROL: both were asked");
  assert.deepEqual([restarted, staged.cwdReads, staged.changes], [[], [], []]);
});

test("HEY-110: with no installed tool nothing is read at all", () => {
  const staged = rig({ linked: false });
  const restarted = staged.pass({ mainPid: { [RECEIVER]: 4242 }, cwdOf: () => OLD_CHECKOUT });
  assert.deepEqual([restarted, staged.reads, staged.cwdReads, staged.changes, staged.said], [[], [], [], [], []]);
});

test("HEY-110: a host that names no tool is never restarted: its services run the project's checkout, which is never current", () => {
  const staged = rig({ withoutTool: true });
  const restarted = staged.pass({ mainPid: { [RECEIVER]: 4242 }, cwdOf: () => "/srv/acme/repos/widgets" });
  assert.deepEqual([restarted, staged.reads, staged.changes, staged.said], [[], [], [], []]);
});

test("HEY-110: a failure on one unit is said as COULD NOT CHECK and the next unit is still checked", () => {
  const staged = rig({ unreadable: [RECEIVER] });
  const restarted = staged.pass({ mainPid: { [OTEL]: 4243 }, cwdOf: () => OLD_CHECKOUT });
  assert.deepEqual(staged.warned, [`COULD NOT CHECK ${RECEIVER}: the user manager cannot be reached\n`]);
  assert.deepEqual(restarted, [OTEL], "the second was checked, and restarted");
  assert.deepEqual(staged.changes, [["reset-failed", OTEL], ["try-restart", OTEL]]);
});

test("HEY-110: a process whose directory was removed (`(deleted)`) runs code that is gone from the disk, and is restarted", () => {
  const staged = rig();
  const gone = `${OLD_CHECKOUT} (deleted)`;
  assert.deepEqual(staged.pass({ mainPid: { [RECEIVER]: 4242 }, cwdOf: () => gone }), [RECEIVER]);
  assert.deepEqual(staged.said, [`restarted ${RECEIVER}: it ran ${gone}, not ${staged.version}\n`]);
});

test("HEY-110: a timer, a oneshot and a unit that is not installed are not asked about", () => {
  const staged = rig({ installed: [OTEL, TICK, TIMER] });
  staged.pass({ mainPid: { [RECEIVER]: 4242, [OTEL]: 4243, [TICK]: 4244, [TIMER]: 4245 }, cwdOf: () => OLD_CHECKOUT });
  assert.deepEqual(staged.reads.map((read) => read.at(-1)), [OTEL], "the receiver is not installed, and the work tick and its timer are not long-running services");
});
