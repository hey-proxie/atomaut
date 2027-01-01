import assert from "node:assert/strict";
import { test } from "node:test";

import { ALL_BYTES, bounded, DOCUMENT_BYTES, sectionsOf } from "./bounded.ts";
import { decisionsIn } from "./decisions.ts";
import type { DecisionFields, GuidanceSource, HeldFiles, HeldGuidance } from "./guidance.types.ts";
import { guidanceFor, guidanceText, PRECEDENCE } from "./guidance-text.ts";
import { isSameQuestion } from "./question-match.ts";

const TODAY = "2026-12-31";

const PROVENANCE = { source: "https://linear.app/x/NBF-1", date: "2026-10-01", "decided-by": "owner", "review-by": "2027-06-30" };

const decision = ({ id, question = "Should lists page or scroll?", status = "accepted", extra = "", verdict = "Page them." }: DecisionFields): string =>
  `---\nid: ${id}\ntitle: Title of ${id}\nstatus: ${status}\nquestion: ${question}\n${provenance(extra)}${extra}---\n## Decision\n\n${verdict}\n`;

/** The fields every decision must have that `extra` does not word itself. */
const provenance = (extra: string): string =>
  Object.entries(PROVENANCE).filter(([key]) => !`\n${extra}`.includes(`\n${key}:`)).map(([key, value]) => `${key}: ${value}\n`).join("");

const names = (document: string): string[] => sectionsOf(document).map(({ name }) => name);

const BYTE_ORDER_MARK = "\u{FEFF}";

const guided = (files: HeldFiles, { lines = [], labels = [], tree = [] }: HeldGuidance = {}): Promise<string> =>
  guidanceText([{ repo: "app", source: sourceOf(files, tree) }], { today: TODAY, labels, log: (line) => { lines.push(line); } });

async function usableIds(files: HeldFiles, { tree = [], labels = [] }: HeldGuidance = {}): Promise<string[]> {
  const { usable } = await decisionsIn(sourceOf(files, tree), { today: TODAY, labels });
  return usable.map(({ id }) => id);
}

/**
 * A repository's guidance held in memory: a null text in `files` is a file that cannot be read, and `tree` is the paths that exist.
 * @param files each file's text, by its name under the guidance folder
 * @param tree the paths the commit holds
 */
function sourceOf(files: HeldFiles, tree: readonly string[] = []): GuidanceSource {
  return {
    ref: "origin/main",
    files: Object.entries(files).map(([path, text]) => ({ path: `.atomaut/${path}`, bytes: text?.length ?? 0 })),
    read: async (path) => {
      const text = files[path.slice(".atomaut/".length)];
      if (text === null || text === undefined) throw new Error("fatal: bad object");
      return text;
    },
    exists: async (path) => tree.includes(path),
  };
}

/** Two decisions on one question, the second worded by `second` and the first scoped by `first`. */
const pair = (second: Omit<DecisionFields, "id">, first = "") => ({ "decisions/a.md": decision({ id: "A", extra: first }), "decisions/b.md": decision({ id: "B", ...second }) });

test("HEY-638: a repository with no guidance adds nothing, and one with a document says the order it ranks in", async () => {
  assert.equal(await guidanceText([], { today: TODAY, labels: [], log: assert.fail }), "");
  assert.equal(await guided({}), "");
  const text = await guided({ "project-goals.md": "Fast first load." });
  assert.ok(text.startsWith("\n## Project guidance\n"), text);
  assert.ok(text.includes(PRECEDENCE));
  assert.ok(text.includes("### app\n\n#### Project goals (`.atomaut/project-goals.md`)\n\n> Fast first load."), text);
});

test("HEY-638: the decisions come before the principles, then the goals, then the research, and a missing document adds no heading", async () => {
  const text = await guided({ "empirical-research.md": "Measured.", "design-principles.md": "Plain.", "decisions/a.md": decision({ id: "D1" }) });
  const at = ["#### Accepted project decisions", "#### Design principles", "#### Empirical research"].map((heading) => text.indexOf(heading));
  assert.deepEqual(at.toSorted((a, b) => a - b), at);
  assert.equal(at.includes(-1), false);
  assert.equal(text.includes("Project goals ("), false);
});

test("HEY-638: a section too large for a document's 6 KB is left out whole and named, and a later one that fits is taken", async () => {
  const large = `## Large\n${"x".repeat(DOCUMENT_BYTES)}`;
  const text = await guided({ "design-principles.md": `## First\none\n${large}\n## Last\nthree` });
  assert.ok(text.includes("> ## First") && text.includes("> ## Last"), text);
  assert.equal(text.includes("xxxx"), false);
  assert.ok(text.includes('Left out to keep this short, from `.atomaut/design-principles.md`: "Large". Read it with `git show origin/main:.atomaut/design-principles.md`'), text);
});

test("HEY-638: a section of exactly 6 KB is taken, one byte more is not, and bytes are counted, not characters", async () => {
  const fits = (body: string) => bounded([{ name: "a", text: body }], ALL_BYTES);
  assert.equal(fits("x".repeat(DOCUMENT_BYTES)).omitted.length, 0);
  assert.deepEqual(fits("x".repeat(DOCUMENT_BYTES + 1)).omitted, ["a"]);
  assert.deepEqual(fits("é".repeat(DOCUMENT_BYTES / 2 + 1)).omitted, ["a"]);
  assert.equal(fits("abc").left, ALL_BYTES - 3);
});

test("HEY-638: all documents together take at most 12 KB, over every repository", async () => {
  const full = "y".repeat(DOCUMENT_BYTES);
  const context = { today: TODAY, labels: [], log: assert.fail };
  const text = await guidanceText([{ repo: "one", source: sourceOf({ "design-principles.md": full, "project-goals.md": full }) }, { repo: "two", source: sourceOf({ "design-principles.md": "zebra" }) }], context);
  assert.equal(text.split(full).length - 1, 2);
  assert.equal(text.includes("zebra"), false);
  assert.ok(text.includes('### two\n\n#### Design principles (`.atomaut/design-principles.md`)\n\nLeft out to keep this short, from `.atomaut/design-principles.md`: "the opening text".'), text);
});

test("HEY-638: more than eight left-out sections are named eight and counted", async () => {
  const text = await guided({ "project-goals.md": Array.from({ length: 10 }, (_, index) => `## S${index}\n${"x".repeat(DOCUMENT_BYTES)}`).join("\n") });
  assert.ok(text.includes('"S7" and 2 more.'), text);
  assert.equal(text.includes('"S8"'), false);
});

test("HEY-638: an oversized section takes its subsections with it, and a sibling after it is still taken", () => {
  const sections = sectionsOf(`## Prohibited\n${"x".repeat(DOCUMENT_BYTES)}\n### Examples\nfoo\n## Allowed\nbar`);
  const { text, omitted } = bounded(sections, ALL_BYTES);
  assert.deepEqual(omitted, ["Prohibited", "Examples"]);
  assert.equal(text, "## Allowed\nbar");
});

test("HEY-638: a fence closes only on its own kind, so a shorter or other fence inside it changes nothing", () => {
  assert.deepEqual(names("````\n```\n# no\n~~~\n```` sh\n# no\n````\n## Yes"), ["the opening text", "Yes"]);
  assert.deepEqual(names("```inline``` text\n## Yes\r## Also"), ["the opening text", "Yes", "Also"]);
});

test("HEY-638: names, reasons and the list of unused files are cut short", async () => {
  const long = await guided({ "project-goals.md": `## ${"n".repeat(DOCUMENT_BYTES)}` });
  assert.ok(long.includes(`"${"n".repeat(200)}…"`), long);
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`decisions/${index}.md`, "none"]));
  const lines: string[] = [];
  const text = await guided(many, { lines });
  assert.ok(text.includes("\n- and 2 more"), text);
  assert.equal(text.includes("decisions/8.md"), false);
  assert.equal(lines.length, 10);
});

test("HEY-638: a misspelled front-matter key is refused, and a byte-order mark, CRLF and a leading ./ or / are not held against a decision", async () => {
  const { unused } = await decisionsIn(sourceOf({ "decisions/a.md": decision({ id: "A", extra: "review_by: 2027-01-01\n" }) }), { today: TODAY, labels: [] });
  assert.match(unused[0].why, /unknown key, `review_by`/);
  const marked = `${BYTE_ORDER_MARK}${decision({ id: "B", extra: "scope:\n  paths: [./src/, /lib]\n" }).replaceAll("\n", "\r\n")}`;
  assert.deepEqual(await usableIds({ "decisions/b.md": marked }, { tree: ["src", "lib"] }), ["B"]);
});

test("HEY-638: a decision with every field the plan lists is used", async () => {
  const extra = "scope:\n  paths: [src]\n  labels: [ui]\nescalation: reserved\nsource: https://linear.app/x/NBF-1\ndate: 2026-12-01\ndecided-by: owner\nreview-by: 2027-06-30\nsupersedes: OLD\n";
  assert.deepEqual(await usableIds({ "decisions/a.md": decision({ id: "A", extra }) }, { tree: ["src"], labels: ["ui"] }), ["A"]);
});

test("HEY-638: a decision that does not say its source, its day, who decided or when to review it is not used", async () => {
  const fields = Object.keys(PROVENANCE);
  const files = Object.fromEntries(fields.map((key, index) => [`decisions/${String(index)}.md`, decision({ id: key, extra: `${key}:\n` })]));
  const { usable, unused } = await decisionsIn(sourceOf(files), { today: TODAY, labels: [] });
  assert.deepEqual(usable, []);
  assert.deepEqual(unused.map(({ why }) => why), fields.map((key) => `it cannot be read: it has no \`${key}\``));
});

test("HEY-638: a decision keeps its source, day, decider, review date and escalation id", async () => {
  const { usable } = await decisionsIn(sourceOf({ "decisions/a.md": decision({ id: "A", extra: "escalation: reserved\n" }) }), { today: TODAY, labels: [] });
  const [{ source, date, decidedBy, reviewBy, escalation }] = usable;
  assert.deepEqual({ source, date, decidedBy, reviewBy, escalation }, { source: PROVENANCE.source, date: "2026-10-01", decidedBy: "owner", reviewBy: "2027-06-30", escalation: "reserved" });
});

test("HEY-638: an escalation id that is not on the list makes the decision unreadable", async () => {
  const { unused } = await decisionsIn(sourceOf({ "decisions/a.md": decision({ id: "A", extra: "escalation: reserve\n" }) }), { today: TODAY, labels: [] });
  assert.match(unused[0].why, /`escalation` is not an id/);
});

test("HEY-638: a decision that names itself as superseded is still used", async () => {
  assert.deepEqual(await usableIds({ "decisions/a.md": decision({ id: "A", extra: "supersedes: A\n" }) }), ["A"]);
});

test("HEY-638: a # line inside a code fence starts no section", async () => {
  assert.deepEqual(sectionsOf("intro\n```sh\n# not a heading\n```\n## Real\nbody").map(({ name }) => name), ["the opening text", "Real"]);
});

test("HEY-638: a file that cannot be read is named in the brief, said on the log and left out", async () => {
  const lines: string[] = [];
  const text = await guided({ "project-goals.md": null, "design-principles.md": "Plain.", "decisions/a.md": null }, { lines });
  assert.ok(text.includes("- `.atomaut/project-goals.md`: it cannot be read: fatal: bad object"), text);
  assert.ok(text.includes("- `.atomaut/decisions/a.md`: it cannot be read"), text);
  assert.ok(text.includes("> Plain."));
  assert.equal(lines.length, 2);
});

test("HEY-638: a decision file that words no decision is not used, and says why", async () => {
  const broken = {
    "decisions/none.md": "no front matter",
    "decisions/status.md": decision({ id: "A", status: "proposed" }),
    "decisions/date.md": decision({ id: "B", extra: "review-by: next year\n" }),
    "decisions/scope.md": decision({ id: "C", extra: "scope: [src]\n" }),
    "decisions/key.md": decision({ id: "D", extra: "scope:\n  path: src\n" }),
    "decisions/id.md": decision({ id: "''" }),
    "decisions/README.md": "About this folder.",
  };
  const { usable, unused } = await decisionsIn(sourceOf(broken), { today: TODAY, labels: [] });
  assert.deepEqual(usable, []);
  assert.deepEqual(unused.map(({ path }) => path.split("/").at(-1)), ["none.md", "status.md", "date.md", "scope.md", "key.md", "id.md"]);
  assert.match(unused[0].why, /no front matter/);
  assert.match(unused[2].why, /YYYY-MM-DD/);
});

test("HEY-638: a superseded decision is silently not used, by its status or by a newer one that names it", async () => {
  const files = { "decisions/a.md": decision({ id: "A", status: "superseded" }), "decisions/b.md": decision({ id: "B" }), "decisions/c.md": decision({ id: "C", extra: "supersedes: B\n", verdict: "Scroll." }) };
  assert.deepEqual(await usableIds(files), ["C"]);
  const held1 = await guided(files);
  assert.equal(held1.includes("Not used"), false);
});

test("HEY-638: a decision past its review date is not used and is named, and one due today is used", async () => {
  const files = { "decisions/a.md": decision({ id: "A", extra: "review-by: 2026-12-30\n" }) };
  const held2 = await guided(files);
  assert.ok(held2.includes("- `.atomaut/decisions/a.md`: it was to be reviewed by 2026-12-30"));
  assert.deepEqual(await usableIds({ "decisions/a.md": decision({ id: "A", extra: `review-by: ${TODAY}\n` }) }), ["A"]);
});

test("HEY-638: a decision is used only while every path of its scope is still there", async () => {
  const files = { "decisions/a.md": decision({ id: "A", extra: "scope:\n  paths: [src/ui/, src/api]\n" }) };
  assert.deepEqual(await usableIds(files, { tree: ["src/ui", "src/api"] }), ["A"]);
  assert.deepEqual(await usableIds(files, { tree: ["src/ui"] }), []);
  const held3 = await guided(files, { tree: ["src/ui"] });
  assert.ok(held3.includes("its scope names `src/api`, which is gone"));
});

test("HEY-638: a decision scoped to a label reaches a ticket with that label and no other", async () => {
  const files = { "decisions/a.md": decision({ id: "A", extra: "scope:\n  labels: [ui]\ndate: 2026-10-01\n" }) };
  assert.deepEqual(await usableIds(files, { labels: ["ui"] }), ["A"]);
  assert.deepEqual(await usableIds(files, { labels: ["api"] }), []);
  assert.equal(await guided(files), "");
  const held4 = await guided(files, { labels: ["ui"] });
  assert.ok(held4.includes("(A, `.atomaut/decisions/a.md`, decided 2026-10-01). Applies to: the label ui."));
});

test("HEY-638: two decisions that answer one question differently in one scope are both unused and named", async () => {
  const files = { "decisions/a.md": decision({ id: "A", extra: "scope:\n  paths: [src]\n" }), "decisions/b.md": decision({ id: "B", verdict: "Scroll them.", extra: "scope:\n  paths: [src/ui]\n" }) };
  assert.deepEqual(await usableIds(files, { tree: ["src", "src/ui"] }), []);
  const text = await guided(files, { tree: ["src", "src/ui"] });
  assert.ok(text.includes("- `.atomaut/decisions/a.md`: it disagrees with `.atomaut/decisions/b.md`"), text);
});

test("HEY-638: decisions that agree, or answer in separate scopes, or answer other questions, are all used", async () => {
  assert.deepEqual(await usableIds(pair({})), ["A", "B"]);
  assert.deepEqual(await usableIds(pair({ verdict: "Scroll.", extra: "scope:\n  paths: [srcx]\n" }, "scope:\n  paths: [src]\n"), { tree: ["src", "srcx"] }), ["A", "B"]);
  assert.deepEqual(await usableIds(pair({ verdict: "Scroll.", extra: "scope:\n  labels: [api]\n" }, "scope:\n  labels: [ui]\n"), { labels: ["ui", "api"] }), ["A", "B"]);
  assert.deepEqual(await usableIds(pair({ verdict: "Scroll.", question: "Which colour is the header?" })), ["A", "B"]);
});

test("HEY-638: a question is the same one when its words overlap by 0.8, whatever its case, numbers and keys", async () => {
  assert.equal(isSameQuestion("HEY-12: Should the list page after 50 rows?", "should the list page after 100 rows"), true);
  assert.equal(isSameQuestion("one two three four", "one two three four five"), true);
  assert.equal(isSameQuestion("one two three", "one two three four"), false);
  assert.equal(isSameQuestion("123", "456"), false);
  assert.equal(isSameQuestion("one two HEY-1", "one two"), true, "a key leaves no word behind");
});

test("HEY-638: with no repository planned, the only clone is read; with several, none is", async () => {
  const request = { labels: [], today: TODAY, log: assert.fail, repos: [null] };
  assert.equal(await guidanceFor({ ...request, clones: { a: "/nowhere/a" } }), "");
  assert.equal(await guidanceFor({ ...request, clones: { a: "/nowhere/a", b: "/nowhere/b" } }), "");
});
