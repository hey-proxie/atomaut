/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import type { ChromiumReport } from "../../programs/chromium.types.ts";
import { BROWSERS_READY, byName, HOST, OLD_ALIAS } from "../fake-machine-fixture.ts";
import { dependencies } from "../fake-machine-fixture.ts";
import { diagnose } from "../diagnose.ts";
import assert from "node:assert/strict";
import type { ShellReading } from "../../shell-command/shell-command.types.ts";
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";

/**
 * The doctor's checks on the given readings, by name.
 * @param over the readings that replace the stand-in's own
 */
const checksOf = async (over?: Parameters<typeof dependencies>[0]) => byName(await diagnose(dependencies(over)));

/**
 * The `test programs` row for a clone whose package is named `name`, with `which` answering for the tools.
 * @param name the package name the clone reads
 */
const readWith = (name: string) => (path: string): string => (path === "/src/netbox/package.json" ? JSON.stringify({ name }) : HOST);

/**
 * Which tools are on PATH: every one but jq is.
 * @param name the tool asked for
 */
const noJq = (name: string): string | null => (name === "jq" ? null : `/home/me/.local/bin/${name}`);

/**
 * The `pnpm` row on the given pnpm reading.
 * @param reading what the pnpm answers with
 */
const pnpmRow = async (reading: ReturnType<DoctorDependencies["pnpmVersion"]>) => {
  const checks = await checksOf({ pnpmVersion: () => reading });
  return checks["pnpm"];
};

test("doctor checks each Chromium build, and fails the one that lacks libraries with the install command", async () => {
  const lacking: ChromiumReport = { builds: [BROWSERS_READY.builds[0], { build: "chromium-headless-shell", binary: "/cache/shell", missing: ["libatk-1.0.so.0", "libcups.so.2"] }], unchecked: null };
  const checks = byName(await diagnose(dependencies({ chromium: () => lacking })));
  assert.equal(checks.chromium.ok, true);
  assert.equal(checks["chromium headless shell"].ok, false);
  assert.match(checks["chromium headless shell"].detail, /libatk-1\.0\.so\.0, libcups\.so\.2/);
  assert.match(checks["chromium headless shell"].fix ?? "", /install-deps chromium/, "the fix is the install command, not a bare sentence");
});

test("doctor fails a Chromium build with no binary by the browser install, which the person runs without root", async () => {
  const missing: ChromiumReport = { builds: [{ build: "chromium", binary: null, missing: [] }, BROWSERS_READY.builds[1]], unchecked: null };
  const check = byName(await diagnose(dependencies({ chromium: () => missing })))["chromium"];
  assert.equal(check.ok, false);
  assert.equal(check.detail, "no browser is installed");
  assert.match(check.fix ?? "", /node .*playwright-core\/cli\.js install chromium/);
  assert.doesNotMatch(check.fix ?? "", /sudo/, "the browser install needs no root");
});

test("HEY-238: diagnose adds the `test programs` warning on a host whose clone is atomaut's and which has no jq, and no row when the clone is another repository", async () => {
  const withJq = await checksOf({ readFile: readWith("atomaut"), which: noJq });
  const warns = withJq["test programs"];
  assert.deepEqual([warns.ok, warns.warning], [true, true]);
  assert.match(warns.detail, /jq is not on PATH/);
  const atomaut = await checksOf({ readFile: readWith("atomaut") });
  assert.equal(atomaut["test programs"].detail, "jq is at /home/me/.local/bin/jq");
  const netbox = await checksOf({ readFile: readWith("netbox"), which: noJq });
  assert.equal(netbox["test programs"], undefined);
});

test("doctor passes both Chromium builds when they start", async () => {
  const checks = byName(await diagnose(dependencies()));
  assert.equal(checks.chromium.ok, true);
  assert.equal(checks["chromium headless shell"].ok, true);
});

test("doctor reports a missing Node, and one older than 24, as failures with the fix", async () => {
  const missing = byName(await diagnose(dependencies({ nodeVersion: () => null })));
  assert.equal(missing.node.ok, false);
  assert.match(missing.node.fix ?? "", /install Node 24 or newer/);
  const old = byName(await diagnose(dependencies({ nodeVersion: () => "v22.11.0" })));
  assert.equal(old.node.ok, false);
  assert.equal(old.node.detail, "v22.11.0 is older than 24");
});

test("doctor checks the pinned pnpm install and update run, names the runner, and never says to reinstall Node", async () => {
  const ran = await pnpmRow({ version: "10.34.5", via: "npm exec" });
  assert.deepEqual([ran.ok, ran.detail], [true, "10.34.5 through npm exec, which install and update use"]);
  const broken = await pnpmRow({ version: null, via: "npm exec" });
  assert.deepEqual([broken.ok, broken.detail, broken.fix], [false, "pnpm 10.34.5 cannot run through npm exec", "run `npm exec --yes pnpm@10.34.5 -- --version` to see why, or add corepack with `brew install corepack` or `npm install -g corepack`"]);
  const none = await pnpmRow({ version: null, via: null });
  assert.deepEqual([none.ok, none.fix], [false, "run `brew install corepack` or `npm install -g corepack`"]);
  assert.match(none.detail, /there is no corepack beside node or on PATH, and no npm/);
  for (const check of [broken, none]) assert.doesNotMatch(`${check.detail} ${check.fix}`, /[Rr]einstall/);
  const another = await pnpmRow({ version: "12.4.2", via: "corepack on PATH" });
  assert.equal(another.ok, false, "another version answering is not the pinned one");
});

test("A11-285: doctor's `atomaut command` row comes straight after the launcher row, and passes for the shim", async () => {
  const checks = await diagnose(dependencies());
  const at = checks.findIndex((check) => check.name === "launcher");
  assert.equal(checks[at + 1].name, "atomaut command");
  assert.equal(checks[at + 1].ok, true);
  assert.match(checks[at + 1].detail, /runs the installed tool through ~\/\.atomaut\/tool\/current/);
});

/**
 * Doctor's `atomaut command` row for a shell that answers `reading`.
 * @param reading what the shell answers when asked what `atomaut` is
 * @param over the doctor dependencies that replace the stand-in's own
 */
const commandRow = async (reading: ShellReading, over: Partial<DoctorDependencies> = {}) => {
  const checks = await checksOf({ shellCommand: () => reading, ...over });
  return checks["atomaut command"];
};

test("A11-285: an alias to an old checkout fails doctor, naming the line, both versions and the fix", async () => {
  const row = await commandRow(OLD_ALIAS);
  assert.equal(row.ok, false);
  assert.match(row.detail, /an alias, defined at ~\/\.zshrc:42; it runs ~\/old\/agent-org \(v0\.276\.0, against the installed v0\.304\.1\)/);
  assert.match(row.fix ?? "", /^run `node ~\/\.atomaut\/tool\/current\/src\/bin\.ts command:check --fix`/);
});

test("A11-285: a shell that cannot be asked is a warning row that passes, with the command that shows what it runs", async () => {
  const row = await commandRow({ kind: "unreadable", reason: "/bin/zsh could not be asked" });
  assert.deepEqual([row.ok, row.warning], [true, true]);
  assert.equal(row.fix, "run `type atomaut` in your shell to see what it runs");
});

test("A11-285: a development checkout host.json names as devTool passes when it is at least as new, and fails when it is not named", async () => {
  const development: ShellReading = { ...OLD_ALIAS, copyRoot: "/home/me/src/agent-org", comparison: { kind: "newer-or-same", copy: "main@1a2b3c4", installed: "v0.304.1" } };
  const named = await commandRow(development, { readFile: () => JSON.stringify({ ...JSON.parse(HOST), devTool: "/home/me/src/agent-org" }) });
  assert.equal(named.ok, true, named.detail);
  const unnamed = await commandRow(development);
  assert.equal(unnamed.ok, false);
});
