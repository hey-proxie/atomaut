/** The lab-job read over a real `ps` process that prints more than node takes by default. What a listing means is in `org-health-queued-lab-jobs.test.ts`. */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { readDispatchedLabJobs } from "../../work-gate/lab-job-orders.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const PATH_BEFORE = process.env.PATH;
const TWO_MEGABYTES = 2 * 1024 * 1024;

afterEach(() => { process.env.PATH = PATH_BEFORE; });

test("a listing of 2 MB, as a host whose test runs name every file prints, is read to its end", () => {
  const bin = temporaryDirectory("long-ps-");
  const listing = join(bin, "listing");
  writeFileSync(listing, `rstest run ${"a".repeat(TWO_MEGABYTES)}\nansible-playbook -i hosts ansible/lab-job.yml -e job=last-one\n`);
  writeFileSync(join(bin, "ps"), `#!/bin/sh\nexec cat '${listing}'\n`, { mode: 0o755 });
  process.env.PATH = [bin, PATH_BEFORE].join(delimiter);
  assert.equal(readDispatchedLabJobs().length, 1);
});
