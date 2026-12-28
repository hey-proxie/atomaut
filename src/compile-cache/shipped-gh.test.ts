/** HEY-320: the janitor's unit reaches no `gh` spawn. A file of its own: the analysis needs git history, which the acceptance run has not got. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseHostConfig, parseUnitsDeclaration } from "../host/host-config.ts";
import { unitsSpendingGh } from "../host-units/host-drift-findings-and-notes/gh-spawn-reach.ts";

const DEPS = {
  host: parseHostConfig(JSON.stringify({
    schema: 1, home: "/srv/ci", binDir: "/srv/ci/bin", primary: "acme",
    projects: [{ id: "acme", checkout: "/srv/ci/repos/widgets" }],
    gh: { workers: "/srv/ci/workers", leads: "/srv/ci/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "x1", role: "lead" }] },
  })),
  units: parseUnitsDeclaration(JSON.stringify({ units: { prefix: "acme-", boardReportWorkflow: "daily.yml", own: [] } })),
  projectUnitsDir: "",
};

test("the janitor's service reaches no gh", () => {
  assert.equal(unitsSpendingGh(DEPS).some((spending) => spending.unit === "acme-compile-cache-prune.service"), false);
});
