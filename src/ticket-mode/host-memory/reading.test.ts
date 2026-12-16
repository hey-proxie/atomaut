// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the files are text in a throwaway folder; nothing is spawned
/** HEY-141: the memory reading parses `/proc/meminfo` and sums each run's scopes, and says why when it cannot */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { MEMINFO_ENV } from "../../spawn-memory-floor.ts";
import { liveMemorySeams, parseMeminfo, readMemory, RUNS_CGROUP_ENV } from "./reading.ts";
import { runLabel } from "./words.ts";

const MEMINFO = `MemTotal:       31457280 kB
MemFree:         1048576 kB
MemAvailable:   11953766 kB
SwapCached:            0 kB
SwapTotal:       8388608 kB
SwapFree:        8283750 kB
`;

/** A file of `meminfo` and a runs' slice directory, with each scope's `memory.current` as `scopes` say (null: the scope has no such file). */
function host(scopes: Readonly<Record<string, string | null>>, meminfo: string = MEMINFO) {
  const root = tmpDir("host-memory-");
  const slice = join(root, "agent-org-runs.slice");
  mkdirSync(slice);
  writeFileSync(join(slice, "memory.current"), "999\n");
  writeFileSync(join(root, "meminfo"), meminfo);
  for (const [name, current] of Object.entries(scopes)) {
    mkdirSync(join(slice, name));
    if (current !== null) writeFileSync(join(slice, name, "memory.current"), current);
  }
  return liveMemorySeams({ [MEMINFO_ENV]: join(root, "meminfo"), [RUNS_CGROUP_ENV]: slice });
}

test("HEY-141: the host's figures are read from meminfo, in bytes", () => {
  assert.deepEqual(parseMeminfo(MEMINFO), { totalBytes: 31457280 * 1024, availableBytes: 11953766 * 1024, swapTotalBytes: 8388608 * 1024, swapFreeBytes: 8283750 * 1024 });
  for (const line of ["MemTotal", "MemAvailable", "SwapTotal", "SwapFree"]) assert.equal(parseMeminfo(MEMINFO.replace(line, `No${line}`)), null, line);
});

test("HEY-141: a run's memory is its own scope's and its heavy commands', the largest run first; other units are no run's", async () => {
  const reading = await readMemory(host({
    "agent-org-run-HEY_114-1797.scope": "1000\n",
    "agent-org-run-HEY_114-cmd-123.scope": "5000\n",
    "agent-org-run-HEY_141-1798.scope": "4000\n",
    "agent-org-run-HEY_9-1.scope": null,
    "session-3.scope": "9000\n",
  }));
  assert.ok(!("unavailable" in reading));
  assert.deepEqual(reading.runs, [{ unit: "agent-org-run-HEY_114", bytes: 6000 }, { unit: "agent-org-run-HEY_141", bytes: 4000 }]);
});

test("HEY-141: a slice that cannot be listed costs only the runs", async () => {
  const seams = { ...host({}), sliceDir: async () => "/nowhere/agent-org-runs.slice" };
  const reading = await readMemory(seams);
  assert.ok(!("unavailable" in reading));
  assert.deepEqual([reading.runs, reading.totalBytes], [[], 31457280 * 1024]);
  const unnamed = await readMemory({ ...seams, sliceDir: async () => { throw new Error("no bus"); } });
  assert.ok(!("unavailable" in unnamed) && unnamed.runs.length === 0);
});

test("HEY-141: an unreadable or incomplete meminfo is no reading, with why", async () => {
  const missing = await readMemory(liveMemorySeams({ [MEMINFO_ENV]: "/nowhere/meminfo", [RUNS_CGROUP_ENV]: "/nowhere" }));
  assert.match("unavailable" in missing ? missing.unavailable : "", /^the memory figures could not be read \(ENOENT/);
  assert.deepEqual(await readMemory(host({}, "MemTotal: 1 kB\n")), { unavailable: "the memory figures lack MemTotal, MemAvailable, SwapTotal or SwapFree" });
});

test("HEY-141: a run is called by its ticket's key where its unit holds one, else by its unit", () => {
  assert.equal(runLabel({ unit: "agent-org-run-HEY_114" }), "HEY-114");
  assert.equal(runLabel({ unit: "agent-org-run-publish" }), "agent-org-run-publish");
  assert.equal(runLabel({ unit: "agent-org-run-x" }), "agent-org-run-x");
});
