import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Read } from "../listen.types.ts";
import { directoryWithoutProject, nextDirectory, requiredReaders, scratch, TICKET_ONLY_CHECKOUT, verifyingReaders } from "./listen-fixture.test.support.ts";

const READERS_SOURCE = readFileSync(fileURLToPath(new URL("github-access.ts", import.meta.url)), "utf8");

/**
 * What a read gives: its value, or the error it threw.
 * @param read the read to make
 */
async function outcomeOf(read: Read): Promise<unknown> {
  try {
    return await read();
  } catch (error: unknown) {
    return error;
  }
}

/** A project checkout with a tracker and the fleet-watch files the walk-through reads. */
function projectWithFleet() {
  const root = join(scratch, `walk-root-${nextDirectory()}`);
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  mkdirSync(join(root, "runs"), { recursive: true });
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, tracker: [{ repo: "a11ign/a11ign" }] }));
  const at = Date.now() - 1000;
  writeFileSync(join(root, "runs", "fleet-watch-state.json"), "{}");
  writeFileSync(join(root, "runs", "fleet-captures-state.json"), JSON.stringify({ since: 1, workers: { "worker-a": { captures: 0, seenAt: at, lastRoseAt: null, rises: [] } } }));
  return root;
}

describe("(#3646) the walk-through's readers are handed the fleet-watch files and the gate record", () => {
  test("{{fleet.workers-up}} is read from the project's runs/, and the gate is not 'named no record': its path is the host's", async () => {
    const lines: unknown[] = [];
    const readers = requiredReaders(await verifyingReaders({ root: projectWithFleet(), now: Date.now, err: (line) => { lines.push(line); } }));
    const fleet = await readers.fleet();
    assert.deepEqual(fleet.up, ["worker-a"]);
    const gate = await outcomeOf(() => readers.gate());
    assert.doesNotMatch(String(gate), /named no work-tick completion record/);
    assert.deepEqual(lines, []);
  });

  test("CONTROL: the program passes what `hostFiles` named, and not nothing (the readers above would refuse if it did not)", () => {
    assert.match(READERS_SOURCE, /createWatchReaders\(trackerRepository\(root\), \{ now, files: await hostFiles\(/);
  });

  test("a ticket-only host has no walk-through readers and says nothing about them: it has no project.json to name a tracker, and no rows to walk", async () => {
    const lines: string[] = [];
    assert.equal(await verifyingReaders({ root: TICKET_ONLY_CHECKOUT, now: Date.now, err: (line) => { lines.push(line); } }), undefined);
    assert.deepEqual(lines, [], "no line at every start blaming a missing .agent-org/project.json");
  });

  test("CONTROL: a project checkout with no project.json still says on the journal that walk-throughs are off", async () => {
    const root = directoryWithoutProject();
    const lines: string[] = [];
    assert.equal(await verifyingReaders({ root, now: Date.now, err: (line) => { lines.push(line); } }), undefined);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^messaging:listen: walk-throughs are off, so a procedure brief is refused: .*ENOENT/);
  });
});

