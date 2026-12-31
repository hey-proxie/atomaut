import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stampedPlan } from "../plan-claims/plan-stamp.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { settlePlanFolder } from "./plan-files.ts";
import { claimPlanFolder, inPlanFolder, moveInPlanFolder } from "./plan-folder.ts";
import type { IsLatestClaim } from "./plan-folder.types.ts";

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

test("HEY-587: what the download did not return, and the superseded plan it did, move to previous-plan under their titles", async () => {
  const { directory, at } = ticketFolder({ "attachment-1-old-adr.md": "adr", "attachment-1-old-plan.md": "old", "attachment-2-new-plan.md": "new", "attachment-3-notes.md": "notes" });
  mkdirSync(join(directory, "paths", "a-folder"));
  const settled = await settlePlanFolder({ directory, returned: at("attachment-1-old-plan.md", "attachment-2-new-plan.md", "attachment-3-notes.md"), plan: "plan" });
  assert.deepEqual(settled.kept.map((file) => basename(file)), ["attachment-2-new-plan.md", "attachment-3-notes.md"]);
  assert.deepEqual(settled.superseded, [join(directory, "previous-plan", "old-plan.md")]);
  assert.deepEqual(listed(join(directory, "paths")), ["a-folder", "attachment-2-new-plan.md", "attachment-3-notes.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), ["old-adr.md", "old-plan.md"]);
});

test("HEY-587: a download that returns no plan file moves nothing, and a returned file that is gone is left out", async () => {
  const { directory, at } = ticketFolder({ "old-plan.md": "old", "notes.md": "notes" });
  const settled = await settlePlanFolder({ directory, returned: at("notes.md", "gone-plan.md"), plan: "plan" });
  assert.deepEqual(settled, { kept: at("notes.md"), superseded: [] });
  assert.deepEqual(listed(join(directory, "paths")), ["notes.md", "old-plan.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), []);
});

test("HEY-587: a file of the same title in previous-plan is replaced, a link there not followed", async () => {
  const { directory, at } = ticketFolder({ "old-plan.md": "old", "new-plan.md": "new" });
  const outside = join(directory, "outside.md");
  writeFileSync(outside, "outside");
  mkdirSync(join(directory, "previous-plan"));
  symlinkSync(outside, join(directory, "previous-plan", "old-plan.md"));
  await settlePlanFolder({ directory, returned: at("old-plan.md", "new-plan.md"), plan: "plan" });
  assert.equal(readFileSync(join(directory, "previous-plan", "old-plan.md"), "utf8"), "old");
  assert.equal(readFileSync(outside, "utf8"), "outside");
});

/** A plan stamped as read at `ticketRead`. */
const stamped = (ticketRead: string): string => stampedPlan("# Plan\n", { updatedAt: ticketRead, ticketRead, hash: descriptionHash("Fit."), files: [], description: "Fit." });

const EARLY = "2026-12-29T14:42:00.000Z";
const LATE = "2026-12-29T14:50:00.000Z";

test("HEY-587: a download that ends after a later one began moves nothing, and the later one does", async () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "new-plan.md": stamped(LATE) });
  const earlier = await claimPlanFolder(directory);
  const later = await claimPlanFolder(directory);
  const settled = await settlePlanFolder({ directory, returned: at("old-plan.md"), plan: "plan", moves: earlier });
  assert.deepEqual(settled.superseded, at("old-plan.md"));
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md", "old-plan.md"]);
  await settlePlanFolder({ directory, returned: at("new-plan.md"), plan: "plan", moves: later });
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md"]);
});

test("HEY-587: a plan the storage refused is kept when it is stamped later than the one returned", async () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "new-plan.md": stamped(LATE) });
  const settled = await settlePlanFolder({ directory, returned: at("old-plan.md"), plan: "plan" });
  assert.deepEqual(settled.kept, at("new-plan.md"));
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), ["old-plan.md"]);
});

test("HEY-587: an unstamped plan returned replaces a stamped one the download did not return", async () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "new-plan.md": "a person's plan" });
  await settlePlanFolder({ directory, returned: at("new-plan.md"), plan: "plan" });
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md"]);
});

test("HEY-587: when the files given are not all the tracker holds, only superseded plans move", async () => {
  const { directory, at } = ticketFolder({ "attachment-1-plan.md": stamped(EARLY), "attachment-2-adr.md": "adr", "plan.md": stamped(LATE) });
  await settlePlanFolder({ directory, returned: at("plan.md"), plan: "plan", drops: "plans" });
  assert.deepEqual(listed(join(directory, "paths")), ["attachment-2-adr.md", "plan.md"]);
  assert.deepEqual(listed(join(directory, "previous-plan")), ["plan.md"]);
});

test("HEY-587: a later stamp in a file that is no plan makes it neither the current plan nor the returned plan superseded", async () => {
  const { directory, at } = ticketFolder({ "old-plan.md": stamped(EARLY), "notes.md": stamped(LATE) });
  const settled = await settlePlanFolder({ directory, returned: at("old-plan.md"), plan: "plan" });
  assert.deepEqual(settled.kept, at("old-plan.md"));
});

test("HEY-631: a claim made while a move is under way waits for it", async () => {
  const { directory } = ticketFolder({});
  const gate = Promise.withResolvers<undefined>();
  const moving = moveInPlanFolder(directory, async () => { await gate.promise; });
  let isClaimed = false;
  const claim = (async () => {
    await claimPlanFolder(directory);
    isClaimed = true;
  })();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(isClaimed, false);
  gate.resolve(undefined);
  await Promise.all([moving, claim]);
  assert.equal(isClaimed, true);
});

test("HEY-631: a move that fails does not fail the claim that waited for it", async () => {
  const { directory } = ticketFolder({});
  const gate = Promise.withResolvers<undefined>();
  const moving = assert.rejects(moveInPlanFolder(directory, async () => { await gate.promise; }), /disk/);
  const claim = claimPlanFolder(directory);
  gate.reject(new Error("disk"));
  await moving;
  assert.equal(typeof await claim, "function");
});

/** What `previous-plan/` of the ticket's folder `directory` holds once a claim on its plan folder comes. */
async function movedWhenClaimed(directory: string): Promise<string[]> {
  await claimPlanFolder(directory);
  return listed(join(directory, "previous-plan"));
}

test("HEY-631: a claim made during a settle's first rename, after the second ask of moves(), comes after that rename, and no later rename starts", async () => {
  const { directory, at } = ticketFolder({ "a-plan.md": "a", "b-plan.md": "b", "c-plan.md": "c" });
  const earlier = await claimPlanFolder(directory);
  let later: Promise<string[]> | undefined;
  let asked = 0;
  const moves: IsLatestClaim = () => {
    asked += 1;
    if (asked === 2) queueMicrotask(() => { later = movedWhenClaimed(directory); });
    return earlier();
  };
  const settled = await settlePlanFolder({ directory, returned: at("a-plan.md", "b-plan.md", "c-plan.md"), plan: "plan", moves });
  assert.deepEqual(await later, ["a-plan.md"]);
  assert.deepEqual(listed(join(directory, "paths")), ["b-plan.md", "c-plan.md"]);
  assert.deepEqual(settled.superseded, [join(directory, "previous-plan", "a-plan.md"), ...at("b-plan.md")]);
});

/** Holds a turn in the plan folder of `directory` until `release` is called, and `ended` settles with the turn. */
function heldTurn(directory: string) {
  const gate = Promise.withResolvers<undefined>();
  const ended = inPlanFolder(directory, async () => { await gate.promise; });
  return { ended, release: () => gate.resolve(undefined) };
}

/** Long enough for a few reads and renames of small files to have ended, had they not been waiting. */
const elsewhereIdle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

test("HEY-631: a settle moves nothing until the turn before it ends, so a reader's listing stays true", async () => {
  const { directory, at } = ticketFolder({ "old-plan.md": "old", "new-plan.md": "new" });
  const turn = heldTurn(directory);
  const settling = settlePlanFolder({ directory, returned: at("old-plan.md", "new-plan.md"), plan: "plan" });
  await elsewhereIdle();
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md", "old-plan.md"]);
  turn.release();
  await Promise.all([turn.ended, settling]);
  assert.deepEqual(listed(join(directory, "paths")), ["new-plan.md"]);
});

test("HEY-631: a turn that fails does not fail the one after it", async () => {
  const { directory } = ticketFolder({});
  const failed = assert.rejects(inPlanFolder(directory, async () => { throw new Error("disk"); }), /disk/);
  assert.equal(await inPlanFolder(directory, async () => "read"), "read");
  await failed;
});
