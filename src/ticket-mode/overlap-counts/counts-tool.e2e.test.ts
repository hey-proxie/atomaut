/** `scripts/overlap-counts/counts.ts` as it is run on a host: on a board's store, comparing two checkouts (HEY-716). */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import type { CanaryShell } from "../../lib/stand-ins/canary-run-fixture.ts";
import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { QueueDatabase } from "../queue-store/database.ts";
import { DATABASE_FILE, outsideText } from "../queue-store/outside-file.ts";
import { overlapApiOf } from "./api.ts";
import { generatedQueue } from "./generated-board.test.support.ts";
import { answersOf } from "./readers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const TOOL = join(ROOT, "scripts", "overlap-counts", "counts.ts");

/** The generated board's store as a running board keeps it, in the state directory `state`. */
function storedBoard(state: string): string {
  const path = join(state, "tickets", "queue.json");
  mkdirSync(dirname(path), { recursive: true });
  const queue = generatedQueue();
  QueueDatabase.make(join(dirname(path), DATABASE_FILE), queue, () => {}).close();
  writeFileSync(path, outsideText(queue));
  return path;
}

const MODULES = ["board-view/file-holds/overlap-hold", "board-view/file-holds/overlap-reserve", "board-view/file-holds/overlap-stack", "board-view/waits/wait-cycles", "board-view/waits-on", "queue-store/queue/starts"];

/** A checkout whose readers are this one's, but for `overlapWait`, which finds no wait. */
function checkoutThatWaitsForNothing(): string {
  const checkout = temporaryDirectory("overlap-counts-other-");
  for (const module of MODULES) writeReaderOf(checkout, module);
  return checkout;
}

function writeReaderOf(checkout: string, module: string): void {
  const path = join(checkout, "src", "ticket-mode", `${module}.ts`);
  mkdirSync(dirname(path), { recursive: true });
  const real = pathToFileURL(join(ROOT, "src", "ticket-mode", `${module}.ts`)).href;
  const changed = module.endsWith("overlap-hold") ? "export const overlapWait = () => null;\n" : "";
  writeFileSync(path, `export * from ${JSON.stringify(real)};\n${changed}`);
}

const countsRun = (arguments_: string[], environment: NodeJS.ProcessEnv = process.env) => runNode({ env: environment } as CanaryShell, ROOT, [TOOL, ...arguments_]);

const hashOf = (answers: Record<string, string>): string => createHash("sha256").update(JSON.stringify(answers)).digest("hex").slice(0, 16);

/** A turn's total line with calls counted: more of `pullsOf` than one for each finished run, and some of holding worked out. */
const COUNTED_TURN = /\| turn \| \d+ \| [1-9]\d{3} \| [1-9]\d{2} \|/;

test("two checkouts are read from a copy of the store, counted, and said to answer the same", async () => {
  const path = storedBoard(temporaryDirectory("overlap-counts-state-"));
  const { status, output } = countsRun(["--queue", path, "--old", ROOT, "--new", ROOT]);
  assert.equal(status, 0, output);
  assert.match(output, /entries 635: finished 600, queued 27, starting 0, running 8; planned paths 66; pull request files 618/);
  assert.match(output, COUNTED_TURN);
  assert.match(output, /\nanswers: equal\n/);
  const answers = answersOf(await overlapApiOf(ROOT), generatedQueue());
  assert.ok(output.includes(`\nanswers ${hashOf(answers)}\n`), output);
});

test("with no checkout and no queue named, this checkout is read on the host's own board", () => {
  const home = temporaryDirectory("overlap-counts-home-");
  storedBoard(join(home, ".local", "state", "atomaut"));
  const { status, output } = countsRun([], { ...process.env, HOME: home, ATOMAUT_HOST: hostFileWithoutStateDirectory() });
  assert.equal(status, 0, output);
  assert.match(output, COUNTED_TURN);
  assert.doesNotMatch(output, /## old/);
});

test("a checkout that answers otherwise is said to, and the tool fails", () => {
  const other = checkoutThatWaitsForNothing();
  const path = storedBoard(temporaryDirectory("overlap-counts-state-"));
  const { status, output } = countsRun(["--queue", path, "--old", ROOT, "--new", other]);
  assert.equal(status, 1, output);
  assert.match(output, /answers: DIFFERENT \(as read: waits;/);
});

test("a queue that is not there is said, and nothing is counted", () => {
  const { status, output } = countsRun(["--queue", join(temporaryDirectory("overlap-counts-none-"), "queue.json")]);
  assert.notEqual(status, 0);
  assert.match(output, /there is no queue at .*queue\.json: name one with --queue/);
});
