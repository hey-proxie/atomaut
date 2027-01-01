/** HEY-690: the figures of the line for GitHub's jobs that go to the host's monitoring */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lineSamples } from "./figures.ts";
import { lineAt, MIN } from "./line.test.support.ts";
import type { OrganisationLine } from "./line.types.ts";
import { afterReading, judged } from "./state.ts";

const NOW = 1000 * MIN;
const held = judged(afterReading(undefined, lineAt(NOW, [35, 20, 1]), NOW), 15);
const samplesOf = (organisation: OrganisationLine) => lineSamples("box", { organisations: { a11ign: organisation }, repositories: {}, minutes: 15 })
  .map(({ labels: { __name__: name, host, organisation: of, state }, value }) => [name, host, of, state, value]);

test("HEY-690: a whole reading sends the jobs, the longest wait, whether it holds and when it was read", () => {
  assert.deepEqual(samplesOf(held), [
    ["atomaut_github_line_holding", "box", "a11ign", undefined, 1],
    ["atomaut_github_line_read_at_seconds", "box", "a11ign", undefined, NOW / 1000],
    ["atomaut_github_jobs", "box", "a11ign", "waiting", 3],
    ["atomaut_github_jobs", "box", "a11ign", "running", 20],
    ["atomaut_github_job_wait_longest_seconds", "box", "a11ign", undefined, 35 * 60],
  ]);
});

test("HEY-690: while the reading is unknown no count of jobs and no wait is sent", () => {
  assert.deepEqual(samplesOf(afterReading(held, null, NOW + MIN)).map(([name]) => name), ["atomaut_github_line_holding", "atomaut_github_line_read_at_seconds"]);
  assert.deepEqual(samplesOf(afterReading(undefined, null, NOW)), [["atomaut_github_line_holding", "box", "a11ign", undefined, 0]]);
});
