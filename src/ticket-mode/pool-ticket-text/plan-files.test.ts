/**
 * HEY-631: what the board's reads of a ticket's plan files answer, on real files.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stampForMoves } from "../moved-paths/stamp.ts";
import { stampText } from "../plan-claims/plan-stamp.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { planFiles, plannedAgainstIn, planStepSection, readCurrentPlan, readCurrentPlanText } from "./plan-files.ts";

const HASH = descriptionHash("d");
const STAMPED = `# Plan\n\n${stampText({ updatedAt: "2026-12-01T00:00:00.000Z", hash: HASH, files: ["A-1-0001-plan-a.md"], description: "d" })}`;

/** A folder holding `files` by name, and their paths. */
function folderOf(files: Readonly<Record<string, string>>) {
  const directory = temporaryDirectory("plan-reads-");
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
  return { directory, paths: Object.keys(files).map((name) => join(directory, name)) };
}

/** A context that names plans by the pattern `plan`, whose tracker downloads `files` into the folder asked for, and counts the downloads. */
function downloading(plan: string | null, files: Readonly<Record<string, string>>) {
  const stateDirectory = temporaryDirectory("plan-reads-");
  let downloads = 0;
  const download = async (_ticket: unknown, into: string) => {
    downloads += 1;
    return Object.entries(files).map(([name, text]) => {
      writeFileSync(join(into, name), text);
      return join(into, name);
    });
  };
  const context = { settings: { stateDir: stateDirectory, plan }, source: { download } } as unknown as PoolContext;
  return { context, stateDirectory, downloads: () => downloads };
}

test("HEY-631: the current plan is of the files whose title matches, and of those within the size limit, the limit included", async () => {
  const atLimit = "a".repeat(PLAN_FILE_BYTES);
  const { paths } = folderOf({ "A-1-0001-plan-a.md": atLimit, "A-1-0002-plan-b.md": `${atLimit}b`, "A-1-0003-notes.md": "notes" });
  const current = await readCurrentPlan(paths, "plan");
  assert.equal(current?.text, atLimit);
});

test("HEY-631: a plan file that cannot be read rejects naming it, with what the read threw", async () => {
  const { directory } = folderOf({});
  await assert.rejects(readCurrentPlan([join(directory, "A-1-0001-plan-a.md")], "plan"), (error: Error) => {
    assert.match(error.message, /^its plan file A-1-0001-plan-a\.md could not be read \(/);
    assert.equal((error.cause as NodeJS.ErrnoException).code, "ENOENT");
    return true;
  });
});

test("HEY-631: a ticket's plan is read from its own folder, the section of the step asked for, and nothing on a machine that names no plan", async () => {
  const { context, stateDirectory } = downloading("plan", {});
  const paths = join(ticketDirectory({ stateDir: stateDirectory } as never, "A-1"), "paths");
  mkdirSync(paths, { recursive: true });
  writeFileSync(join(paths, "A-1-0001-plan-a.md"), "# Plan\n\n### Step 1 of 2: Read\n\nfirst\n\n### Step 2 of 2: Write\n\nsecond\n");
  writeFileSync(join(paths, "A-1-0002-notes.md"), "### Step 2 of 2: Notes\n\nnot the plan\n");
  assert.match(await planStepSection(context, "A-1", 2) ?? "", /second/);
  assert.equal(await readCurrentPlanText({ settings: { stateDir: stateDirectory, plan: null } } as unknown as PoolContext, "A-1"), null);
});

test("HEY-631: the stamp is the current plan's: none on a machine that names no plan, or for a plan that holds none", async () => {
  const { paths } = folderOf({ "A-1-0001-plan-a.md": STAMPED });
  const plain = folderOf({ "A-1-0001-plan-a.md": "# Plan\n" });
  const stamp = await plannedAgainstIn(paths, "plan");
  assert.equal(stamp?.hash, HASH);
  assert.equal(await plannedAgainstIn(paths, null), null);
  assert.equal(await plannedAgainstIn(plain.paths, "plan"), null);
});

test("HEY-631: a machine that names no plan downloads no plan files", async () => {
  const made = downloading(null, {});
  assert.deepEqual(await planFiles(made.context, { key: "A-1" } as never), []);
  assert.equal(made.downloads(), 0);
});

test("HEY-631: a next step whose plan names a file now gone takes its stamp from the plan's files", async () => {
  const { context } = downloading("plan", { "A-1-0001-plan-a.md": STAMPED });
  const entry = { ticket: { key: "A-1" }, planRead: {} } as unknown as Entry;
  const gone = [{ from: "o/r:a.ts", to: null }] as never;
  const stamp = await stampForMoves(context, entry, gone);
  assert.equal(stamp?.hash, HASH);
});
