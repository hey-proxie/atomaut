/** HEY-639: a rule of a skill or a generated brief is found and linked to the line of the file that writes it. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { entryFor, fixtureRepository } from "./fixture.test.support.ts";
import { auditInstructions } from "./instruction-audit.ts";
import { renderedBriefs } from "./rendered-briefs.ts";

const BRIEFS = { renderer: "render.mjs", writtenIn: "written" };
const SHARED = "Never push a branch that another run holds.";
const OWN = "Always read the ticket before the plan of it.";
const NOWHERE = "Never invent a file.";

const RENDERER = `export const renderedBriefs = () => [{ name: "worker", text: ${JSON.stringify([`- ${OWN}`, `- ${SHARED}`, `- ${NOWHERE}`].join("\n"))} }];`;

function withBriefs(more: Record<string, string>, entries: readonly object[] = []): string {
  return fixtureRepository([], {
    "AGENTS.md": "---\n\n- Never skip a ruled line.\n\n---\n",
    "instruction-enforcement.json": JSON.stringify({ briefs: BRIEFS, entries }),
    "render.mjs": RENDERER,
    ...more,
  });
}

const WRITTEN = {
  "written/a.ts": `// ${OWN}\nexport const A = "${SHARED}";\n`,
  "written/b.ts": `export const B = \`\n**Bold lead.** ${OWN}\n\`;\nexport const C = "${SHARED}";\n`,
};

const found = async (root: string): Promise<string[]> => {
  const { verdicts } = await auditInstructions(root);
  return verdicts.map(({ rule }) => `${rule.source}:${rule.line} ${rule.text}`).toSorted((a, b) => a.localeCompare(b));
};

test("HEY-639: a brief's rule is listed at the line that writes it, a tie going to the file that writes more of the brief", async () => {
  assert.deepEqual(await found(withBriefs(WRITTEN)), [
    `AGENTS.md:3 Never skip a ruled line.`,
    `render.mjs:0 ${NOWHERE}`,
    `written/b.ts:2 ${OWN}`,
    `written/b.ts:4 ${SHARED}`,
  ]);
});

test("HEY-639: a skill's front matter is not read, and another file's first ruled block is", async () => {
  const skill = { "skills/x/SKILL.md": "---\nname: x\ndescription: Use for every order.\n---\n\n- Never merge.\n", ...WRITTEN };
  const listed = await found(withBriefs(skill));
  assert.deepEqual(listed.filter((line) => line.startsWith("skills") || line.startsWith("AGENTS")), ["AGENTS.md:3 Never skip a ruled line.", "skills/x/SKILL.md:6 Never merge."]);
});

test("HEY-639: an entry of a brief's rule is stale once no brief holds its words, though its file still does", async () => {
  const entry = { ...entryFor("gone", { kind: "none" }), source: "written/a.ts", quote: "Never drop it." };
  const { verdicts } = await auditInstructions(withBriefs({ ...WRITTEN, "written/a.ts": 'export const A = "Never drop it.";\n' }, [entry]));
  const gone = verdicts.find(({ id }) => id === "gone");
  assert.match(gone?.note ?? "", /^stale/v);
});

test("HEY-639: briefs written in a folder with no source file stop the audit", async () => {
  await assert.rejects(auditInstructions(withBriefs({})), /holds no source file/v);
});

test("HEY-639: a briefs declaration without its folder stops the audit", async () => {
  const root = withBriefs({ "instruction-enforcement.json": JSON.stringify({ briefs: { renderer: "render.mjs" }, entries: [] }) });
  await assert.rejects(auditInstructions(root), /"briefs" needs/v);
});

test("HEY-639: words of a brief that give no order, quoted by an entry, are listed at their line", async () => {
  const entry = { ...entryFor("plain", { kind: "none" }), source: "written/a.ts", quote: "Pushes are seen." };
  const root = withBriefs({ "written/a.ts": 'const A = 1;\nexport const B = "Pushes are seen.";\n', "render.mjs": 'export const renderedBriefs = () => [{ name: "worker", text: "Pushes are seen." }];' }, [entry]);
  const { verdicts } = await auditInstructions(root);
  assert.equal(verdicts.find(({ id }) => id === "plain")?.rule.line, 2);
});

test("HEY-639: this repository renders the planner's, worker's and reviewer's briefs of its fixture ticket", () => {
  const briefs = renderedBriefs();
  assert.deepEqual(briefs.map(({ name, text }) => [name, text.includes("FIX-1"), text.includes("/fixture/tickets/FIX-1/outcome.json")]), [["planner", true, true], ["worker", true, true], ["reviewer", true, true]]);
});
