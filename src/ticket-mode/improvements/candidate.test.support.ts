/** Test support: a repository that stands for atomaut, with a brief and the program that writes it, and patches against it. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";

export const BRIEF_PATH = "src/ticket-mode/worker-files/work-brief.ts";

const BRIEF = [
  "export const brief = (key: string): string => `# ${key}",
  "3. Check your diff against what was asked, and finish any it misses.",
  "`;",
  "export const never = (): string => `Shown to nobody.`;",
  "// The end.",
  "",
].join("\n");

const ARM = [
  'import { readFileSync, writeFileSync } from "node:fs";',
  'import { brief } from "../../ticket-mode/worker-files/work-brief.ts";',
  'const { ticket, place } = JSON.parse(readFileSync(process.argv[2], "utf8"));',
  'writeFileSync(place.ticketDir + "/brief.md", brief(ticket.key));',
  "",
].join("\n");

const LINES = BRIEF.split("\n");

/** A patch that adds `passage` at the end of the text on line `line` of the brief, before what closes it. */
export function briefPatch(line: number, passage: string): string {
  const [before, old, after] = LINES.slice(line - 2, line + 1);
  const closing = old.endsWith("`;") ? "`;" : "";
  const next = `${old.slice(0, old.length - closing.length)}${passage}${closing}`;
  return [`--- a/${BRIEF_PATH}`, `+++ b/${BRIEF_PATH}`, `@@ -${line - 1},3 +${line - 1},3 @@`, ` ${before}`, `-${old}`, `+${next}`, ` ${after}`, ""].join("\n");
}

export const CRITERION_PASS = briefPatch(2, " Check each criterion by running something, and write down what it showed.");

export const repository = copiedRepository("improve-atomaut-", (root) => {
  const source = join(root, "atomaut");
  const files = Object.entries({ [BRIEF_PATH]: BRIEF, "src/ticket-eval/run/arm-brief.ts": ARM, "package.json": '{ "type": "module" }\n' });
  for (const [path, text] of files) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  fixtureGit(source, "init", "--quiet", "--initial-branch=main");
  fixtureGit(source, "add", "--all");
  fixtureGit(source, "commit", "--quiet", "--message", "the base");
  return { source };
});
