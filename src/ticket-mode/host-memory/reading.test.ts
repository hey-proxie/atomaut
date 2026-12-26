// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the files are text in a throwaway folder; nothing is spawned
/** HEY-141: `/proc/meminfo` is parsed, the runs' cgroup is read where a test names it, and a run is called by its key */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MEMINFO_ENV } from "../../host/spawn-memory-floor.ts";
import { liveMemorySeams, parseMeminfo, RUNS_CGROUP_ENV } from "./reading.ts";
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
  const root = temporaryDirectory("host-memory-");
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
  for (const line of ["MemTotal", "MemAvailable", "SwapTotal", "SwapFree"]) assert.equal(parseMeminfo(MEMINFO.replace(line, () => `No${line}`)), null, line);
});

test("HEY-141: the seams read the files a test names in place of the machine's", async () => {
  const seams = host({ "agent-org-run-HEY_1-1.scope": "1000\n" });
  assert.equal(await seams.meminfo(), MEMINFO);
  assert.deepEqual(await seams.list((await seams.sliceDir())!), ["agent-org-run-HEY_1-1.scope", "memory.current"]);
});

test("HEY-141: a run is called by its ticket's key where its unit holds one, else by its unit", () => {
  assert.equal(runLabel({ unit: "agent-org-run-HEY_114" }), "HEY-114");
  assert.equal(runLabel({ unit: "agent-org-run-publish" }), "agent-org-run-publish");
  assert.equal(runLabel({ unit: "agent-org-run-x" }), "agent-org-run-x");
});
