/**
 * Where a verifier run's brief says the evidence lies (HEY-482): only what is there, and what is not is said.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { CheckRecord } from "../check-record.types.ts";
import { evidencePlaces } from "./evidence-places.ts";

const check = (): CheckRecord => ({ id: "T-1#1", key: "T-1", url: "u", line: "The run is in results/run-7/.", owner: null, runner: "agent", evidence: "read captures/shot.png, results/second and results/none", listedAt: 1, state: "open" });

function hostFolders() {
  const root = temporaryDirectory("evidence-places-");
  return { stateDir: join(root, "state"), worktreeRoot: join(root, "trees"), clones: { web: join(root, "code", "web") } };
}

test("HEY-482: a ticket with a worktree, a pull request and named data folders lists each", () => {
  const settings = hostFolders();
  const ticket = join(settings.stateDir, "tickets", "T-1");
  const worktree = join(settings.worktreeRoot, "T-1", "web");
  for (const folder of [ticket, join(worktree, "results", "run-7"), join(worktree, "captures"), join(worktree, "results", "second"), join(settings.clones.web, "results", "brief-run"), join(settings.worktreeRoot, "T-1", ".claude")]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(worktree, "captures", "shot.png"), "");
  writeFileSync(join(settings.worktreeRoot, "T-1", "notes.txt"), "");
  writeFileSync(join(ticket, "brief.md"), "Data is in results/brief-run. Never write captures/<name>.png.");
  writeFileSync(join(ticket, "opened-pulls.jsonl"), `${JSON.stringify({ url: "https://github.com/o/web/pull/3", repo: "o/web" })}\n`);
  const section = evidencePlaces(settings, check());
  assert.ok(section.startsWith("## Where the evidence lies\n"));
  assert.ok(section.includes(`- **The ticket's folder (its brief, plan and outcome):** \`${ticket}\``), section);
  assert.ok(section.includes(`- **Its worktrees:** \`${worktree}\`\n`), section);
  assert.ok(section.includes("- **Its pull requests:** `https://github.com/o/web/pull/3`"), section);
  assert.ok(section.includes(`- **Data folders the check names:** \`${join(worktree, "results", "run-7")}\`, \`${join(worktree, "captures", "shot.png")}\`, \`${join(worktree, "results", "second")}\`, \`${join(settings.clones.web, "results", "brief-run")}\``), section);
  assert.doesNotMatch(section, /results\/none/);
  assert.match(section, /a search over all worktrees, all repositories or the home folder is refused\.$/);
});

test("HEY-482: a ticket with none of them says so, and names no path that is not there", () => {
  const section = evidencePlaces(hostFolders(), check());
  assert.ok(section.includes("- **The ticket's folder (its brief, plan and outcome):** not on this host."), section);
  assert.ok(section.includes("- **Its worktrees:** none is left on this host."), section);
  assert.ok(section.includes("- **Its pull requests:** none is recorded on this host."), section);
  assert.doesNotMatch(section, /Data folders/);
});
