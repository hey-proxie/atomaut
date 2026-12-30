import assert from "node:assert/strict";
import { test } from "node:test";

import { check, NOW } from "../verify.test.support.ts";
import { migrationBriefSections } from "./migration-brief.ts";

test("A11-302: the migration brief lists each check with its ticket, age, recorded runner and line, and the four things it may decide", () => {
  const brief = migrationBriefSections([check("A11-294#1", { owner: null, line: "no crash for a week" }), check("A11-225#1", { runner: "person" })], "/state/writer/c2", NOW);
  assert.ok(brief.includes("A verifier run posts nothing: only its one evidence line, of at most 300 characters, reaches the ticket"), "HEY-354: the pass plans agent checks too");
  assert.ok(brief.includes('"runner": "agent", "evidence": "run the command on the host and put the version it prints in your evidence line"'), "HEY-354: and its worked agent example asks for what one line holds");
  for (const words of ["# Migrate 2 After-merge checks", "`A11-294#1` (A11-294, https://linear.app/a11ign/issue/A11-294; listed 10 days ago; recorded runner: session, no owner named)", "> no crash for a week",
    "recorded runner: person, owner: Chairman session", "**`board`**", "**`agent`**", "**`person`**", "**`superseded`**", "run-log <event kind> [<text>]", "doctor <host> <check>", "Write `/state/writer/c2/outcome.json`", "do not supersede a check only because it is old"]) {
    assert.ok(brief.includes(words), words);
  }
});
