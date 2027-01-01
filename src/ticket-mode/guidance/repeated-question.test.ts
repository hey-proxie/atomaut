import assert from "node:assert/strict";
import { test } from "node:test";

import type { HeldTexts } from "./guidance.types.ts";
import { decisionText, lists, memorySource, QUESTION } from "./guidance-memory.test.support.ts";
import { bareQuestion, decisionFor, hasTicketAnswer, isDecidable, withUnused } from "./repeated-question.ts";
import type { Asked, Repeated, RepeatedAsk } from "./repeated-question.types.ts";

const SCROLL = { ".atomaut/decisions/scroll.md": decisionText({ id: "D-scroll" }, "Scroll it.") };

/**
 * What the decisions in `files` say to the question, asked in the one repository there is. `asked` changes what is asked.
 */
const asking = (files: HeldTexts, asked: Partial<RepeatedAsk> = {}): Promise<Repeated> =>
  decisionFor({ clones: { app: "/clones/app" }, repos: [null], labels: [], today: "2026-10-25", question: QUESTION, about: "", log: assert.fail, sourceOf: async () => memorySource(files, ["src/ui"]), ...asked });

/**
 * The decision that answers what `asked` says is asked is `id`. `files` is the guidance held.
 */
async function assertAnswers([files, asked]: Asked, id: string): Promise<void> {
  assert.equal(answeringId(await asking(files, asked)), id);
}

/**
 * The decisions not used for what `asked` says is asked are `lines`. `files` is the guidance held.
 */
async function assertUnused([files, asked]: Asked, lines: string[]): Promise<void> {
  assert.deepEqual(unusedIn(await asking(files, asked)), lines);
}

/** No decision in `files` is about the question for a ticket that says `about`. */
async function assertAnswersNothing(files: Readonly<Record<string, string>>, about: string): Promise<void> {
  assert.deepEqual(await asking(files, { about }), { kind: "none" });
}

const answeringId = (found: Repeated): string | undefined => (found.kind === "answered" ? found.match.decision.id : undefined);

const unusedIn = (found: Repeated): string[] => (found.kind === "unusable" ? found.unused.map(({ path, why }) => `${path}: ${why}`) : []);

test("HEY-638: a question worded again, with its case and keys changed, is answered by the accepted decision", async () => {
  const found = await asking(lists(), { question: "should a long list page, or scroll? NBF-9" });
  assert.equal(answeringId(found), "D-lists");
  assert.equal(found.kind === "answered" && found.match.share, 1);
});

test("HEY-638: an unrelated question, and one a decision scoped to another path or label settled, finds nothing", async () => {
  assert.deepEqual(await asking(lists(), { question: "Which colour should the button be?" }), { kind: "none" });
  assert.deepEqual(await asking(lists({ scope: "{ paths: [src/ui] }" })), { kind: "none" });
  assert.deepEqual(await asking(lists({ scope: "{ labels: [frontend] }" })), { kind: "none" });
  assert.deepEqual(await asking({}), { kind: "none" });
});

test("HEY-638: a scoped decision answers for a ticket that has its label or names its path", async () => {
  await assertAnswers([lists({ scope: "{ paths: [src/ui] }" }), { about: "Change src/ui/list.ts." }], "D-lists");
  await assertAnswers([lists({ scope: "{ labels: [frontend] }" }), { labels: ["frontend"] }], "D-lists");
});

test("HEY-638: a stale, superseded or conflicting decision, or one that settled a person's item, is named with why and not used", async () => {
  await assertUnused([lists({ "review-by": "2026-10-24" })], [".atomaut/decisions/lists.md: it was to be reviewed by 2026-10-24"]);
  await assertUnused([lists({ status: "superseded" })], [".atomaut/decisions/lists.md: it is superseded"]);
  await assertUnused([{ ...lists(), ...SCROLL }], [".atomaut/decisions/lists.md: it disagrees with `.atomaut/decisions/scroll.md`", ".atomaut/decisions/scroll.md: it disagrees with `.atomaut/decisions/lists.md`"]);
  await assertUnused([lists({ escalation: "access" })], [".atomaut/decisions/lists.md: it settled a `access` question, which a person answers"]);
});

test("HEY-638: a newer decision that replaces one answers in its place, and two repositories that disagree answer nothing", async () => {
  const replaced = { ...lists(), ".atomaut/decisions/scroll.md": decisionText({ id: "D-scroll", supersedes: "D-lists" }, "Scroll it.") };
  await assertAnswers([replaced], "D-scroll");
  const sourceOf = async (clone: string) => memorySource(clone === "/clones/app" ? lists() : SCROLL);
  const found = await asking({}, { clones: { app: "/clones/app", web: "/clones/web" }, repos: ["app", "web"], sourceOf });
  assert.equal(unusedIn(found).length, 2);
});

test("HEY-638: a path scope is not named by its letters inside another word or path", async () => {
  await assertAnswersNothing(lists({ scope: "{ paths: [src/ui] }" }), "Change vendor/src/ui and src/ui-kit.");
});

test("HEY-638: a file that cannot be read and names a decision keeps it from answering", async () => {
  const broken = { ...lists(), ".atomaut/decisions/new.md": decisionText({ id: "D-new", superseeds: "D-lists" }, "Scroll it.") };
  await assertUnused([broken], [".atomaut/decisions/lists.md: `.atomaut/decisions/new.md` names it and cannot be read"]);
});

test("HEY-638: the ticket's own answer to the question ranks above a project decision, and an automatic one does not", () => {
  const recorded = (who: string): string => `Text.\n\n## Decisions (${who}, 2026-10-01)\n\n* **Question:** Off the escalation list: ${QUESTION}\n* **Answer:** Scroll.\n`;
  assert.equal(hasTicketAnswer(recorded("Dana"), QUESTION), true);
  assert.equal(hasTicketAnswer(recorded("automatic answer"), QUESTION), false);
  assert.equal(hasTicketAnswer(recorded("Dana"), "Which colour?"), false);
});

test("HEY-638: only a question off the escalation list, or one marked reserved, may be answered", () => {
  assert.deepEqual(["outward", "access", "discard", "frozen", "legal", "contradicts", "reserved", undefined, "nonsense"].map((item) => isDecidable(item)), [false, false, false, false, false, false, true, true, true]);
});

test("HEY-638: the question is the stop's words without the board's heading and without the note on decisions not used", () => {
  const noted = withUnused(`Off the escalation list: ${QUESTION}`, [{ path: "a.md", why: "it is superseded" }]);
  assert.equal(noted, `Off the escalation list: ${QUESTION}\n\nProject decisions not used: \`a.md\` (it is superseded).`);
  assert.equal(bareQuestion(noted), QUESTION);
  assert.equal(bareQuestion(QUESTION), QUESTION);
});
