// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the manifest and the binary are served by a stub `download`; nothing reaches herdr.dev or GitHub, and the only programs run are the stub herdr scripts and the spies
/** HEY-19: `atomaut onboard:herdr-check <dir>` puts the pinned herdr on a scratch machine with onboard's own step, reads doctor's herdr rows there, and leaves the host as it was. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { HERDR_MANIFEST_URL, TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { main } from "./herdr-scratch.ts";
import { runProgram } from "../programs/plugin-install.ts";
import { ASSET, PINNED_URL, printing, sha, serving, hostMachine, onHost, snapshot, scratchHerdr, lines } from "./herdr-scratch.test.support.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
/**
 * The one ordinary run, shared by the cases that only read what it left: an empty `out` on a host that has herdr on PATH and spies for the machine-wide programs, with the host read before it.
 */
const installedOnce = (): ReturnType<typeof install> => (cache.run ??= install());
const cache: { run?: ReturnType<typeof install> } = {};

/** The install itself. */
async function install() {
  const host = hostMachine(temporaryDirectoryForFile("herdr-scratch-once-"));
  mkdirSync(host.out);
  const hostHerdr = join(host.bin, "herdr");
  const version = runProgram(hostHerdr, ["--version"]).stdout.trim();
  writeFileSync(host.log, "");
  const before = { stat: statSync(hostHerdr), text: readFileSync(hostHerdr, "utf8"), files: snapshot(host.work, host.out) };
  const stub = serving();
  const result = await onHost(host, () => main([host.out], { download: stub.download }));
  return { host, hostHerdr, version, before, stub, result };
}

test("HEY-19: on a host that has herdr on PATH, the command installs the pinned herdr on the scratch machine with onboard's own line, and the scratch binary prints herdr 0.9.3", async () => {
  const { host, stub, result } = await installedOnce();
  assert.equal(result.code, 0, `${result.out}\n${result.err ?? ""}`);
  assert.ok(lines(result).includes(`  ✓ Installed herdr v${TOOL_HERDR_VERSION}`), result.out);
  assert.ok(lines(result).includes(`    at ${scratchHerdr(host.out)}`), "onboard's detail line names the scratch path");
  assert.deepEqual(stub.asked, [HERDR_MANIFEST_URL, PINNED_URL]);
  const ran = runProgram(scratchHerdr(host.out), ["--version"]);
  assert.equal(ran.stdout.trim(), `herdr ${TOOL_HERDR_VERSION}`);
  assert.ok(lines(result).includes(`${scratchHerdr(host.out)} --version prints: herdr ${TOOL_HERDR_VERSION}`), result.out);
});

test("HEY-19: the host's HERDR_INSTALL_DIR does not move the scratch install", async () => {
  const { host } = await installedOnce();
  assert.ok(existsSync(scratchHerdr(host.out)));
  assert.ok(!existsSync(join(host.home, "host-herdr")), "nothing was installed where the host's HERDR_INSTALL_DIR points");
});

test("HEY-19: doctor's herdr row and herdr version row are read against the scratch install, after onboard's line and the binary's version", async () => {
  const { host, result } = await installedOnce();
  assert.equal(result.code, 0);
  const printed = lines(result);
  const [installed, binary, row, versionRow] = [`  ✓ Installed herdr v${TOOL_HERDR_VERSION}`, `${scratchHerdr(host.out)} --version prints: `, `ok    herdr: ${scratchHerdr(host.out)}`, `ok    herdr version: herdr ${TOOL_HERDR_VERSION}, the version this release pins`]
    .map((text) => printed.findIndex((line) => line.startsWith(text)));
  assert.ok(installed >= 0 && installed < binary && binary < row && row < versionRow, `in order: ${[installed, binary, row, versionRow]}\n${result.out}`);
  assert.equal(versionRow, printed.length - 1, "the version row ends the output");
});


test("HEY-19: the host is left as it was: no spy is called, its herdr is the same file at the same version, and nothing is written outside out", async () => {
  const { host, hostHerdr, version, before, result } = await installedOnce();
  assert.equal(version, `herdr ${TOOL_HERDR_VERSION}`);
  assert.equal(result.code, 0, `${result.out}\n${result.err ?? ""}`);
  assert.deepEqual(host.spied(), [], "no spy recorded a call");
  const after = statSync(hostHerdr);
  assert.deepEqual([after.ino, after.mtimeMs, after.size], [before.stat.ino, before.stat.mtimeMs, before.stat.size]);
  assert.equal(readFileSync(hostHerdr, "utf8"), before.text);
  assert.deepEqual(snapshot(host.work, host.out), before.files, "the host's files, its home and its temp directory are as they were");
  assert.deepEqual(readdirSync(host.out), ["machine"], "the scratch machine is all it wrote in out");
  assert.ok(!existsSync(join(host.home, ".local")) && !existsSync(join(host.home, ".bashrc")) && !existsSync(join(host.home, ".zshrc")), "no install dir and no shell rc file in the host's home");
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


test("HEY-19: an empty directory is the scratch machine's directory", async () => {
  const { result } = await installedOnce();
  assert.equal(result.code, 0, `${result.out}\n${result.err ?? ""}`);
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
