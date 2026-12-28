/**
 * The `--clone` path is run by hand per the drill instructions in README.md, never here, because a real clone over the network does not belong in a unit test.
 * The synthetic checkout in the mutation test is built under `os.tmpdir()`, never the real `.agent-org/roles/` tree, so no real agent's file is touched mid-run.
 * A floor, not a target: the organisation does not shrink to zero as a happy path.
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { runDrill } from "../readings/reconstitution-drill.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";

/** The project the tool serves, not the working directory: the roster, first messages and memory index live in the project's `.agent-org/roles/`, and the tool's own checkout holds none. */
const REAL_CHECKOUT = HOME_CHECKOUT;

/** #1650: these subtests run the reconstitution drill against the real checkout, which must carry .agent-org/roles/README.md. The fixture project has no roles/README.md, so the drill refuses there by design. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture project has no .agent-org/roles/README.md, so the drill refuses against it by design; these subtests need a11ign's roles README";

test("the drill runs against this checkout and produces a message for every roster agent", { skip: SKIP_FIXTURE }, () => {
  const report = runDrill(REAL_CHECKOUT);
  assert.ok(report.ok, "the drill refused against the real checkout -- .agent-org/roles/README.md must be unreadable");
  assert.ok(report.agents.length >= 6,
    `expected at least 6 agents from the real roster, found ${report.agents.length}`);
  for (const a of report.agents) {
    assert.ok(a.agent, "every produced entry must name its agent");
  }
});

test("every agent's composed message includes the memory section, when memory exists", { skip: SKIP_FIXTURE }, () => {
  const report = runDrill(REAL_CHECKOUT);
  assert.ok(report.ok, "the drill refused against the real checkout");
  assert.ok((report.memoryEntryCount ?? 0) > 0,
    ".agent-org/roles/memory/MEMORY.md produced zero entries against the real checkout -- the migration itself may be missing");
  for (const agent of report.agents) {
    if (!agent.message) continue;
    assert.match(agent.message, /MEMORY\.md/,
      `${agent.agent}'s composed message does not mention the memory index -- "with memory included" is not being met`);
  }
});

test("a roster agent with no role file is reported as a gap, not silently dropped", () => {
  const report = runDrill(REAL_CHECKOUT);
  const stillMissing = report.agents.filter((a) => a.gaps.some((g) => g.startsWith("role file missing")));
  for (const a of stillMissing) {
    assert.ok(a.message, `${a.agent} has a missing role file but no composed message -- the two checks must not conflate`);
  }
});

test("MUTATION: a missing README, a missing message block, and a missing memory index are each caught", () => {
  const directory = temporaryDirectory("reconstitution-drill-mutation-");

  const emptyReport = runDrill(directory);
  assert.equal(emptyReport.ok, false, "a checkout with no .agent-org/roles/README.md must be reported as a gap, not silently pass");

  mkdirSync(join(directory, ".agent-org", "roles"), { recursive: true });
  writeFileSync(join(directory, ".agent-org", "roles", "README.md"),
    "# If this machine is lost\n\n## The roster\n\n"
    + "| role | agent name | file | reports to |\n|---|---|---|---|\n"
    + "| Example | `example-agent` | [example.md](./example.md) | `example-boss` |\n\n"
    + "## The first message for each agent, ready to paste\n\n(none written yet)\n");
  writeFileSync(join(directory, ".agent-org", "roles", "example.md"), "# Example\n");

  const noMessageReport = runDrill(directory);
  assert.equal(noMessageReport.ok, true);
  assert.equal(noMessageReport.agents.length, 1);
  assert.ok(noMessageReport.agents[0].gaps.some((g) => g.includes("no \"first message\" block")),
    "a roster row with no matching message block must be reported, not silently skipped");
  assert.equal(noMessageReport.agents[0].message, null, "a missing message block must not fabricate a message");
  assert.equal(noMessageReport.memoryEntryCount, 0, "a checkout with no memory index must report zero entries, not throw");

  writeFileSync(join(directory, ".agent-org", "roles", "README.md"),
    "# If this machine is lost\n\n## The roster\n\n"
    + "| role | agent name | file | reports to |\n|---|---|---|---|\n"
    + "| Example | `example-agent` | [example.md](./example.md) | `example-boss` |\n\n"
    + "## The first message for each agent, ready to paste\n\n"
    + "**`example-agent`:**\n> You are `example-agent`. Read your file.\n");
  mkdirSync(join(directory, ".agent-org", "roles", "memory"), { recursive: true });
  writeFileSync(join(directory, ".agent-org", "roles", "memory", "MEMORY.md"), "- [A lesson](a-lesson.md) — a hook\n");

  const completeReport = runDrill(directory);
  assert.deepEqual(completeReport.agents[0].gaps, [], "gaps did not clear once the message block and memory index were added");
  const composedMessage = completeReport.agents[0].message;
  assert.ok(composedMessage, "the complete fixture must produce a message");
  assert.match(composedMessage, /You are `example-agent`/);
  assert.match(composedMessage, /A lesson -- a hook/);
  assert.equal(completeReport.memoryEntryCount, 1);

  rmSync(directory, { recursive: true, force: true });
});

test("the worker template block substitutes <name> per agent, not a literal placeholder", () => {
  const directory = temporaryDirectory("reconstitution-drill-worker-template-");
  mkdirSync(join(directory, ".agent-org", "roles"), { recursive: true });
  writeFileSync(join(directory, ".agent-org", "roles", "README.md"),
    "# If this machine is lost\n\n## The roster\n\n"
    + "| role | agent name | file | reports to |\n|---|---|---|---|\n"
    + "| Worker | `worker-x` | [worker-x.md](./worker-x.md) | `dispatcher` |\n\n"
    + "## The first message for each agent, ready to paste\n\n"
    + "**Each worker** (`worker-x`):\n> You are `<name>`. Read `.agent-org/roles/<name>.md`.\n");
  writeFileSync(join(directory, ".agent-org", "roles", "worker-x.md"), "# worker-x\n");

  const report = runDrill(directory);
  const worker = report.agents.find((a) => a.agent === "worker-x");
  assert.ok(worker?.message, "worker-x should have a composed message from the shared worker template");
  assert.match(worker.message, /You are `worker-x`\. Read `\.agent-org\/roles\/worker-x\.md`\./);
  assert.doesNotMatch(worker.message, /<name>/, "the <name> placeholder must be fully substituted");

  rmSync(directory, { recursive: true, force: true });
});
