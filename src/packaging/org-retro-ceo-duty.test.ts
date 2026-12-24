// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * What ceo.md says about the daily retrospective, and that `org-retrospective` is a judgment cause with a profile.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NUMBERS } from "../org-retro/journal-stats-and-verdicts.ts";
import { CLASS_FIX_INSTRUCTION } from "../org-retro.ts";
import { RETRO_CAUSE } from "../org-retro/retro-window-and-journal-patterns.ts";
import { CAUSES, JUDGMENT_CAUSES, START_CAUSES } from "../failures/cause-declaration.ts";
import { PROFILES } from "../worker-profile.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { SKIP_FIXTURE } from "./org-retro-fixture.ts";

/**
 * A section of a markdown file: its heading line to the next `## ` heading, or null when absent. The extraction must not be satisfiable by a copy elsewhere: another section holding the phrase must not make this one pass.
 * @param markdown the whole text of a markdown file
 * @param heading the text after `## ` on the section's heading line
 */
function section(markdown: string, heading: string): string | null {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## ${heading}`));
  if (start === -1) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

const CEO_ROLE = readFileSync(join(HOME_CHECKOUT, ".agent-org/roles/ceo.md"), "utf8");

test("ceo.md names the duty IN ITS OWN SECTION, not merely somewhere in the file", { skip: SKIP_FIXTURE }, () => {
  const own = section(CEO_ROLE, "The daily retrospective");
  assert.notEqual(own, null, "the section exists -- the positive control for the extraction itself");
  assert.ok(own!.includes(CLASS_FIX_INSTRUCTION), "the class-fix instruction, verbatim, in the section");
  assert.match(own!, /#928/);
  assert.match(own!, /nothing tripped/);
  assert.match(own!, /org-retro\.(mjs|ts)/);
  const elsewhere = CEO_ROLE.replace(own!, "");
  assert.equal(section(elsewhere, "The daily retrospective"), null, "removing the section removes the heading it is found by");
  assert.equal(section("## Other\nfind the CLASS and file a `ready` row for the class fix\n", "The daily retrospective"), null);
});

test("ceo.md states a bound for EVERY number the report trends, citing the 2026-10-02 baseline on #928", { skip: SKIP_FIXTURE }, () => {
  const own = section(CEO_ROLE, "The daily retrospective");
  assert.notEqual(own, null);
  const missing = NUMBERS.filter((n) => !own!.includes(`\`${n.id}\``)).map((n) => n.id);
  assert.deepEqual(missing, [], "a number added to NUMBERS without a bound in the role text goes red here");
  assert.ok(NUMBERS.some((n) => n.id === "idleMinutes"), "POSITIVE CONTROL: the loop above ran over a real population, the idle-minutes number among it");
  assert.match(own!, /2026-10-02 reading on #928/);
  assert.match(own!, /org-retro-readings\.jsonl/);
});

test("`org-retrospective` is a declared JUDGMENT cause with a profile, and not a start", () => {
  assert.ok(CAUSES.includes(RETRO_CAUSE));
  assert.ok(JUDGMENT_CAUSES.includes(RETRO_CAUSE), "a drain must not withhold the org looking at itself");
  assert.ok(!START_CAUSES.includes(RETRO_CAUSE));
  assert.equal(PROFILES[RETRO_CAUSE]?.kind, "claude");
});
