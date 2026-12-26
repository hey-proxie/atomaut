// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every git command runs in a temporary directory the fixture builds, `systemctl` is a function, and nothing asks GitHub
/**
 * A11-310: AN ORG HOST'S LAUNCHER THAT RUNS A CHECKOUT IS BROUGHT ONTO `tool/current` BY `update`, AND SAID.
 *
 * The agents host's `agent-org` ran `~/repos/agent-org` at v0.277.0 long after v0.322.0 was installed. `update` runs the unattended host install (A11-354), which rewrites a launcher that differs
 * from the one the release ships. What this file holds it to, through `update` on a host that declares a `primary` project:
 *
 *  1. A launcher that runs a checkout is rewritten to the text `host:install` writes, one line says it was pointed at `tool/current`, and the doctor's `atomaut command` row turns from failed to ok.
 *  2. A launcher already current is not written and not mentioned.
 *  3. The line is only for a launcher that is known to have run something else and now runs `current`.
 *  4. A host file with no `tool` gives a host no launcher, and takes over none but a stale one.
 *
 * A git repository the update fixture builds in a temporary directory stands for the remote, and every launcher, home and tool folder is a temporary one. `host-units-project.ts` is the first of the
 * tool imports, since it makes a fixture project the tool's before anything resolves one (#3233).
 */
import { after, test } from "node:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { shippedScriptText } from "./shipped-unit-texts-and-declarations.ts";
import { hostIdentityInstall } from "./gh-wrapper-and-notes.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { shimTextFor } from "../install/shell-command/launcher.ts";
import { judgeShellCommand, readShellCommand, realShellDependencies, shellContext } from "../install/shell-command/shell-command.ts";
import { currentLink } from "../install/tool-copy/tool-versions.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { updateFixture } from "../install/update/update-fixture.ts";
import { didUpdate } from "../install/update.ts";
import type { OrgHostOptions } from "./host-install-launcher.types.ts";
import assert from "node:assert/strict";
import { standInForFile } from "../lib/stand-ins/stand-in-programs.test.support.ts";

after(standInForFile(function checkoutAtNoTag({ args }) { return args.includes("describe") ? { status: 128 } : { stdout: "0000000\n" }; }));

function assertKept(rig: ReturnType<typeof orgHost>, launcherText: string) {
  rig.writeLauncherText(launcherText);
  rig.runUpdate();
  assert.equal(readFileSync(rig.launcher, "utf8"), launcherText);
  assert.deepEqual(rig.aboutLauncher(), []);
}

/** An org host on the update fixture's home: its host file declares a `primary` project and, when `namesTool`, the fixture's checkout as `tool`; the update runs the real identity install after it. */
function orgHost({ namesTool = true }: OrgHostOptions = {}) {
  const rig = updateFixture({ states: {} });
  const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
  assert.ok(Object.hasOwn(declared, "primary"), "POSITIVE CONTROL: the host declares a primary project");
  const settings = Object.fromEntries(Object.entries(declared).filter(([key]) => key !== "tool" && key !== "toolVersion"));
  const json = JSON.stringify({ ...settings, home: rig.home, binDir: rig.binDir, ...(namesTool ? { tool: rig.checkout } : {}) });
  writeFileSync(rig.hostPath, json);
  mkdirSync(rig.binDir, { recursive: true });
  if (namesTool) mkdirSync(rig.checkout, { recursive: true });
  const host = parseHostConfig(json, "host-install-launcher test host.json");
  const identity = temporaryDirectory("host-install-launcher-");
  const directories = { scriptDir: rig.binDir, workersDir: join(identity, "workers"), leadsDir: join(identity, "leads") };
  const hostInstall = () => {
    const out: string[] = [];
    hostIdentityInstall({ host, env: rig.env, ...directories, ...(namesTool ? { runsFrom: rig.checkout } : {}), onlyChanged: true, out: (line: string) => { out.push(line); } } as never);
    return { said: out.join("").split("\n").filter((line) => line !== ""), failed: [] };
  };
  const launcher = join(rig.binDir, "atomaut");
  const current = currentLink(rig.tool);
  const runUpdate = () => {
    rig.said.length = 0;
    didUpdate({ version: undefined, channel: "release" }, rig.deps({ hostInstall }));
  };
  const aboutLauncher = () => rig.said.filter((line) => line.includes(launcher));
  const pointed = `atomaut update: pointed ${launcher} at ${current}`;
  const shipped = () => shippedScriptText("atomaut", { host, env: rig.env } as never);
  const commandRow = () => {
    const environment = { ...rig.env, PATH: rig.binDir, SHELL: "" };
    return judgeShellCommand(readShellCommand(realShellDependencies(environment, rig.home, rig.tool)), shellContext(environment, rig.home, json));
  };
  const writeLauncherText = (text: string) => writeFileSync(launcher, text, { mode: 0o755 });
  rig.release("0.1.0");
  return { ...rig, launcher, current, runUpdate, aboutLauncher, pointed, shipped, commandRow, writeLauncherText };
}

const runsCheckout = (checkout: string) => `#!/bin/sh\n# It holds NO version of the tool.\nexec node "${checkout}/src/bin.ts" "$@"\n`;

test("A11-310: update rewrites an org host's launcher that runs a checkout to the text host:install writes, and says in one line that it pointed it at tool/current", () => {
  const rig = orgHost();
  rig.runUpdate();
  rig.writeLauncherText(runsCheckout(rig.checkout));
  mkdirSync(join(rig.checkout, "src"), { recursive: true });
  writeFileSync(join(rig.checkout, "src/bin.ts"), "");
  writeFileSync(join(rig.checkout, "package.json"), JSON.stringify({ name: "agent-org", version: "0.0.1" }));
  assert.equal(rig.commandRow().ok, false, "POSITIVE CONTROL: command:check fails on the launcher that runs the checkout");

  rig.runUpdate();

  assert.equal(readFileSync(rig.launcher, "utf8"), rig.shipped(), "the launcher is the one host:install writes");
  assert.ok(rig.shipped()?.includes(`exec node '${rig.current}/src/bin.ts' "$@"`), "which runs tool/current");
  assert.deepEqual(rig.said.filter((line) => line.includes("pointed")), [rig.pointed]);
  assert.equal(rig.commandRow().ok, true, rig.commandRow().detail);
});

test("A11-310: update leaves a launcher already on current byte for byte, with its mode, and says nothing about it", () => {
  const rig = orgHost();
  rig.runUpdate();
  rig.writeLauncherText(rig.shipped() ?? "");
  chmodSync(rig.launcher, 0o700);
  const before = { bytes: readFileSync(rig.launcher, "utf8"), mode: statSync(rig.launcher).mode, mtime: statSync(rig.launcher).mtimeMs };

  rig.runUpdate();

  assert.deepEqual({ bytes: readFileSync(rig.launcher, "utf8"), mode: statSync(rig.launcher).mode, mtime: statSync(rig.launcher).mtimeMs }, before);
  assert.deepEqual(rig.aboutLauncher(), []);
});

test("A11-310: a launcher that runs current in other words is replaced by the release's, and is not said to have been pointed anywhere", () => {
  const rig = orgHost();
  rig.runUpdate();
  rig.writeLauncherText(shimTextFor(rig.tool));

  rig.runUpdate();

  assert.equal(readFileSync(rig.launcher, "utf8"), rig.shipped());
  assert.ok(rig.aboutLauncher().length > 0, "POSITIVE CONTROL: the replacement is said");
  assert.deepEqual(rig.said.filter((line) => line.includes("pointed")), []);
});

test("A11-310: a launcher that was not there is installed, and is not said to have been pointed anywhere", () => {
  const rig = orgHost();

  rig.runUpdate();

  assert.ok(existsSync(rig.launcher), "it is written");
  assert.ok(rig.said.includes(`atomaut update: installed ${rig.launcher}`), rig.said.join("\n"));
  assert.deepEqual(rig.said.filter((line) => line.includes("pointed")), []);
});

test("A11-310: an org host whose host file names no tool is given no launcher where there is none", () => {
  const rig = orgHost({ namesTool: false });

  rig.runUpdate();

  assert.equal(existsSync(rig.launcher), false);
  assert.deepEqual(rig.aboutLauncher(), []);
});

test("A11-310: an org host whose host file names no tool has a stale launcher brought onto current too", () => {
  const rig = orgHost({ namesTool: false });
  rig.runUpdate();
  rig.writeLauncherText(runsCheckout(rig.checkout));

  rig.runUpdate();

  assert.equal(readFileSync(rig.launcher, "utf8"), rig.shipped());
  assert.ok(rig.shipped()?.includes(`exec node '${rig.current}/src/bin.ts' "$@"`));
  assert.deepEqual(rig.said.filter((line) => line.includes("pointed")), [rig.pointed]);
});

test("A11-310: a link to current's bin.ts is replaced by the release's launcher, and is not said to have been pointed anywhere", () => {
  const rig = orgHost();
  rig.runUpdate();
  unlinkSync(rig.launcher);
  symlinkSync(join(rig.current, "src/bin.ts"), rig.launcher);

  rig.runUpdate();

  assert.equal(readFileSync(rig.launcher, "utf8"), rig.shipped());
  assert.deepEqual(rig.said.filter((line) => line.includes("pointed")), []);
});

test("A11-310: a launcher whose command cannot be told is replaced, and is not said to have been pointed anywhere", () => {
  const rig = orgHost();
  rig.runUpdate();
  rig.writeLauncherText("#!/bin/sh\n# edited by hand, with no exec line\n");

  rig.runUpdate();

  assert.equal(readFileSync(rig.launcher, "utf8"), rig.shipped());
  assert.deepEqual(rig.said.filter((line) => line.includes("pointed")), []);
});

test("A11-310: an org host whose host file names no tool keeps a launcher that already runs current, or whose command cannot be told", () => {
  const rig = orgHost({ namesTool: false });
  rig.runUpdate();

  assertKept(rig, shimTextFor(rig.tool));
  assertKept(rig, "#!/bin/sh\n# edited by hand, with no exec line\n");

  unlinkSync(rig.launcher);
  symlinkSync(join(rig.current, "src/bin.ts"), rig.launcher);
  rig.runUpdate();
  assert.equal(readlinkSync(rig.launcher), join(rig.current, "src/bin.ts"));
});

function assertDeadLinkIsPointedAtCurrent(rig: ReturnType<typeof orgHost>) {
  rig.runUpdate();
  if (existsSync(rig.launcher)) unlinkSync(rig.launcher);
  symlinkSync(join(rig.home, "gone/src/bin.ts"), rig.launcher);

  rig.runUpdate();

  assert.equal(readFileSync(rig.launcher, "utf8"), rig.shipped());
  assert.deepEqual(rig.said.filter((line) => line.includes("pointed")), [rig.pointed]);
}

test("A11-310: on a host that names a tool, a link to a checkout that is gone is replaced, and said to have been pointed at current", () => {
  assertDeadLinkIsPointedAtCurrent(orgHost());
});

test("A11-310: on a host that names no tool, a link to a checkout that is gone is replaced, and said to have been pointed at current", () => {
  assertDeadLinkIsPointedAtCurrent(orgHost({ namesTool: false }));
});
