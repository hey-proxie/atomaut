/** module: HEY-535 -- the note flagged again once the answerer lets go is started with nobody awaiting it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { HEAD, settled, standoffRun, trackerWith } from "../standoff/pool-standoff-fixture.ts";
import type { Body, Restore, Writable } from "./pool-flag-again.types.ts";

const PLAN = "# Plan\n\n## Decisions made without a person\n\n- Technical: no new fleet capture is needed.\n";

const ASKING = { state: "COMMENTED", body: [`**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**`, "> no new fleet capture is needed", "Reading 1 (hold the plan): score the round-1 records.",
  "Reading 2 (accept the departure): record that the speech is scored from a fresh capture.", "I recommend Reading 2."].join("\n\n") };

test("a note flagged again once the answerer lets go, which then fails, is logged and rejects nothing", async () => {
  const held = Promise.withResolvers<null>();
  const { fixture, pool } = await standoffRun({ plan: PLAN, first: ASKING, tickets: { autoAnswerReviews: true }, tracker: { ...trackerWith(PLAN), read: () => held.promise } });
  await pool.watchFeedback();
  const store = fixture.store as Writable;
  const { get } = store;
  const said = await capturedWhile(async () => {
    store.get = () => { throw new Error("the store is gone"); };
    held.resolve(null);
    await settled();
    store.get = get;
  });
  assert.match(said, /NBF-1: its note could not be flagged again: the store is gone/);
});

/** What `body` writes to standard error, which is the board's log. */
async function capturedWhile(body: Body): Promise<string> {
  const said: string[] = [];
  const restore = captureStderr(said);
  try {
    await body();
    return said.join("");
  } finally {
    restore();
  }
}

/** Collects into `said` what is written to standard error, until the returned function is called. */
function captureStderr(said: string[]): Restore {
  const { write } = process.stderr;
  process.stderr.write = ((chunk: unknown) => {
    said.push(String(chunk));
    return true;
  }) as typeof write;
  return () => { process.stderr.write = write; };
}
