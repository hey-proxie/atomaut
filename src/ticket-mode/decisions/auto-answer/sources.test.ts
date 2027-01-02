import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { SOURCE_CHARS, sourcesFor, UnreadableSourceError } from "../auto-answer.ts";
import { run, ticket } from "./answer-fixture.ts";

/**
 * What the sources are read from for a run whose folders are given, with no parent and no other runs.
 * @param ticketDirectory the ticket's folder of files
 * @param folder the run's folder of worktrees
 */
const readsFrom = (ticketDirectory: string, folder: string) => () => sourcesFor({ entry: run({ repos: ["agent-org"] }), parent: null, ticketDir: ticketDirectory, folder, others: [] });

/**
 * A ticket folder holding one file called `name` cannot be read as sources, and the error names the file.
 * @param name the file's name
 */
function assertNameParks(name: string): void {
  const directory = temporaryDirectory("auto-answer-name-");
  writeFileSync(join(directory, name), "yes");
  assert.throws(readsFrom(directory, join(directory, "none")), (error: unknown) => error instanceof UnreadableSourceError && error.message.includes(`${name} has a name`), name);
}

test("A11-438: the sources are the ticket, its parent, both tickets' files, the run's repositories' docs and the other tickets' Decisions, in that order, empty ones left out", () => {
  const directory = temporaryDirectory("auto-answer-");
  const ticketDirectory = join(directory, "ticket");
  mkdirSync(join(ticketDirectory, "parent"), { recursive: true });
  writeFileSync(join(ticketDirectory, "attachment-1-plan.md"), "The plan: step 1.");
  writeFileSync(join(ticketDirectory, "brief.md"), "the brief is the board's own words, not a source");
  writeFileSync(join(ticketDirectory, "parent", "attachment-1-epic.md"), "The epic's plan.");
  const folder = join(directory, "folder");
  mkdirSync(join(folder, "agent-org"), { recursive: true });
  writeFileSync(join(folder, "agent-org", "AGENTS.md"), "Run pnpm install.");
  const other = run({ ticket: { ...ticket, key: "A11-3", url: "https://linear.app/x/A11-3", description: "x\n\n## Decisions (the chairman, 2026-11-01)\n\n* **Question:** q\n* **Answer:** a\n\n## Decisions (automatic answer, 2026-11-02)\n\n* **Answer:** what the model said before\n" } });
  const empty = run({ ticket: { ...ticket, key: "A11-4", description: "" } });
  const sources = sourcesFor({ entry: run({ repos: ["agent-org"] }), parent: { key: "A11-1", description: "Lands in agent-org.", url: "https://linear.app/x/A11-1" }, ticketDir: ticketDirectory, folder, others: [run(), other, empty] });
  assert.deepEqual(sources.map(({ label }) => label), [
    "the ticket A11-2", "the parent ticket A11-1", "A11-2's file attachment-1-plan.md", "A11-1's file attachment-1-epic.md", "agent-org's AGENTS.md", "the Decisions of A11-3",
  ]);
  assert.ok(sources.every(({ text }) => !text.includes("what the model said before")), "an automatic answer is no source, in this ticket or another");
  assert.equal(sources[1].url, "https://linear.app/x/A11-1");
  assert.ok(sources.at(-1)?.text.includes("* **Answer:** a"));
});

test("A11-438: a long source is cut, and says so", () => {
  const [only] = sourcesFor({ entry: run({ ticket: { ...ticket, description: "x".repeat(SOURCE_CHARS + 10) } }), parent: null, ticketDir: "/nowhere", folder: "/nowhere", others: [] });
  assert.ok(only.text.endsWith(`[... cut at ${SOURCE_CHARS} characters]`));
});

test("A11-438: a source that is there and cannot be read throws, naming it, rather than being left out; a folder or doc that is not there is no source", () => {
  const directory = temporaryDirectory("auto-answer-unreadable-");
  mkdirSync(join(directory, "ticket", "attachment-1-plan.md"), { recursive: true });
  assert.throws(readsFrom(join(directory, "ticket"), join(directory, "none")), (error: unknown) => error instanceof UnreadableSourceError && error.message.includes("attachment-1-plan.md could not be read"), "an attached file");
  writeFileSync(join(directory, "not-a-folder"), "x");
  assert.throws(readsFrom(join(directory, "not-a-folder"), join(directory, "none")), (error: unknown) => error instanceof UnreadableSourceError && error.message.includes("could not be listed"), "a ticket folder that cannot be listed");
  mkdirSync(join(directory, "folder", "agent-org", "AGENTS.md"), { recursive: true });
  assert.throws(readsFrom(join(directory, "none"), join(directory, "folder")), (error: unknown) => error instanceof UnreadableSourceError && error.message.includes("AGENTS.md could not be read"), "a repository doc");
  assert.deepEqual(readsFrom(join(directory, "none"), join(directory, "none"))().map(({ label }) => label), ["the ticket A11-2"], "nothing there, nothing read, nothing thrown");
});

test("HEY-708: a file whose name could open or close a block of the prompt parks the question, and is not left out", () => {
  for (const name of ['a"b.md', "a<b.md", "a>b.md"]) assertNameParks(name);
});

test("HEY-52: the ticket's and the parent's own automatic answers are no source", () => {
  const description = "Do the thing.\n\n## Decisions (automatic answer, 2026-11-02)\n\n* **Answer:** what the model said before\n";
  const sources = sourcesFor({ entry: run({ ticket: { ...ticket, description } }), parent: { key: "A11-1", description, url: "u" }, ticketDir: "/nowhere", folder: "/nowhere", others: [] });
  assert.deepEqual(sources.map(({ text }) => text), ["Do the thing.", "Do the thing."]);
});
