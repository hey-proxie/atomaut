import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ListenOptions } from "../../messaging/providers/provider-contract.types.ts";
import { listenUntilReplaced, NOTE_FRESH_MS, RESTART_NOTE_FILE, restartsItself } from "../../messaging/watch/release-watch.ts";
import type { Queue } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { pruneVersions } from "../tool-copy/tool-install.ts";
import { versionsInUse } from "../update.ts";
import type { PrunedTool } from "./keep-listener-release.types.ts";

const EMPTY_QUEUE: Queue = { entries: [], max: 1, paused: false };

/** The update's prune of `tool` at the clock `now`, with every process alive: the releases it removed. */
const prune = (tool: PrunedTool, now: number): string[] =>
  pruneVersions({ tool: tool.root, inUse: versionsInUse(EMPTY_QUEUE, { state: tool.state, now, alive: () => true }) ?? [], self: join(tool.root, "elsewhere") });

/** A tool folder with releases v1 and v2, `current` on v2: an update has just moved it off v1. Its state folder, for the listener's note. */
function movedTool() {
  const root = temporaryDirectory("keep-listener-");
  for (const name of ["v1", "v2"]) mkdirSync(join(root, "versions", name, "src"), { recursive: true });
  symlinkSync(join(root, "versions", "v2"), join(root, "current"));
  const state = join(root, "state");
  mkdirSync(state);
  return { root, state, v1: join(root, "versions", "v1") };
}

test("an update while a listener that restarts itself still runs an old release keeps that release; once the listener has ended, the next update removes it", async () => {
  const tool = movedTool();
  const clock = 1_000_000;
  let removedWhileListening: string[] = ["not run"];
  const provider = {
    capabilities: { restartsWhenQuiet: true },
    listen: async () => { removedWhileListening = prune(tool, clock); },
  };
  await listenUntilReplaced(provider, {} as ListenOptions, { state: tool.state, now: () => clock, started: { entry: undefined, loaded: tool.v1 } });
  assert.deepEqual(removedWhileListening, [], "the update kept the release the listener runs");
  assert.equal(existsSync(tool.v1), true);
  assert.deepEqual(prune(tool, clock), ["v1"], "the listener ended and took its note with it, so the release goes");
  assert.deepEqual(readdirSync(join(tool.root, "versions")), ["v2"]);
});

test("a stale note keeps nothing: a listener that stopped writing it is restarted by the updater, so its release can go", async () => {
  const tool = movedTool();
  let removed: string[] = ["not run"];
  const provider = { capabilities: { restartsWhenQuiet: true }, listen: async () => { removed = prune(tool, 1000 + NOTE_FRESH_MS); } };
  await listenUntilReplaced(provider, {} as ListenOptions, { state: tool.state, now: () => 1000, started: { entry: undefined, loaded: tool.v1 } });
  assert.deepEqual(removed, ["v1"]);
});

test("an unreadable queue prunes nothing, a listener's note or not", () => {
  assert.equal(versionsInUse(null, { state: movedTool().state, now: 0, alive: () => true }), null);
});

test("a fresh note that names no release, from a listener started before notes named one, is restarted by the updater, never left running while its release goes", () => {
  const tool = movedTool();
  writeFileSync(join(tool.state, RESTART_NOTE_FILE), `${JSON.stringify({ pid: 41, at: 1000 })}\n`);
  const checking = { now: 1000, alive: () => true };
  assert.equal(restartsItself(tool.state, checking), false, "the updater restarts it onto the new release");
  assert.deepEqual(versionsInUse(EMPTY_QUEUE, { state: tool.state, ...checking }), []);
});
