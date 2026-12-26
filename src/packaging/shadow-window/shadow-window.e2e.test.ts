// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the children run candidate modules this file's scratch directory holds; nothing reaches GitHub or the network
/**
 * The shadow window's runner with its real child: what only a process shows (an exit, a crash, the hop over stdin). The rest is in `shadow-window.test.ts`, over a candidate answered in process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { main, shadowTick } from "../../shadow-window-program.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { lines, rig, T1, withRig, writeClosingsTick, writeTick } from "./shadow-window.test.support.ts";
import type { Rig } from "./shadow-window.test.support.types.ts";

const RUNNER = new URL("../../shadow-window.ts", import.meta.url);

test("the command line records a tick, says QUIET when there is none, and exits 2 on a refusal", async () => {
  const fixture = rig();
  try {
    await assertCommandLine(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

/**
 * The first run is a real start, which also shows the real child; the program says the rest the same way in this process.
 * @param fixture the scratch live directory the runs are made over
 */
async function assertCommandLine(fixture: Rig): Promise<void> {
  writeTick(fixture.live, T1, ["a"]);
  const flags = (copy: string) => [`--live-dir=${fixture.live}`, `--copy-dir=${copy}`, `--record=${fixture.record}`, `--candidate=${fixture.candidate("identical")}`];
  const first = spawnSync(process.execPath, [fileURLToPath(RUNNER), ...flags(fixture.copy)], { encoding: "utf8" });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^RECORDED tick \d+ .*: 0 difference\(s\)/);
  const here = (copy: string) => inProcess(asProgram(RUNNER, flags(copy), main));
  const copied = await here(fixture.copy);
  assert.match(copied.stdout, /^QUIET/);
  const refused = await here(fixture.live);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /REFUSING/);
}

for (const [name, exit] of [["exitsThree", 3], ["throws", 1]] as const) {
  test(`a candidate that fails (${name}) is recorded as a difference naming the exit, not swallowed and not a crash`, () => {
    withRig((fixture) => {
      writeTick(fixture.live, T1, ["a"]);
      const result = shadowTick({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate(name) });
      assert.equal(result.status, "RECORDED");
      const [record] = lines(fixture.record);
      assert.equal(record.candidateExit, exit);
      assert.equal(record.candidate, null);
      assert.equal(record.differences.length, 1);
      assert.equal(record.differences[0].causeKey, `candidate-exit:${exit}`);
      assert.ok(name !== "throws" || record.differences[0].error.includes("candidate blew up"), "the failure's own words are kept");
    });
  });
}

test("a TAGGED tick reaches the candidate with its Map restored: the revive happens inside the child, so the Map survives the stdin hop (#2858)", () => {
  withRig((fixture) => {
    writeClosingsTick(fixture.live, { tagged: true });
    shadowTick({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("needsClosingsMap") });
    const [record] = lines(fixture.record);
    assert.equal(record.candidateExit, 0, `the candidate saw a Map: ${record.differences[0]?.error ?? ""}`);
    assert.equal(record.candidate.length, 1, "the blocker-cleared order the Map carries was made");
    assert.deepEqual(record.differences, []);
  });
});
