/** HEY-512: the watch of parked and unreadable runs reads their outcome files without holding the thread, and acts only on a run that is still as it was when the read began. */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { answerFixture } from "../pool/fixtures/pool-answer-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { markResumed, unpark } from "../queue/queue-transitions.ts";
import { rereadUnreadable, watchParked } from "./parked-runs.ts";
import { quickWatch } from "./quick-look.ts";
import { watch } from "./running-watch.ts";

const ASKED = { kind: "needs-human", reason: "Which wording?", escalation: "reserved" };
const NEWER = { kind: "checked", reason: "Read it: nothing to change." };

/** A pool with `NBF-1` parked on a question, its worker having written `text` since, and the context its watch runs on. */
async function parked(text: string) {
  const made = answerFixture();
  await made.endsOn(ASKED);
  writeFileSync(join(made.dir, "outcome.json"), text);
  const context = newPoolContext(made.store, made.deps({}));
  const status = new Map([[herdrName("NBF-1"), "idle"]]);
  return { ...made, context, watch: () => watchParked(context, { status, quick: false }) };
}

test("HEY-512: a parked run with a new outcome ends on it", async () => {
  const made = await parked(JSON.stringify(NEWER));
  await made.watch();
  assert.equal(made.entry("NBF-1").outcome?.kind, "checked");
});

test("HEY-512: a parked run that resumed while its file was read is left alone", async () => {
  const made = await parked(JSON.stringify(NEWER));
  const watching = made.watch();
  made.store.set(markResumed(made.store.get(), "NBF-1", 1));
  await watching;
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").outcome], ["running", undefined]);
});

test("HEY-512: a run that parked again while its file was read is left to the next pass", async () => {
  const made = await parked(JSON.stringify(NEWER));
  const watching = made.watch();
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, finishedAt: (entry.finishedAt ?? 0) + 1 })) });
  await watching;
  assert.equal(made.entry("NBF-1").outcome?.kind, "needs-human");
});

test("HEY-512: with no parked and no unreadable run the watch awaits nothing", () => {
  const made = answerFixture();
  const context = newPoolContext(made.store, made.deps({}));
  assert.deepEqual([watchParked(context, { status: new Map(), quick: false }), rereadUnreadable(context)], [null, null]);
});

test("HEY-512: an unreadable run whose file is corrected ends on it, and one that started meanwhile is left alone", async () => {
  const made = answerFixture();
  await made.endsOn({ kind: "no such kind" });
  made.store.set(unpark(made.store.get(), "NBF-1"));
  writeFileSync(join(made.dir, "outcome.json"), JSON.stringify(NEWER));
  const context = newPoolContext(made.store, made.deps({}));
  const queue = made.store.get();
  const reading = rereadUnreadable(context);
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, phase: "starting" as const })) });
  await reading;
  assert.equal(made.entry("NBF-1").phase, "starting");
  made.store.set(queue);
  await rereadUnreadable(context);
  assert.equal(made.entry("NBF-1").outcome?.kind, "checked");
});

test("HEY-512: a parked run whose outcome file cannot be read stays parked, and the watch does not fail", async () => {
  const made = await parked(JSON.stringify(NEWER));
  const path = join(made.dir, "outcome.json");
  rmSync(path);
  mkdirSync(path);
  await made.watch();
  assert.equal(made.entry("NBF-1").outcome?.kind, "needs-human");
});

test("HEY-512: a pass's watch has settled a parked run on its new outcome when it ends", async () => {
  const made = await parked(JSON.stringify(NEWER));
  made.status.set(herdrName("NBF-1"), "idle");
  await watch(made.context);
  assert.equal(made.entry("NBF-1").outcome?.kind, "checked");
});

test("HEY-512: a quick look has settled a parked run on its new outcome when it ends", async () => {
  const made = await parked(JSON.stringify(NEWER));
  made.status.set(herdrName("NBF-1"), "idle");
  await quickWatch(made.context);
  assert.equal(made.entry("NBF-1").outcome?.kind, "checked");
});

test("HEY-512: a pass's watch has settled an unreadable run on its corrected file when it ends", async () => {
  const made = answerFixture();
  await made.endsOn({ kind: "no such kind" });
  made.store.set(unpark(made.store.get(), "NBF-1"));
  writeFileSync(join(made.dir, "outcome.json"), JSON.stringify(NEWER));
  await watch(newPoolContext(made.store, made.deps({ herdr: made.herdr.run })));
  assert.equal(made.entry("NBF-1").outcome?.kind, "checked");
});
