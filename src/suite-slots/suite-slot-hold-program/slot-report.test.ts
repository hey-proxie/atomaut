import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { OVERRUNS_LOG, RUNS_LOG, WAITS_LOG } from "../suite-slot-record/slot-folder.ts";
import { slotReport } from "./slot-report.ts";

const fresh = (name: string): string => temporaryDirectoryForFile(`${name}-`);

/** The time `hoursAgo` hours before now, as an ISO string. */
const at = (hoursAgo: number): string => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();

/** A line of the waits log for a wait of `ms` that ended now. */
const waited = (ms: number): string => `${new Date().toISOString()}\t1\t/w\t${ms}\t0\tb\n`;

describe("every acquire is recorded, and `report` reads it", () => {
  test("the report reads only its window, and counts a suite that ran outside a slot into the most at one moment", () => {
    const directory = fresh("report");
    writeFileSync(join(directory, RUNS_LOG), `${at(30)}\t0\t1\t2\t5\told\n${at(2)}\t0\t2\t2\t1\ta\n${at(1)}\t1\t3\t1\t0\tb\n`);
    writeFileSync(join(directory, WAITS_LOG), `${at(30)}\t1\t/w\t999000\t0\told\n${at(1)}\t3\t/w\t65000\t1\tb\n`);
    const report = slotReport({ dir: directory, hours: 24 });
    assert.match(report, /slotted runs: 2\nmost slots held at one moment: 2\nmost suites at one moment, with those outside a slot: 3 /);
    assert.match(report, /runs that waited: 1, the longest 1m05s\n/);
  });

  test("the longest wait the report names is the longest, wherever it stands in the log", () => {
    const directory = fresh("longest");
    writeFileSync(join(directory, WAITS_LOG), [5000, 65_000, 9000].map(waited).join(""));
    assert.match(slotReport({ dir: directory, hours: 1 }), /runs that waited: 3, the longest 1m05s\n/);
  });

  test("the report counts and lists the runs ended at the ceiling in its window", () => {
    const directory = fresh("ended-report");
    const recent = at(1);
    writeFileSync(join(directory, OVERRUNS_LOG), `${at(30)}\t1\t3600000\t0\told\n${recent}\t42\t3600000\t1\tticket HEY-1 · rstest\n`);
    const report = slotReport({ dir: directory, hours: 24 });
    assert.ok(report.includes(`runs ended at the ceiling: 1\nended at the ceiling: ${recent}, pid 42, slot 1, \`ticket HEY-1 · rstest\`\n`), report);
  });
});
