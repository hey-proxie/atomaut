// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the manifest and the binary are served by a stub `download`; nothing reaches herdr.dev or GitHub, and the only programs run are the stub herdr scripts and the spies
/** HEY-19: `atomaut onboard:herdr-check <dir>` puts the pinned herdr on a scratch machine with onboard's own step, reads doctor's herdr rows there, and leaves the host as it was. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { herdrRows } from "../doctor/rows/herdr-rows.ts";
import { handInstallCommand, HERDR_MANIFEST_URL, herdrAsset, TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { main } from "./herdr-scratch.ts";
import type { HostRun, Leave, ScratchResult } from "./herdr-scratch.types.ts";
import { runProgram } from "../programs/plugin-install.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
const MACHINE_WIDE = ["tailscale", "systemctl", "launchctl", "herdr"] as const;
const ASSET = herdrAsset(process.platform, process.arch);
const PINNED_URL = `https://github.com/herdrdev/herdr/releases/download/v${TOOL_HERDR_VERSION}/herdr-${ASSET}`;
const printing = (version: string): Buffer => Buffer.from(`#!/bin/sh\necho "herdr ${version}"\n`);
const PINNED_BINARY = printing(TOOL_HERDR_VERSION);
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** herdr.dev's manifest with the pinned release listed for this machine's asset, and the real SHA-256 of the stub binary. */
const MANIFEST = JSON.stringify({ version: "0.9.5", releases: { [TOOL_HERDR_VERSION]: { assets: { [ASSET]: PINNED_URL }, sha256: { [ASSET]: sha(PINNED_BINARY) } } } });

/** The bodies a `download` serves by default: the manifest and the pinned stub binary. */
const STANDARD_BODIES: Readonly<Record<string, Buffer>> = { [HERDR_MANIFEST_URL]: Buffer.from(MANIFEST), [PINNED_URL]: PINNED_BINARY };

/** A `download` that serves `bodies` (the manifest and the pinned stub binary by default) and records each url it was asked for. */
function serving(bodies: Readonly<Record<string, Buffer>> = STANDARD_BODIES) {
  const asked: string[] = [];
  const download = async (url: string): Promise<Buffer> => {
    asked.push(url);
    const body = bodies[url];
    if (body === undefined) throw new Error("answered 404");
    return body;
  };
  return { download, asked };
}

/** The text of a program called `name` that logs its arguments to `log`, and prints `printed` for `--version`. */
const spy = (name: string, log: string, printed = ""): string => `#!/bin/sh\necho "${name} $*" >> "${log}"\n${printed === "" ? "" : `[ "$1" = "--version" ] && echo "${printed}"\n`}exit 1\n`;

/** A host: a home with a file in it, spies for the machine-wide programs first on PATH (the host's herdr prints the pin), and a working directory for the command. */
function hostMachine() {
  const work = temporaryDirectory("herdr-scratch-test-");
  const [bin, home, temporary, cwd] = ["bin", "home", "tmp", "cwd"].map((name) => join(work, name));
  const log = join(work, "spy.log");
  for (const directory of [bin, home, temporary, cwd]) mkdirSync(directory);
  writeFileSync(log, "");
  writeFileSync(join(home, ".hostrc"), "export PATH=/host\n");
  for (const name of MACHINE_WIDE) {
    writeFileSync(join(bin, name), spy(name, log, name === "herdr" ? `herdr ${TOOL_HERDR_VERSION}` : ""));
    chmodSync(join(bin, name), 0o755);
  }
  return { work, bin, home, temp: temporary, cwd, out: join(cwd, "out"), log, spied: () => readFileSync(log, "utf8").split("\n").filter((line) => line !== "") };
}

type Host = ReturnType<typeof hostMachine>;

/** The environment variables a run on the host changes. */
const HOST_VARIABLES = ["PATH", "HOME", "TMPDIR", "HERDR_INSTALL_DIR", "HERDR_SOCKET_PATH"] as const;

/** Runs `body` as a process on the `host`: its PATH, HOME, TMPDIR and HERDR_INSTALL_DIR are the host's, and are put back after. */
async function onHost<T>(host: Host, body: HostRun<T>): Promise<T> {
  const leave = enterHost(host);
  try {
    return await body();
  } finally {
    leave();
  }
}

/** Points this process's PATH, HOME, TMPDIR, HERDR_INSTALL_DIR and HERDR_SOCKET_PATH at the `host`. @returns what puts them back */
function enterHost(host: Host): Leave {
  const saved = HOST_VARIABLES.map((name) => process.env[name]);
  Object.assign(process.env, { PATH: `${host.bin}:${process.env.PATH ?? ""}`, HOME: host.home, TMPDIR: host.temp, HERDR_INSTALL_DIR: join(host.home, "host-herdr"), HERDR_SOCKET_PATH: "/host/herdr.sock" });
  return () => { for (const [index, name] of HOST_VARIABLES.entries()) { putBack(name, saved[index]); } };
}

/** Sets the variable `name` of this process's environment to `value`, or removes it when `value` is undefined. */
function putBack(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/** Whether `path` is `except` or in it. */
const isWithin = (path: string, except: string): boolean => except !== "" && (path === except || path.startsWith(`${except}/`));

/** The mode and text of the file at `path`, or "directory". */
const describe = (path: string): string => (statSync(path).isFile() ? `${(statSync(path).mode & 0o777).toString(8)} ${readFileSync(path, "utf8")}` : "directory");

/** Every file under `directory` with its mode and text, by relative path, leaving out the subtree `except`. */
function snapshot(directory: string, except = ""): Record<string, string> {
  const paths = (readdirSync(directory, { recursive: true }) as string[]).map((name) => join(directory, name)).filter((path) => !isWithin(path, except));
  return Object.fromEntries(paths.map((path) => [relative(directory, path), describe(path)]));
}

/** The scratch install's path under `out`. */
const scratchHerdr = (out: string): string => join(out, "machine", ".local", "bin", "herdr");

const lines = (result: ScratchResult): string[] => result.out.split("\n");

/** The herdr rows read with `which` and `version` for herdr, on Linux. */
const readRows = (which: string | null, version: string | null) => herdrRows({ which: () => which, herdrVersion: () => version, platform: "linux", arch: "x64", env: {} });

/** A download that fails: there is no network. */
const refusedDownload = async (): Promise<Buffer> => { throw new Error("no network"); };

test("HEY-19: on a host that has herdr on PATH, the command installs the pinned herdr on the scratch machine with onboard's own line, and the scratch binary prints herdr 0.9.3", async () => {
  const host = hostMachine();
  const stub = serving();
  const result = await onHost(host, () => main([host.out], { download: stub.download }));
  assert.equal(result.code, 0, `${result.out}\n${result.err ?? ""}`);
  assert.ok(lines(result).includes(`  ✓ Installed herdr v${TOOL_HERDR_VERSION}`), result.out);
  assert.ok(lines(result).includes(`    at ${scratchHerdr(host.out)}`), "onboard's detail line names the scratch path");
  assert.deepEqual(stub.asked, [HERDR_MANIFEST_URL, PINNED_URL]);
  const ran = runProgram(scratchHerdr(host.out), ["--version"]);
  assert.equal(ran.stdout.trim(), `herdr ${TOOL_HERDR_VERSION}`);
  assert.ok(lines(result).includes(`${scratchHerdr(host.out)} --version prints: herdr ${TOOL_HERDR_VERSION}`), result.out);
});

test("HEY-19: the host's HERDR_INSTALL_DIR does not move the scratch install", async () => {
  const host = hostMachine();
  await onHost(host, () => main([host.out], { download: serving().download }));
  assert.ok(existsSync(scratchHerdr(host.out)));
  assert.ok(!existsSync(join(host.home, "host-herdr")), "nothing was installed where the host's HERDR_INSTALL_DIR points");
});

test("HEY-19: doctor's herdr row and herdr version row are read against the scratch install, after onboard's line and the binary's version", async () => {
  const host = hostMachine();
  const result = await onHost(host, () => main([host.out], { download: serving().download }));
  assert.equal(result.code, 0);
  const printed = lines(result);
  const [installed, binary, row, versionRow] = [`  ✓ Installed herdr v${TOOL_HERDR_VERSION}`, `${scratchHerdr(host.out)} --version prints: `, `ok    herdr: ${scratchHerdr(host.out)}`, `ok    herdr version: herdr ${TOOL_HERDR_VERSION}, the version this release pins`]
    .map((text) => printed.findIndex((line) => line.startsWith(text)));
  assert.ok(installed >= 0 && installed < binary && binary < row && row < versionRow, `in order: ${[installed, binary, row, versionRow]}\n${result.out}`);
  assert.equal(versionRow, printed.length - 1, "the version row ends the output");
});

test("HEY-19: herdrRows is the herdr row and the version row, and a herdr that is not there is the failing herdr row alone", () => {
  assert.deepEqual(readRows("/s/herdr", "herdr 0.9.3\n").map(({ name, ok, warning }) => [name, ok, warning]), [["herdr", true, undefined], ["herdr version", true, undefined]]);
  const behind = readRows("/s/herdr", "herdr 0.9.1\n");
  assert.deepEqual(behind.map(({ name, ok, warning }) => [name, ok, warning]), [["herdr", true, undefined], ["herdr version", true, true]]);
  const missing = readRows(null, null);
  assert.deepEqual(missing.map(({ name, ok }) => [name, ok]), [["herdr", false]]);
  assert.equal(missing[0].fix, `run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, or by hand: \`${handInstallCommand("linux", "x64", {})}\``);
});

test("HEY-19: the host is left as it was: no spy is called, its herdr is the same file at the same version, and nothing is written outside out", async () => {
  const host = hostMachine();
  const hostHerdr = join(host.bin, "herdr");
  const version = runProgram(hostHerdr, ["--version"]).stdout.trim();
  assert.equal(version, `herdr ${TOOL_HERDR_VERSION}`);
  writeFileSync(host.log, "");
  const before = { stat: statSync(hostHerdr), text: readFileSync(hostHerdr, "utf8"), files: snapshot(host.work, host.out) };
  const result = await onHost(host, () => main([host.out], { download: serving().download }));
  assert.equal(result.code, 0, `${result.out}\n${result.err ?? ""}`);
  assert.deepEqual(host.spied(), [], "no spy recorded a call");
  const after = statSync(hostHerdr);
  assert.deepEqual([after.ino, after.mtimeMs, after.size], [before.stat.ino, before.stat.mtimeMs, before.stat.size]);
  assert.equal(readFileSync(hostHerdr, "utf8"), before.text);
  assert.deepEqual(snapshot(host.work, host.out), before.files, "the host's files, its home and its temp directory are as they were");
  assert.deepEqual(readdirSync(host.out), ["machine"], "the scratch machine is all it wrote in out");
  assert.ok(!existsSync(join(host.home, ".local")) && !existsSync(join(host.home, ".bashrc")) && !existsSync(join(host.home, ".zshrc")), "no install dir and no shell rc file in the host's home");
});

test("HEY-19: a download that cannot be made fails the command: exit 1, onboard's refusal line with the reason and the hand command, and no herdr row", async () => {
  const host = hostMachine();
  const result = await onHost(host, () => main([host.out], { download: refusedDownload }));
  assert.equal(result.code, 1);
  const refusal = lines(result).filter((line) => line.includes("herdr was not installed:"));
  assert.equal(refusal.length, 1, result.out);
  assert.match(refusal[0], /herdr was not installed: .*no network/);
  assert.ok(result.out.includes(handInstallCommand(process.platform, process.arch, { PATH: "" })), "the hand command is printed");
  assert.ok(!/^ok\s+herdr/m.test(result.out) && !result.out.includes("--version prints:"), `no row and no version is read\n${result.out}`);
  assert.ok(lines(result).every((line) => !line.includes("Installed herdr")));
  assert.ok(!existsSync(scratchHerdr(host.out)), "nothing is installed");
  assert.match(result.err ?? "", /stopped at herdr/);
});

test("HEY-19: a binary that is not the pin is never installed, so the command fails with onboard's refusal and no row", async () => {
  const host = hostMachine();
  const other = printing("0.9.9");
  const manifest = JSON.stringify({ releases: { [TOOL_HERDR_VERSION]: { assets: { [ASSET]: PINNED_URL }, sha256: { [ASSET]: sha(other) } } } });
  const stub = serving({ [HERDR_MANIFEST_URL]: Buffer.from(manifest), [PINNED_URL]: other });
  const result = await onHost(host, () => main([host.out], { download: stub.download }));
  assert.equal(result.code, 1);
  assert.match(result.out, /herdr was not installed: the download prints "herdr 0\.9\.9", not herdr 0\.9\.3/);
  assert.ok(!existsSync(scratchHerdr(host.out)));
  assert.ok(!/^ok\s+herdr/m.test(result.out));
});

test("HEY-19: a directory that is not empty is refused with exit 2 before anything is downloaded, and its files are kept", async () => {
  const host = hostMachine();
  mkdirSync(host.out);
  writeFileSync(join(host.out, "herdr"), "left over");
  const stub = serving();
  const result = await onHost(host, () => main([host.out], { download: stub.download }));
  assert.equal(result.code, 2);
  assert.match(result.err ?? "", /is not empty/);
  assert.deepEqual(stub.asked, []);
  assert.deepEqual(readdirSync(host.out), ["herdr"]);
  writeFileSync(join(host.work, "a-file"), "");
  const fileOutcome = await main([join(host.work, "a-file")], { download: stub.download });
  assert.equal(fileOutcome.code, 2, "a file is not a directory");
});

test("HEY-19: an empty directory is the scratch machine's directory", async () => {
  const host = hostMachine();
  mkdirSync(host.out);
  const result = await onHost(host, () => main([host.out], { download: serving().download }));
  assert.equal(result.code, 0, `${result.out}\n${result.err ?? ""}`);
});

test("HEY-19: no directory, two, an empty name and a flag are exit 2 with the usage", async () => {
  for (const argv of [[], ["a", "b"], [""], ["--out"]]) {
    const result = await main(argv, { download: serving().download });
    assert.deepEqual([result.code, result.out, result.err?.startsWith("usage: atomaut onboard:herdr-check <dir>")], [2, "", true], JSON.stringify(argv));
  }
});

test("HEY-19: through the launcher, `onboard:herdr-check` with no directory prints the usage on standard error and exits 2", () => {
  const host = hostMachine();
  const ran = spawnSync(process.execPath, [BIN, "onboard:herdr-check"], { env: { HOME: host.home, PATH: process.env.PATH ?? "" }, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
  assert.deepEqual([ran.status, ran.stdout, ran.stderr.startsWith("usage: atomaut onboard:herdr-check <dir>")], [2, "", true], ran.stderr);
});

test("HEY-19: the scratch binary runs with the scratch PATH and none of the host's HERDR_* variables", async () => {
  const host = hostMachine();
  const probe = Buffer.from(`#!/bin/sh\necho "herdr ${TOOL_HERDR_VERSION}"\necho "socket=[$HERDR_SOCKET_PATH] install=[$HERDR_INSTALL_DIR] path=[$PATH]"\n`);
  const bodies = { [HERDR_MANIFEST_URL]: Buffer.from(JSON.stringify({ releases: { [TOOL_HERDR_VERSION]: { assets: { [ASSET]: PINNED_URL }, sha256: { [ASSET]: sha(probe) } } } })), [PINNED_URL]: probe };
  const result = await onHost(host, () => main([host.out], { download: serving(bodies).download }));
  assert.equal(result.code, 0, `${result.out}\n${result.err ?? ""}`);
  const scratchPath = [join(host.out, "machine", "bin"), join(host.out, "machine", ".local", "bin")].join(":");
  assert.ok(result.out.includes(`socket=[] install=[] path=[${scratchPath}]`), result.out);
});

test("HEY-19: a directory with the PATH separator in its name is refused with exit 2 before anything is downloaded", async () => {
  const host = hostMachine();
  const stub = serving();
  const result = await main([join(host.cwd, "a:b")], { download: stub.download });
  assert.equal(result.code, 2);
  assert.match(result.err ?? "", /PATH separator/);
  assert.deepEqual([stub.asked, readdirSync(host.cwd)], [[], []]);
});
