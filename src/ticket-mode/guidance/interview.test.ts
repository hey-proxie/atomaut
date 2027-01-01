import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

import { snapshot } from "../../install/onboard/onboard-world-fixture.ts";
import { clackPrompts } from "../../install/prompts/prompts.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { runGuidance } from "./command.ts";
import type { HeldTexts, Person } from "./guidance.types.ts";
import { put } from "./guidance-checkout.test.support.ts";
import type { GuidanceCommand } from "./interview.types.ts";

/** The filesystem's root: a temporary folder can itself lie inside a checkout. */
const OUTSIDE_ANY_CHECKOUT = "/";

/** A checkout holding `files`: a folder with a `.git`, which is all the command looks for. */
function checkout(files: HeldTexts = {}): string {
  const root = temporaryDirectory("interview-");
  mkdirSync(join(root, ".git"));
  for (const [path, text] of Object.entries(files)) put(root, path, text);
  return root;
}

/** A person who gives the `answers` to a heading's questions in turn, skips the rest and answers every yes or no with `reply`. */
function person({ answers = {}, reply = false }: Person = {}) {
  const said: string[] = [];
  const confirmed: string[] = [];
  const prompts: GuidanceCommand["prompts"] = {
    text: async ({ message }) => answers[message.split(":", 1)[0]]?.shift() ?? "",
    confirm: async ({ message, initial }) => {
      assert.equal(initial, false);
      confirmed.push(message);
      return reply;
    },
  };
  return { said, confirmed, command: (root: string): GuidanceCommand => ({ cwd: root, interactive: true, prompts, today: "2027-01-01", host: () => ({ stateDir: "", clones: {} }), now: () => 0, say: (line) => { said.push(line); } }) };
}

const EXISTING = { ".atomaut/design-principles.md": "# Ours\n\nKeep it plain.", ".atomaut/project-goals.md": "# Goals\n", ".atomaut/empirical-research.md": "" };
const EVERY_HEADING = (): Record<string, string[]> => ({ "Tradeoffs": ["Care over speed"], "Measurable priorities": ["First reply under a second"], "Evidence requirements": ["A measurement"] });

test("HEY-638: an interview with every question skipped writes no file, and leaves the files that are there unchanged", async () => {
  const empty = checkout();
  assert.equal(await runGuidance(["interview"], person().command(empty)), 0);
  assert.deepEqual(snapshot(empty), {});
  const held = checkout(EXISTING);
  await runGuidance(["interview"], person().command(held));
  assert.deepEqual(snapshot(held), EXISTING);
});

test("HEY-638: the interview writes only what was answered, in the answerer's words, several lines to a question", async () => {
  const root = checkout();
  await runGuidance(["interview"], person({ answers: { "Tradeoffs": ["  Care over speed ", "Plain over clever"], "Prohibited outcomes": ["Data loss"] } }).command(root));
  assert.deepEqual(snapshot(root), { ".atomaut/design-principles.md": "# Design principles\n\n## Tradeoffs\n\n- Care over speed\n- Plain over clever\n\n## Prohibited outcomes\n\n- Data loss\n" });
});

test("HEY-638: new answers for a file that is there are shown, and added to its end only after a yes", async () => {
  const kept = checkout(EXISTING);
  const no = person({ answers: EVERY_HEADING() });
  await runGuidance(["interview"], no.command(kept));
  assert.deepEqual(snapshot(kept), EXISTING);
  assert.equal(no.confirmed.length, 3);
  assert.ok(no.said.some((line) => line.includes("- Care over speed")), "the addition is shown");
  assert.equal(no.said.at(-1), "Nothing was written.");
  const added = checkout(EXISTING);
  await runGuidance(["interview"], person({ answers: EVERY_HEADING(), reply: true }).command(added));
  assert.equal(readFileSync(join(added, ".atomaut/design-principles.md"), "utf8"), "# Ours\n\nKeep it plain.\n## Tradeoffs\n\n- Care over speed\n");
});

test("HEY-638: run in a folder of a checkout, it writes at the checkout's root, and says what it wrote or added to", async () => {
  const root = checkout({ "src/ui/list.ts": "", ".atomaut/project-goals.md": "# Goals\n" });
  const { command, said } = person({ answers: EVERY_HEADING(), reply: true });
  await runGuidance(["interview"], command(join(root, "src", "ui")));
  assert.ok(said.includes("Wrote .atomaut/design-principles.md"), said.join("\n"));
  assert.ok(said.includes("Added to .atomaut/project-goals.md"), said.join("\n"));
  assert.match(readFileSync(join(root, ".atomaut/project-goals.md"), "utf8"), /^# Goals\n\n## Measurable priorities\n/);
});

test("HEY-638: a document that is a link is left as it is, as is what it points to", async () => {
  const root = checkout({ "notes.md": "mine", ".atomaut/project-goals.md": "" });
  symlinkSync("../notes.md", join(root, ".atomaut/design-principles.md"));
  await runGuidance(["interview"], person({ answers: EVERY_HEADING(), reply: true }).command(root));
  assert.equal(readFileSync(join(root, "notes.md"), "utf8"), "mine");
});

test("HEY-638: a .atomaut that is a link is not written through, and check says so", async () => {
  const outside = temporaryDirectory("outside-");
  const root = checkout();
  symlinkSync(outside, join(root, ".atomaut"));
  const { command, said } = person({ answers: EVERY_HEADING() });
  await assert.rejects(runGuidance(["interview"], command(root)), /is not a folder/);
  assert.deepEqual(snapshot(outside), {});
  assert.equal(await runGuidance(["check"], command(root)), 1);
  assert.match(said.join("\n"), /is a symbolic link/);
});

test("HEY-638: stopping at a later yes or no leaves every file as it was", async () => {
  const held = { ".atomaut/project-goals.md": "# Goals\n" };
  const root = checkout(held);
  const { command } = person({ answers: EVERY_HEADING() });
  const prompts = { ...command(root).prompts, confirm: () => Promise.reject(new Error("stopped")) };
  await assert.rejects(runGuidance(["interview"], { ...command(root), prompts }), /stopped/);
  assert.deepEqual(snapshot(root), held);
});

test("HEY-638: enter on the terminal's own prompt skips a question", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const answer = clackPrompts({ input, output }).text({ message: "Defaults", initial: "" });
  input.write("\r");
  assert.equal(await answer, "");
});

test("HEY-638: the interview needs a terminal, and both actions a checkout and a known name", async () => {
  const root = checkout();
  const { command } = person();
  await assert.rejects(runGuidance(["interview"], { ...command(root), interactive: false }), /needs a terminal/);
  await assert.rejects(runGuidance(["write"], command(root)), /usage/);
  await assert.rejects(runGuidance(["check", "twice"], command(root)), /usage/);
  const elsewhere = command(OUTSIDE_ANY_CHECKOUT);
  await assert.rejects(runGuidance(["check"], elsewhere), /in no git checkout/);
});
