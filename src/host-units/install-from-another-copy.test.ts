/**
 * HEY-480: AN INSTALL FROM A COPY THE HOST FILE DOES NOT NAME IS REFUSED BEFORE IT WRITES ANYTHING.
 *
 * `runInstall` wrote the units first and asked which copy runs only at the `gh` wrapper, so an old checkout left its units on the host. Each test runs the real install entry in this process, on a temporary
 * host whose home is a temporary directory, with every program answered here. `host-units-project.ts` is imported first: it makes a fixture project the tool's before anything resolves one (#3233).
 */
import { PROJECT_ROOT, TOOL_ROOT } from "../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { after, test } from "node:test";

import { asProgram, crashingAsNode, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { standInForFile } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";

const HOST_FILE = join(PROJECT_ROOT, ".agent-org/host.json");
const DECLARED = JSON.parse(readFileSync(HOST_FILE, "utf8")) as Record<string, unknown>;
const HOME = realpathSync(temporaryDirectoryForFile("install-from-another-copy-"));

/** The host file is read once in a process, so it names one link as `tool` for every case, and each case points that link where it wants it. */
const SCRATCH = realpathSync(temporaryDirectoryForFile("install-from-another-copy-tool-"));
const TOOL_LINK = join(SCRATCH, "tool");
writeFileSync(HOST_FILE, JSON.stringify({ ...DECLARED, home: HOME, binDir: join(HOME, "bin"), tool: TOOL_LINK,
  gh: { ...(DECLARED.gh as object), workers: join(HOME, "workers"), leads: join(HOME, "leads") } }));

prepareEnvironment();
const started: string[] = [];

/**
 * Sets what the tool reads as it loads. `INSTALLED_DIR` comes from `HOME`. The test guard lets `systemctl` be called only when a stand-in of the test's is on `PATH`; every call is answered in this process.
 */
function prepareEnvironment(): void {
  writeFileSync(join(SCRATCH, "systemctl"), "#!/bin/sh\n", { mode: 0o755 });
  Object.assign(process.env, { HOME, PATH: `${SCRATCH}:${process.env.PATH}` });
}

after(standInForFile(({ file, args }) => {
  started.push([file, ...args].join(" "));
  return { stdout: "" };
}));
const { main, refuseInstallFromAnotherCopy } = await import("./host-check-run.ts");
const { shippedUnitNames } = await import("./shipped-unit-texts-and-declarations.ts");
const { substituteCodeHost } = await import("../plugins/active.ts");
const { createFakeCodeHost } = await import("../plugins/fakes/code-host.ts");
const ENTRY = new URL("../commands/host-units-cli.ts", import.meta.url);

const INSTALLED = join(HOME, ".config/systemd/user");

/** Lays the host's home anew, with an old text in every unit the tool ships, and points the host file's `tool` at `folder`, or at nothing. */
function host(folder: string | null): void {
  rmSync(HOME, { recursive: true, force: true });
  mkdirSync(INSTALLED, { recursive: true });
  for (const unit of shippedUnitNames()) writeFileSync(join(INSTALLED, unit), "old\n");
  rmSync(TOOL_LINK, { force: true });
  if (folder !== null) symlinkSync(folder, TOOL_LINK, "dir");
  started.length = 0;
}

/** Every file and link under the host's home, with its bytes. */
function filesUnderHome(): Record<string, string> {
  return Object.fromEntries(readdirSync(HOME, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name)).map((path) => [relative(HOME, path), readFileSync(path, "utf8")]));
}

const otherTool = () => realpathSync(temporaryDirectory("another-tool-"));

const install = () => inProcess(crashingAsNode(asProgram(ENTRY, ["--install"], () => main(ENTRY.href))), { HOME });

test("HEY-480: an install from another copy is refused before it writes anything", async () => {
  host(otherTool());
  const before = filesUnderHome();
  assert.ok(Object.keys(before).length > 0, "POSITIVE CONTROL: units are installed");
  const run = await install();
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(filesUnderHome(), before);
  assert.deepEqual(started.filter((program) => program.startsWith("systemctl") && !program.endsWith("show-environment")), []);
});

test("HEY-480: the refusal names the copy to run instead", async () => {
  const other = otherTool();
  host(other);
  const { stderr } = await install();
  assert.ok(stderr.includes(`so nothing was installed: run \`node ${other}/src/bin.ts host:`), stderr);
  assert.ok(stderr.includes(`${HOST_FILE}: \`tool\` names`), stderr);
  assert.match(stderr, /or point `tool` at the installed version with `atomaut tool:check --fix`/);
});

test("HEY-480: a tool that is not there names the repair and no command to run", async () => {
  host(null);
  const { status, stderr } = await install();
  assert.equal(status, 1, stderr);
  assert.match(stderr, /so nothing was installed: point `tool` at the installed version/);
  assert.doesNotMatch(stderr, /src\/bin\.ts/);
});

test("HEY-480: the copy the host file names is not refused, through the current link too", async () => {
  host(TOOL_ROOT);
  const run = await install();
  assert.doesNotMatch(run.stderr, /nothing was installed/);
  const [unit] = shippedUnitNames();
  assert.notEqual(readFileSync(join(INSTALLED, unit), "utf8"), "old\n", run.stderr);
});

test("HEY-480: a code host with no gh wrapper installs from any copy, as before", () => {
  host(otherTool());
  substituteCodeHost({ ...createFakeCodeHost(), wrapper: undefined });
  assert.doesNotThrow(refuseInstallFromAnotherCopy);
  substituteCodeHost(createFakeCodeHost());
  assert.throws(refuseInstallFromAnotherCopy, /nothing was installed/, "the control: the same host with a wrapper is refused");
});
