/**
 * What ceo.md says about the daily retrospective, and that `org-retrospective` is a judgment cause with a profile.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NUMBERS } from "../../org-retro/journal-stats-and-verdicts.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { SKIP_FIXTURE } from "./org-retro-fixture.ts";

/**
 * A section of a markdown file: its heading line to the next `## ` heading, or null when absent. The extraction must not be satisfiable by a copy elsewhere: another section holding the phrase must not make this one pass.
 * @param markdown the whole text of a markdown file
 */
function section(markdown: string): string | null {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## ${RETRO_HEADING}`));
  if (start === -1) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

/** The heading of the daily retrospective duty in ceo.md, the text after `## `. */
const RETRO_HEADING = "The daily retrospective";

const CEO_ROLE = readFileSync(join(HOME_CHECKOUT, ".agent-org/roles/ceo.md"), "utf8");

test("ceo.md states a bound for EVERY number the report trends, citing the 2026-10-02 baseline on #928", { skip: SKIP_FIXTURE }, () => {
  const own = section(CEO_ROLE);
  assert.notEqual(own, null);
  const missing = NUMBERS.filter((n) => !own!.includes(`\`${n.id}\``)).map((n) => n.id);
  assert.deepEqual(missing, [], "a number added to NUMBERS without a bound in the role text goes red here");
  assert.ok(NUMBERS.some((n) => n.id === "idleMinutes"), "POSITIVE CONTROL: the loop above ran over a real population, the idle-minutes number among it");
  assert.match(own!, /2026-10-02 reading on #928/);
  assert.match(own!, /org-retro-readings\.jsonl/);
});
