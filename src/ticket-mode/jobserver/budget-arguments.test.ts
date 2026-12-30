/** HEY-526: `--min-jobs` goes with `--elastic`, and not with `--single` */
import assert from "node:assert/strict";
import { test } from "node:test";

import { requestOf } from "./budget-arguments.ts";

test("HEY-526: --elastic takes a --min-jobs, which --single still does not", () => {
  const run = ["run", "--name=x", "--jobs=4", "--min-jobs=1"];
  const elastic = requestOf([...run, "--elastic", "--", "make"]);
  assert.ok(typeof elastic !== "string");
  assert.deepEqual([elastic.minJobs, elastic.elastic], [1, true]);
  assert.equal(requestOf([...run, "--single", "--", "make"]), "--min-jobs and --single do not go together");
});

test("HEY-616: --own-jobs says the --jobs of a run are atomaut's own", () => {
  const request = requestOf(["run", "--name=x", "--own-jobs", "--jobs=4", "--", "make"]);
  assert.ok(typeof request !== "string");
  assert.equal(request.ownJobs, true);
});
