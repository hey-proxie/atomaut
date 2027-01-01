import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { checkGuidance } from "./check.ts";
import { runGuidance } from "./command.ts";
import type { DecisionFields, HeldTexts } from "./guidance.types.ts";
import { put } from "./guidance-checkout.test.support.ts";

const TODAY = "2027-01-01";

const decision = ({ id, question = "Should a long list page or scroll?", extra = "", verdict = "Page it." }: DecisionFields): string =>
  `---\nid: ${id}\ntitle: Lists\nstatus: accepted\nquestion: ${question}\nsource: ACME-1\ndecided-by: owner\ndate: 2026-12-01\nreview-by: 2027-06-30\n${extra}---\n## Decision\n\n${verdict}\n`;

function checkout(files: HeldTexts): string {
  const root = temporaryDirectory("check-");
  mkdirSync(join(root, ".git"));
  for (const [path, text] of Object.entries(files)) put(root, path, text);
  return root;
}

test("HEY-638: a checkout's sound guidance is said with each file's size", async () => {
  const root = checkout({ ".atomaut/design-principles.md": "Keep it plain.", ".atomaut/decisions/a.md": decision({ id: "a", extra: "scope:\n  paths: src\n" }), "src/list.ts": "" });
  const { lines, isSound } = await checkGuidance(root, TODAY);
  assert.equal(isSound, true);
  assert.ok(lines.includes(".atomaut/design-principles.md  14 bytes"), lines.join("\n"));
  assert.ok(lines.includes("Nothing is stale, conflicting, unreadable or over a limit."));
});

test("HEY-638: stale, conflicting and unreadable decisions are each named with why, whatever label they are for", async () => {
  const label = "scope:\n  labels: frontend\n";
  const root = checkout({
    ".atomaut/decisions/old.md": decision({ id: "old", question: "Which font?", extra: label }).replace("2027-06-30", "2026-12-31"),
    ".atomaut/decisions/gone.md": decision({ id: "gone", question: "Which colour?", extra: "scope:\n  paths: src/ui\n" }),
    ".atomaut/decisions/out.md": decision({ id: "out", question: "Which size?", extra: "scope:\n  paths: ../\n" }),
    ".atomaut/decisions/page.md": decision({ id: "page", extra: label }),
    ".atomaut/decisions/scroll.md": decision({ id: "scroll", extra: label, verdict: "Scroll." }),
    ".atomaut/decisions/broken.md": "no front matter",
  });
  const { lines, isSound } = await checkGuidance(root, TODAY);
  const said = lines.join("\n");
  assert.equal(isSound, false);
  assert.match(said, /old\.md: it was to be reviewed by 2026-12-31/);
  assert.match(said, /gone\.md: its scope names `src\/ui`, which is gone/);
  assert.match(said, /out\.md: its scope names `\.\.`, which is gone/);
  assert.match(said, /page\.md: it disagrees with `\.atomaut\/decisions\/scroll\.md`/);
  assert.match(said, /broken\.md: it cannot be read: it has no front matter/);
});

test("HEY-638: what is over the limit is named, and a linked document is not read", async () => {
  const root = checkout({ ".atomaut/project-goals.md": `## Short\n\nyes\n\n## Long\n\n${"x".repeat(7000)}\n`, "notes.md": "mine" });
  symlinkSync("../notes.md", join(root, ".atomaut/design-principles.md"));
  const { lines, isSound } = await checkGuidance(root, TODAY);
  assert.equal(isSound, false);
  assert.ok(lines.includes("Left out of a brief, from .atomaut/project-goals.md: Long"), lines.join("\n"));
  assert.ok(lines.includes("Not used: .atomaut/design-principles.md: it cannot be read: it is a symbolic link"), lines.join("\n"));
});

test("HEY-638: check exits 0 with no .atomaut folder and 1 when something is not used, and reads the checkout --repo names", async () => {
  const said: string[] = [];
  const command = { cwd: temporaryDirectory("elsewhere-"), interactive: false, today: TODAY, host: () => ({ stateDir: "", clones: {} }), now: () => 0, say: (line: string) => { said.push(line); },
    prompts: { text: () => assert.fail("asked"), confirm: () => assert.fail("asked") } };
  assert.equal(await runGuidance(["check", "--repo", checkout({})], command), 0);
  assert.match(said[0], /^No \.atomaut\/ folder/);
  const stale = checkout({ ".atomaut/decisions/a.md": decision({ id: "a" }).replace("2027-06-30", "2026-12-31") });
  assert.equal(await runGuidance(["check", "--repo", stale], command), 1);
  assert.ok(said.some((line) => line.includes("it was to be reviewed by 2026-12-31")), said.join("\n"));
});
