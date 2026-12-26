// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` is run: the tracker's history is the fake code host's world (A11-160, step 6) in place of `gh api .../events`, the rows are fixtures and the only files written are in a temporary directory
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { offerHierarchyNow } from "../../work-gate/tick.ts";
import { CHAIRMAN_PRIORITY_LABEL as LABEL } from "../../work-gate/vocabulary.ts";
import { CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND, FAILURE_LEDGER_FILE, parseFailureLedger, repeatsIn } from "../../failures/failure-ledger.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import type { DirectoryBody, FixtureRow, HistoryReader, IgnoredOrder, TickInputs } from "./work-gate-chairman-label-ledger.types.ts";

const CHAIRMAN = "DanBeckDev";
const T0 = Date.parse("2026-10-10T19:00:00Z");
const MIN = 60_000;
const DECLARATION = { code: [{ key: "", repo: REPO }], dora: [{ repo: REPO, releasablePaths: ["src/"] }] };


const ready = (number: number): FixtureRow => ({ number, title: `row ${number}`, labels: [{ name: "ready" }, { name: LABEL }],
  body: `## Region\n\n\`\`\`\nsrc/row-${number}.ts\n\`\`\`\n\n## Acceptance\n\nA command.\n\n## Open-check\n\nA check.\n` });

/**
 * The tracker's history: `who(n)` is who labelled row n, a login per line, oldest first (the order GitHub lists the events in), or throws.
 *
 * @param who the logins that labelled row `n`, one per line, oldest first; it may throw
 */
const history = (who: HistoryReader) => who;
const noGh = (): string => {
  throw new Error("the fake code host acts on its own state: no gh is run");
};
afterEach(() => forgetActivation());

/**
 * The gate says IGNORED on stderr every tick, which these tests do not check, so stderr is silenced while `body` runs.
 *
 * @param body the test's steps, given the temporary directory they may write to
 */
function withDirectory<T>(body: DirectoryBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "work-gate-chairman-label-ledger-"));
  const write = silenceStderr();
  try { return body(directory); } finally { process.stderr.write = write; rmSync(directory, { recursive: true, force: true }); }
}

function silenceStderr() {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = (() => true) as typeof process.stderr.write;
  return write;
}

/**
 * One tick through the real path: the hierarchy read and recorded, then the orders `decide` makes of it.
 *
 * @param rows the open rows the tick reads
 * @param given the tick's inputs
 * @param given.directory the temporary state directory
 * @param given.run the reader of each row's label history
 * @param given.minutes the minutes past the first tick at which this one runs
 */
function tick(rows: FixtureRow[], { directory, run, minutes }: TickInputs) {
  holdHistory(rows, run);
  const hierarchy = offerHierarchyNow(rows, rows, { run: noGh, stateDir: directory, now: T0 + minutes * MIN });
  const orders = decide({ prs: [], readyRows: rows, engineerStarts: [], projectDeclaration: DECLARATION, shareLog: () => {}, offerHierarchy: hierarchy } as Parameters<typeof decide>[0]);
  return { hierarchy, ignoredOrders: orders.filter((order) => order.causeKey.startsWith("ceo/chairman-label-ignored/")) };
}

/**
 * The fake code host whose world holds each row's label history as `who` gives it; a `who` that throws is a history the code host cannot read.
 *
 * @param rows the rows the fake holds
 * @param who the logins that labelled each row, one per line, oldest first; it may throw
 */
function holdHistory(rows: FixtureRow[], who: HistoryReader): void {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  for (const row of rows) {
    world.rows.set(row.number, fakeRow(world, row.number, { labels: row.labels.map(({ name }) => name) }));
    try {
      const actors = who(row.number).split("\n").filter((line) => line !== "");
      world.gate.events.set(row.number, actors.map((actor, at) => ({ event: "labeled", label: LABEL, actor: actor === "null" ? null : actor, at: new Date(T0 - (actors.length - at) * MIN).toISOString() })));
    } catch (error) {
      world.gate.events.set(row.number, error as Error);
    }
  }
  substituteCodeHost(host);
}

const entriesIn = (directory: string) => existsSync(join(directory, FAILURE_LEDGER_FILE)) ? parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8")) : [];

function assertOrderSaysAlreadyRecorded(ignoredOrders: IgnoredOrder[]) {
  assert.deepEqual(ignoredOrders.map((order) => [order.session, order.causeKey]), [["ceo", "ceo/chairman-label-ignored/4885-a11ign-ai-leads"]],
    "the order still goes to ceo each tick: the recording replaces the hand-typed line and not the order");
  const prompt = ignoredOrders[0].prompt;
  assert.match(prompt, /already (been )?recorded/i);
  assert.doesNotMatch(prompt, /record it as one/, "the order no longer asks ceo to type the line");
  assert.match(prompt, /take the label off/i);
}

test("a label somebody else added is ONE ledger line across three ticks, and ceo is told every tick that it is already written", () => withDirectory((directory) => {
  const rows = [ready(4885)];
  const run = history(() => "a11ign-ai-leads\n");
  const ticks = [0, 5, 10].map((minutes) => tick(rows, { directory, run, minutes }));
  assert.deepEqual(entriesIn(directory), [{ classKey: CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND, at: T0, ref: `${REPO}#4885:a11ign-ai-leads` }],
    "one line, dated by the tick that first saw it, whose ref is <repo>#<number>:<actor>");
  assert.equal(CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND, "chairman-label-not-chairman");
  for (const { ignoredOrders } of ticks) assertOrderSaysAlreadyRecorded(ignoredOrders);
}));

test("the chairman's own label records nothing and orders nothing (the negative control of the test above)", () => withDirectory((directory) => {
  const ticks = [0, 5].map((minutes) => tick([ready(4885)], { directory, run: history(() => `${CHAIRMAN}\n`), minutes }));
  assert.deepEqual([...(ticks[0].hierarchy.chairmanRows ?? [])], [4885], "control: the label WAS read, and it is the chairman's");
  assert.deepEqual(entriesIn(directory), []);
  assert.equal(existsSync(join(directory, FAILURE_LEDGER_FILE)), false, "not even an empty file: nothing was written");
  assert.deepEqual(ticks.flatMap((t) => t.ignoredOrders), []);
}));

test("a history that names no actor records the actor `unknown`, and still yields the order", () => {
  for (const [what, printed] of [["no labeled event at all", ""], ["a labeled event whose actor is gone (jq prints null)", "null\n"]] as const) {
    withDirectory((directory) => {
      const { ignoredOrders } = tick([ready(4879)], { directory, run: history(() => printed), minutes: 0 });
      assert.deepEqual(entriesIn(directory).map((entry) => entry.ref), [`${REPO}#4879:unknown`], what);
      assert.deepEqual(ignoredOrders.map((order) => order.causeKey), ["ceo/chairman-label-ignored/4879-unknown"], what);
    });
  }
});

test("the same row labelled by ANOTHER actor later is a new incident (a new ref); rows by one actor are a repeat of the class", () => withDirectory((directory) => {
  let who = "a11ign-ai-leads";
  tick([ready(4885)], { directory, run: history(() => `${who}\n`), minutes: 0 });
  tick([ready(4885)], { directory, run: history(() => `${who}\n`), minutes: 5 });
  who = "somebody-else";
  tick([ready(4885)], { directory, run: history(() => `a11ign-ai-leads\n${who}\n`), minutes: 10 });
  tick([ready(4885)], { directory, run: history(() => `a11ign-ai-leads\n${who}\n`), minutes: 15 });
  assert.deepEqual(entriesIn(directory).map((entry) => entry.ref), [`${REPO}#4885:a11ign-ai-leads`, `${REPO}#4885:somebody-else`]);
  tick([ready(4879), ready(4877)], { directory, run: history(() => "a11ign-ai-leads\n"), minutes: 20 });
  assert.deepEqual(repeatsIn(entriesIn(directory), { windowMs: 24 * 60 * MIN, now: T0 + 20 * MIN }).map((repeat) => [repeat.classKey, repeat.refs.length]),
    [[CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND, 4]], "the counter sees every distinct ref, which is what the hand-typed lines never gave it");
}));

test("a history that cannot be READ is not an incident: nothing is recorded and no order is made (an outage must not forge a ledger line)", () => withDirectory((directory) => {
  const { hierarchy, ignoredOrders } = tick([ready(4885)], { directory, run: () => { throw new Error("rate limited"); }, minutes: 0 });
  assert.deepEqual(entriesIn(directory), []);
  assert.deepEqual(ignoredOrders, []);
  assert.deepEqual([...(hierarchy.chairmanRows ?? [])], [], "and the label is not honoured either: it fails closed, as before");
}));

test("a ledger that cannot be written does not stop the tick, and the order then asks ceo to record it by hand", () => withDirectory((directory) => {
  const blocker = join(directory, "not-a-directory");
  writeFileSync(blocker, "");
  const { ignoredOrders } = tick([ready(4885)], { directory: blocker, run: history(() => "a11ign-ai-leads\n"), minutes: 0 });
  assert.equal(ignoredOrders.length, 1, "the order is made");
  assert.match(ignoredOrders[0].prompt, /record it as one/, "and it does not claim a line that was never written");
  assert.doesNotMatch(ignoredOrders[0].prompt, /already (been )?recorded/i);
}));
