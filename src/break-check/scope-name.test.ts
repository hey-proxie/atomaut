/** HEY-439: the names of break-check's scopes */
import assert from "node:assert/strict";
import { test } from "node:test";

import { scopeNameOf } from "./scope-name.ts";

test("HEY-439: a scope of a ticket's run is named after the run, and any other after break-check", () => {
  const run = { since: 5, pid: 12 };
  assert.equal(scopeNameOf({ ...run, unit: "the-run" }, 3), "the-run-cmd-5123-break-check.scope");
  assert.equal(scopeNameOf({ ...run, unit: undefined }, 3), "atomaut-break-check-12-3.scope");
});

test("HEY-501: inside a command's scope a copy's name starts with that scope's, and keeps the shape the monitoring rules match", () => {
  const run = { unit: "agent-org-run-HEY_1", since: 5, pid: 12 };
  const name = scopeNameOf({ ...run, cgroup: "/user.slice/agent-org-runs.slice/agent-org-run-HEY_1-cmd-999.scope" }, 3);
  assert.equal(name, "agent-org-run-HEY_1-cmd-999123-break-check.scope");
  assert.match(name, /-cmd-\d+-break-check\.scope$/);
  assert.equal(scopeNameOf({ ...run, cgroup: "/user.slice/agent-org-run-HEY_1-77.scope" }, 3), "agent-org-run-HEY_1-cmd-5123-break-check.scope");
  assert.equal(scopeNameOf({ ...run, unit: undefined, cgroup: "" }, 3), "atomaut-break-check-12-3.scope");
});
