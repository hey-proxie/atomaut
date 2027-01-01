import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { runGuidance } from "./command.ts";
import { decisionOf } from "./decision-file.ts";
import { put } from "./guidance-checkout.test.support.ts";
import { decisionText, memorySource, QUESTION } from "./guidance-memory.test.support.ts";
import { dropExpired, KEPT_DAYS, proposalsIn } from "./proposal-store.ts";
import { proposeDecision } from "./proposals.ts";
import type { Answering } from "./proposals.types.ts";

const NOW = Date.parse("2026-10-25T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const FONT = decisionText({ id: "D-font", question: "Which font?" }, "The system font.");
const KEEPS = memorySource({ ".atomaut/decisions/font.md": FONT });

/**
 * A board's state directory, and a person's answer proposed into it. `source` is the repository's guidance.
 */
function board(source = KEEPS) {
  const stateDirectory = temporaryDirectory("proposals-");
  const answering: Answering = { stateDir: stateDirectory, repo: "app", ticket: "NBF-1", question: QUESTION, answer: "Page it.", url: "https://linear.app/x/NBF-1", today: "2026-10-25", now: NOW };
  const propose = (changed: Partial<Answering> = {}) => proposeDecision(source, { ...answering, ...changed });
  return { stateDirectory, propose, waiting: () => proposalsIn(stateDirectory, NOW) };
}

function owner(stateDirectory: string, root: string) {
  const said: string[] = [];
  const command = { cwd: root, interactive: false, today: "2026-10-25", say: (line: string) => { said.push(line); }, host: () => ({ stateDir: stateDirectory, clones: { app: root } }), now: () => NOW,
    prompts: { text: () => assert.fail(), confirm: () => assert.fail() } };
  return { said, run: (...words: string[]) => runGuidance(words, command) };
}

test("HEY-638: a person's answer is proposed, and accepting writes a decision file with its source, date and review date", async () => {
  const { stateDirectory, propose, waiting } = board();
  await propose();
  assert.deepEqual(await waiting(), [{ id: "D-NBF-1", repo: "app", ticket: "NBF-1", question: QUESTION, answer: "Page it.", sources: ["https://linear.app/x/NBF-1"], date: "2026-10-25", at: NOW, supersedes: [] }]);
  const root = temporaryDirectory("owner-");
  const { said, run } = owner(stateDirectory, root);
  await run("proposals");
  assert.match(said[0], /^D-NBF-1 {2}\(app\)\n {2}Question: Should a long list page or scroll\?\n {2}Answer: Page it\./);
  assert.equal(await run("accept", "D-NBF-1", "--labels", "frontend"), 0);
  const path = ".atomaut/decisions/d-nbf-1.md";
  const written = decisionOf(path, readFileSync(join(root, path), "utf8"));
  assert.deepEqual([written.status, written.source, written.date, written.reviewBy, written.decidedBy, written.labels], ["accepted", "https://linear.app/x/NBF-1", "2026-10-25", "2027-04-23", "owner", ["frontend"]]);
  assert.match(written.body, /## Decision\n\nPage it\.\n\n## Rationale\n/);
  assert.deepEqual(await waiting(), []);
});

test("HEY-638: rejecting drops a proposal and writes nothing, and an unknown id is refused", async () => {
  const { stateDirectory, propose, waiting } = board();
  await propose();
  const root = temporaryDirectory("reject-");
  const { run } = owner(stateDirectory, root);
  await assert.rejects(run("accept", "D-other"), /no proposed decision D-other is waiting/);
  await run("reject", "D-NBF-1");
  assert.deepEqual(await waiting(), []);
  assert.equal(existsSync(join(root, ".atomaut")), false);
});

test("HEY-638: accepting refuses a linked guidance folder and never replaces a file", async () => {
  const { stateDirectory, propose, waiting } = board();
  await propose();
  const linked = temporaryDirectory("linked-");
  symlinkSync(temporaryDirectory("outside-"), join(linked, ".atomaut"));
  await assert.rejects(owner(stateDirectory, linked).run("accept", "D-NBF-1"), /is not a folder/);
  const taken = temporaryDirectory("taken-");
  mkdirSync(join(taken, ".atomaut"));
  put(taken, ".atomaut/decisions/d-nbf-1.md", "mine");
  await assert.rejects(owner(stateDirectory, taken).run("accept", "D-NBF-1"), /EEXIST/);
  assert.equal(readFileSync(join(taken, ".atomaut/decisions/d-nbf-1.md"), "utf8"), "mine");
  const kept = await waiting();
  assert.equal(kept.length, 1);
});

test("HEY-638: nothing is proposed for access or legal, for a planted secret, or for a repository that keeps no decisions", async () => {
  const more = [`CLIENT_SECRET=${"abc123".repeat(2)}`, `sk_live_${"a1".repeat(8)}`, `Bearer ${"b2".repeat(10)}`, `postgres://u:${"pw".repeat(3)}@localhost`];
  const secrets = [...more, `Use ghp_${"a1B2".repeat(6)} for it.`, `DB_PASSWORD=${"hunter2".repeat(2)}`, "Ask sam@example.com.", `It runs on ${[10, 1, 2, 3].join(".")}.`];
  const { propose, waiting } = board();
  for (const escalation of ["access", "legal"]) await propose({ escalation });
  for (const answer of secrets) await propose({ answer });
  assert.deepEqual(await waiting(), []);
  assert.equal(await board(memorySource({ ".atomaut/design-principles.md": "Plain." })).propose(), null);
});

test("HEY-638: the same answer to a matching open proposal adds its source, and a different one replaces it", async () => {
  const { propose, waiting } = board();
  await propose();
  const [first] = await waiting();
  const again = { ticket: "NBF-2", question: "should a long list page, or scroll?", url: "https://linear.app/x/NBF-2" };
  await propose({ ...again, answer: "page it" });
  assert.deepEqual(await waiting(), [{ ...first, sources: ["https://linear.app/x/NBF-1", "https://linear.app/x/NBF-2"] }]);
  await propose({ ...again, answer: "Scroll it." });
  const replaced = await waiting();
  assert.deepEqual(replaced.map(({ id, answer, sources }) => [id, answer, sources]), [["D-NBF-1", "Scroll it.", ["https://linear.app/x/NBF-2"]]]);
});

test("HEY-638: a changed answer is not left marked as repeating the decision the first one repeated", async () => {
  const { propose, waiting } = board();
  await propose({ question: "Which font?", answer: "The system font." });
  await propose({ question: "Which font?", answer: "A serif." });
  const held = await waiting();
  assert.deepEqual(held.map(({ id, adds, supersedes }) => [id, adds, supersedes]), [["D-NBF-1", undefined, ["D-font"]]]);
});

test("HEY-638: an answer that repeats an accepted decision adds its source to that one, and a different one supersedes it", async () => {
  const repeated = board();
  await repeated.propose({ question: "Which font?", answer: "The system font." });
  const root = temporaryDirectory("adds-");
  put(root, ".atomaut/decisions/font.md", FONT);
  await owner(repeated.stateDirectory, root).run("accept", "D-NBF-1");
  assert.equal(readFileSync(join(root, ".atomaut/decisions/font.md"), "utf8"), `${FONT}\n## Also settled in\n\n- https://linear.app/x/NBF-1 (2026-10-25)\n`);
  const changed = board();
  await changed.propose({ question: "Which font?", answer: "A serif." });
  const superseding = await changed.waiting();
  assert.deepEqual(superseding.map(({ adds, supersedes }) => [adds, supersedes]), [[undefined, ["D-font"]]]);
});

test("HEY-638: a proposal nobody accepts is deleted after 30 days", async () => {
  const { stateDirectory, propose, waiting } = board();
  await propose();
  await dropExpired(stateDirectory, NOW + KEPT_DAYS * DAY_MS);
  const held = await waiting();
  assert.equal(held.length, 1);
  await dropExpired(stateDirectory, NOW + KEPT_DAYS * DAY_MS + 1);
  assert.deepEqual(await waiting(), []);
});

test("HEY-638: two different questions wait as two proposals", async () => {
  const { propose, waiting } = board();
  await propose();
  await propose({ ticket: "NBF-2", question: "Which colour should the button be?", answer: "Blue." });
  const held = await waiting();
  assert.deepEqual(held.map(({ id }) => id).toSorted((one, two) => one.localeCompare(two)), ["D-NBF-1", "D-NBF-2"]);
});

test("HEY-638: the list says what a proposal replaces and what it repeats", async () => {
  const replacing = board();
  await replacing.propose({ question: "Which font?", answer: "A serif." });
  const repeating = board();
  await repeating.propose({ question: "Which font?", answer: "The system font." });
  const said = await Promise.all([replacing, repeating].map(async ({ stateDirectory }) => {
    const made = owner(stateDirectory, temporaryDirectory("list-"));
    await made.run("proposals");
    return made.said[0];
  }));
  assert.deepEqual(said.map((text) => text.split("\n").slice(4)), [["  Replaces: D-font"], ["  Repeats D-font: accepting adds this source to it."]]);
});

test("HEY-638: accept takes the checkout, the paths and the review date the owner gives, and refuses a date that is none", async () => {
  const { stateDirectory, propose } = board();
  await propose({ escalation: "reserved" });
  const elsewhere = temporaryDirectory("elsewhere-");
  const { run } = owner(stateDirectory, temporaryDirectory("clone-"));
  await assert.rejects(run("accept", "D-NBF-1", "--repo", elsewhere, "--review-by", "soon"), /--review-by is not a YYYY-MM-DD date/);
  await run("accept", "D-NBF-1", "--repo", elsewhere, "--paths", "src/ui", "--review-by", "2026-12-01");
  const path = ".atomaut/decisions/d-nbf-1.md";
  const text = readFileSync(join(elsewhere, path), "utf8");
  const written = decisionOf(path, text);
  assert.deepEqual([written.paths, written.reviewBy, written.escalation], [["src/ui"], "2026-12-01", "reserved"]);
  assert.doesNotMatch(text, /labels:/);
});

test("HEY-638: a decision from a question under no item of the list records none", async () => {
  const { stateDirectory, propose } = board();
  await propose();
  const root = temporaryDirectory("plain-accept-");
  await owner(stateDirectory, root).run("accept", "D-NBF-1");
  assert.doesNotMatch(readFileSync(join(root, ".atomaut/decisions/d-nbf-1.md"), "utf8"), /escalation:|scope:/);
});
