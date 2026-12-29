import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stampedPlan } from "../plan-claims/plan-stamp.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { settlePlanFolder } from "./plan-file-reading.ts";
import { claimPlanFolder } from "./plan-folder.ts";

/** A ticket folder whose `paths/` holds `files` (name to text), each written a minute after the one before. */
function ticketFolder(files: Readonly<Record<string, string>>) {
  const directory = temporaryDirectory("plan-folder-");
  mkdirSync(join(directory, "paths"));
  for (const [index, [name, text]] of Object.entries(files).entries()) {
    writeFileSync(join(directory, "paths", name), text);
    utimesSync(join(directory, "paths", name), index * 60, index * 60);
  }
  const at = (...names: string[]) => names.map((name) => join(directory, "paths", name));
  return { directory, at };
}

const listed = (folder: string): string[] => (existsSync(folder) ? readdirSync(folder).toSorted((left, right) => left.localeCompare(right)) : []);

test("HEY-587: what the download did not return, and the superseded plan it did, move to previous-plan under their titles", () => {
  const { directory, at } = ticketFolder({ "attachment-1-old-adr.md": "adr", "attachment-1-old-plan.md": "old", "attachment-2-new-plan.md": "new", "attachment-3-notes.md": "notes" });
  mkdirSync(join(directory, "paths", "a-folder"));
  const settled = settlePlanFolder({ directory, returned: at("attachment-1-old-plan.md", "attachment-2-new-plan.md", "attachment-3-notes.md"), plan: "plan" });
  assert.deepEqual(settled.kept.map((file) => basename(file)), ["attachment-2-new-plan.md", "attachment-3-notes.md"]);
  assert.deepEqual(settled.superseded, [join(directory, "previous-plan", "old-plan.md")]);
  assert.deepEqual(listed(join(directory, "paths")), ["a-folder", "attachment-2-new-plan.md", "attachment-3-notes.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), ["old-adr.md", "old-plan.md"]);
});

test("HEY-587: a download that returns no plan file moves nothing, and a returned file that is gone is left out", () => {
  const { directory, at } = ticketFolder({ "old-plan.md": "old", "notes.md": "notes" });
  const settled = settlePlanFolder({ directory, returned: at("notes.md", "gone-plan.md"), plan: "plan" });
  assert.deepEqual(settled, { kept: at("notes.md"), superseded: [] });
  assert.deepEqual(listed(join(directory, "paths")), ["notes.md", "old-plan.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), []);
});

test("HEY-587: a file of the same title in previous-plan is replaced, a link there not followed", () => {
  const { directory, at } = ticketFolder({ "old-plan.md": "old", "new-plan.md": "new" });
  const outside = join(directory, "outside.md");
  writeFileSync(outside, "outside");
  mkdirSync(join(directory, "previous-plan"));
  symlinkSync(outside, join(directory, "previous-plan", "old-plan.md"));
  settlePlanFolder({ directory, returned: at("old-plan.md", "new-plan.md"), plan: "plan" });
  assert.equal(readFileSync(join(directory, "previous-plan", "old-plan.md"), "utf8"), "old");
  assert.equal(readFileSync(outside, "utf8"), "outside");
});

/** A plan stamped as read at `ticketRead`. */
const stamped = (ticketRead: string): string => stampedPlan("# Plan\n", { updatedAt: ticketRead, ticketRead, hash: descriptionHash("Fit."), files: [], description: "Fit." });

const EARLY = "2026-12-29T14:42:00.000Z";
const LATE = "2026-12-29T14:50:00.000Z";

test("HEY-587: a download that ends after a later one began moves nothing, and the later one does", () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "new-plan.md": stamped(LATE) });
  const earlier = claimPlanFolder(directory);
  const later = claimPlanFolder(directory);
  const settled = settlePlanFolder({ directory, returned: at("old-plan.md"), plan: "plan", moves: earlier });
  assert.deepEqual(settled.superseded, at("old-plan.md"));
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md", "old-plan.md"]);
  settlePlanFolder({ directory, returned: at("new-plan.md"), plan: "plan", moves: later });
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md"]);
});

test("HEY-587: a plan the storage refused is kept when it is stamped later than the one returned", () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "new-plan.md": stamped(LATE) });
  const settled = settlePlanFolder({ directory, returned: at("old-plan.md"), plan: "plan" });
  assert.deepEqual(settled.kept, at("new-plan.md"));
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), ["old-plan.md"]);
});

test("HEY-587: an unstamped plan returned replaces a stamped one the download did not return", () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "new-plan.md": "a person's plan" });
  settlePlanFolder({ directory, returned: at("new-plan.md"), plan: "plan" });
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md"]);
});

test("HEY-587: when the files given are not all the tracker holds, only superseded plans move", () => {
  const { directory, at } = ticketFolder({ "attachment-1-plan.md": stamped(EARLY), "attachment-2-adr.md": "adr", "plan.md": stamped(LATE) });
  settlePlanFolder({ directory, returned: at("plan.md"), plan: "plan", drops: "plans" });
  assert.deepEqual(listed(join(directory, "paths")), ["attachment-2-adr.md", "plan.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), ["plan.md"]);
});

test("HEY-587: a later stamp in a file that is no plan makes it neither the current plan nor the returned plan superseded", () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "notes.md": stamped(LATE) });
  const settled = settlePlanFolder({ directory, returned: at("old-plan.md"), plan: "plan" });
  assert.deepEqual(settled.kept, at("old-plan.md"));
});
