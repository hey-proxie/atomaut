/** HEY-374: the whole `doctor` report has a row for a service that keeps restarting. It runs every row, and one of them starts git, so it is not a unit test. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { diagnose } from "../doctor/diagnose.ts";
import { dependencies as doctorDependencies } from "../doctor/fake-machine-fixture.ts";
import { restartingServices } from "./finding.ts";
import { machine } from "./restart-watch-fixture.ts";

test("doctor has one failing row for a service that keeps restarting, naming the log and the commands", async () => {
  const made = machine({ listener: 1 });
  made.update(0, {});
  made.update(10, { listener: 59 });
  const checks = await diagnose(doctorDependencies({ restartingServices: () => restartingServices(made.seams) }));
  const row = checks.find(({ name }) => name === "listener restarts");
  assert.equal(present(row, "the listener restarts doctor row").ok, false);
  assert.match(present(row, "the listener restarts doctor row").detail, /restarted 58 times in the last hour/);
  assert.match(present(present(row, "the listener restarts doctor row").fix, "the fix command of the listener restarts row"), /^read .*listener\.log; .*atomaut start listener.*atomaut stop listener/);
  assert.equal(present(row, "the listener restarts doctor row").repair, undefined);
});
