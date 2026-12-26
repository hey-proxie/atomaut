// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the service manager, the logs and the sample file are stand-ins; `doctor` reads this checkout's version with `git tag`
/** HEY-374: the whole `doctor` report has a row for a service that keeps restarting. It runs every row, and one of them starts git, so it is not a unit test. */
import { test } from "node:test";
import assert from "node:assert/strict";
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
  assert.equal(row!.ok, false);
  assert.match(row!.detail, /restarted 58 times in the last hour/);
  assert.match(row!.fix!, /^read .*listener\.log; .*atomaut start listener.*atomaut stop listener/);
  assert.equal(row!.repair, undefined);
});
