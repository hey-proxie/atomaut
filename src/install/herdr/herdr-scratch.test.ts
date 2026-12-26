// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the manifest is served by a stub `download`, every case is refused before a program would run, and the rows are read from plain answers
/** HEY-19: what `atomaut onboard:herdr-check <dir>` refuses, and the rows it prints (`herdr-scratch.e2e.test.ts` installs and runs the stub binary). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handInstallCommand, TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { main } from "./herdr-scratch.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { serving, hostMachine, onHost, scratchHerdr, lines, readRows, refusedDownload } from "./herdr-scratch.test.support.ts";

test("HEY-19: herdrRows is the herdr row and the version row, and a herdr that is not there is the failing herdr row alone", () => {
  assert.deepEqual(readRows("/s/herdr", "herdr 0.9.3\n").map(({ name, ok, warning }) => [name, ok, warning]), [["herdr", true, undefined], ["herdr version", true, undefined]]);
  const behind = readRows("/s/herdr", "herdr 0.9.1\n");
  assert.deepEqual(behind.map(({ name, ok, warning }) => [name, ok, warning]), [["herdr", true, undefined], ["herdr version", true, true]]);
  const missing = readRows(null, null);
  assert.deepEqual(missing.map(({ name, ok }) => [name, ok]), [["herdr", false]]);
  assert.equal(missing[0].fix, `run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, or by hand: \`${handInstallCommand("linux", "x64", {})}\``);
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

test("HEY-19: no directory, two, an empty name and a flag are exit 2 with the usage", async () => {
  for (const argv of [[], ["a", "b"], [""], ["--out"]]) {
    const result = await main(argv, { download: serving().download });
    assert.deepEqual([result.code, result.out, result.err?.startsWith("usage: atomaut onboard:herdr-check <dir>")], [2, "", true], JSON.stringify(argv));
  }
});

test("HEY-19: a directory with the PATH separator in its name is refused with exit 2 before anything is downloaded", async () => {
  const host = hostMachine();
  const stub = serving();
  const result = await main([join(host.cwd, "a:b")], { download: stub.download });
  assert.equal(result.code, 2);
  assert.match(result.err ?? "", /PATH separator/);
  assert.deepEqual([stub.asked, readdirSync(host.cwd)], [[], []]);
});

/** The downloaded `file` answers the pin, so the install places it, and the placed `herdr` then prints an older version. */
const scratchPrintsOld: StandIn = ({ file }) => {
  if (file === "herdr.download") return { stdout: `herdr ${TOOL_HERDR_VERSION}\n` };
  return file === "herdr" ? { stdout: "herdr 0.9.1\n" } : undefined;
};

test("HEY-19: a scratch herdr that prints another version than the pin fails the command, naming what it printed", async () => {
  const host = hostMachine();
  const result = await onHost(host, () => answeringPrograms(scratchPrintsOld, () => main([host.out], { download: serving().download })));
  assert.equal(result.code, 1);
  assert.match(result.err ?? "", /the scratch herdr prints "herdr 0\.9\.1", not herdr/);
});
