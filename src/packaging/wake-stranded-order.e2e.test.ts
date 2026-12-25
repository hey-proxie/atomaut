// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- drives the queue's ended-target resolution through injected seams and a PATH stub for `herdr`; the tick's default GitHub reader is never reached (no fixture order names a row), and PATH here holds nothing else
/**
 * #2459: an authored order queued to a session that has ENDED is resolved, not kept for ever.
 *
 * Its own file, and not a block in `wake.test.ts`, because the acceptance job has no `gh` token and that file
 * reaches GitHub. Delivery takes an injected `run` and the holder lookup an injected reader, so no herdr, no
 * host and no GitHub are needed -- and where the tick itself is the subject, `herdr` is a stub on a PATH that
 * holds nothing else, so a GitHub read cannot happen by accident.
 *
 * THE POSITIVE CONTROLS ARE NAMED HERE, because an emptiness assertion ("no order to a gone target survives a
 * tick") passes on an empty queue:
 *   MUST be resolved:  "an order to an ENDED session ..." (the drop) and "... is re-addressed ..."
 *   MUST NOT be:       "ABSENT IS NOT ENDED ..." (never started) and "A HERDR THAT DOES NOT ANSWER ..." (blind)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHandoffs, handoffId, handoffQueuePath } from "../wake/seat-reset.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-09-25T07:30:00Z");
const AT_TEARDOWN = Date.parse("2026-09-25T05:00:00Z");

const WAKE_ENTRY = fileURLToPath(new URL("../wake.ts", import.meta.url));
const STUB_MODE = 0o755;

/**
 * `herdr` listing these workspaces, or refusing outright for `null`.
 * @param present the workspace labels to list, or `null` for a herdr that refuses
 */
const herdr = (present: string[] | null) => (present === null
  ? "#!/bin/sh\nexit 1\n"
  : "#!/bin/sh\ncase \"$*\" in\n  *'workspace list') printf '%s' "
    + `'${JSON.stringify({ result: { workspaces: present.map((label) => ({ label, agent_status: "idle" })) } })}'`
    + " ;;\n  *) : ;;\nesac\n");

let droppedRun: { dead: ReturnType<typeof real>; ran: ReturnType<typeof tick> } | undefined;

/** The one tick over an ended session's order that the herdr lists no more: two tests read it. */
function droppedTick() {
  if (droppedRun !== undefined) return droppedRun;
  const dead = real("worker-12", "an order about a PR that merged");
  droppedRun = { dead, ran: tick(["worker-11"], [dead]) };
  return droppedRun;
}

/**
 * One real tick over `queued`, with `spare-cycles` recording `worker-12`'s teardown beside the ledger.
 * The tick runs as a process, because an injected seam is what a deleted call goes around.
 * Its PATH holds only the herdr stub, so no `gh` can be reached.
 * The host declaration is found through $ATOMAUT_HOST, and HOME is a scratch dir with none beside it.
 * @param present the workspace labels herdr lists, or `null` for a herdr that refuses
 * @param queued the queue entries written before the tick runs
 * @param options the tick's options
 * @param options.teardown whether `worker-12`'s teardown is recorded
 */
function tick(present: string[] | null, queued: object[], { teardown = true } = {}) {
  return scratch((dir) => {
    writeFileSync(join(dir, "herdr"), herdr(present));
    chmodSync(join(dir, "herdr"), STUB_MODE);
    const ledger = join(dir, "wake-ledger");
    const queue = queueWith(dir, queued);
    if (teardown) {
      writeFileSync(join(dir, "spare-cycles"),
        `${JSON.stringify({ role: "worker-12", row: 2444, at: AT_TEARDOWN, clean: true, why: "ended" })}\n`);
    }
    const before = readFileSync(queue, "utf8");
    const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`], {
      input: "", encoding: "utf8",
      env: { HOME: dir, PATH: dir, ATOMAUT_HOST: hostFileWithoutStateDir() } });
    const after = readFileSync(queue, "utf8");
    return { ...ran, before, after, waiting: readHandoffs(handoffQueuePath(ledger)), left: existsSync(queue) };
  });
}

/**
 * Queue file with these entries, one JSON line each, as `prompt-session` leaves them.
 * @param dir the scratch directory the queue file is written in
 * @param entries the orders to write, one per line
 */
function queueWith(dir: string, entries: object[]) {
  const path = join(dir, "prompt-session-handoffs");
  writeFileSync(path, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
  return path;
}

function scratch<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "stranded-order-"));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The real entry's `queuedAt` is wall-clock, so the fixture ages are measured from the real clock here.
 * @param session the session the order is queued to
 * @param text the order's own text
 */
const real = (session: string, text: string) => order({ session, text, ageHours: 7.1, extra: { queuedAt: Date.now() - 7.1 * HOUR } });

/**
 * The shape of the real entry: `prompt-session`'s attribution line, then the order.
 * @param options what the order is made of
 * @param options.session the session the order is queued to
 * @param options.text the order's own text
 * @param options.ageHours how many hours before NOW the order was queued
 * @param options.extra fields merged over the entry, such as `decision` or `queuedAt`
 */
function order({ session, text, ageHours = 7.1, extra = {} }: { session: string; text: string; ageHours?: number; extra?: object }) {
  const prompt = `Sent to you by \`product-manager\` (reply by messaging that session, or on the row), through \`prompt:session\`:\n\n${text}`;
  return { id: handoffId(session, prompt), session, prompt, queuedAt: NOW - ageHours * HOUR, decision: false, ...extra };
}

test("THE TICK drops an order to an ENDED session and says so -- the entry point, not the functions it calls", () => {
  const { ran } = droppedTick();
  assert.ok(ran.after.length > ran.before.length, "THE POSITIVE CONTROL: the queue GREW by a record (non-empty case)");
  assert.deepEqual(ran.waiting, [], "the order no longer waits");
  assert.match(ran.stderr, /DROPPED handoff\/worker-12\/[0-9a-f]{8}: "worker-12" has ENDED/);
  assert.doesNotMatch(ran.stderr, /never idle|UNDELIVERED|no workspace labelled/, "and the refusal that repeated for ever is gone");
  assert.equal(ran.status, 0, "nothing is left with nowhere to go, so the tick is quiet");
});

test("THE TICK KEEPS an order to a target that never existed, and does not call it a busy inbox", () => {
  const first = real("reviewer-2500", "PR #2500 is ready for review");
  const ran = tick(["worker-11"], [first]);
  assert.equal(ran.after, ran.before, "THE CONTROL: not dropped");
  assert.equal(ran.waiting.length, 1);
  assert.doesNotMatch(ran.stderr, /has ENDED/, "and is never CALLED ended, which a rule that drops every missing label would say");
  assert.match(ran.stderr, /NO workspace is labelled "reviewer-2500"/);
  assert.match(ran.stderr, /no session is labelled "reviewer-2500"[^\n]*NOT a busy session's unread inbox/);
  assert.match(ran.stderr, /UNDELIVERED [^\n]*no workspace labelled "reviewer-2500"/, "still refused, still retried");
  assert.equal(ran.status, 1);
});

test("A HERDR THAT DOES NOT ANSWER CLASSIFIES NOTHING: no order is dropped on a blip", () => {
  const dead = real("worker-12", "an order about a PR that merged");
  const ran = tick(null, [dead]);
  assert.match(ran.stderr, /CANNOT ASK: herdr did not answer/, "the tick took the blind exit");
  assert.equal(ran.after, ran.before, "and the queue is byte-identical: the ended-target fixture was NOT dropped");
  assert.equal(ran.waiting.length, 1);
  assert.doesNotMatch(ran.stderr, /DROPPED|RE-ADDRESSED/);
  assert.equal(ran.status, 2);
  assert.deepEqual(droppedTick().ran.waiting, []);
});

test("no teardown record, no drop: the ended-session signal is the record and nothing else", () => {
  const dead = real("worker-12", "an order about a PR that merged");
  const ran = tick(["worker-11"], [dead], { teardown: false });
  assert.equal(ran.after, ran.before);
  assert.equal(ran.waiting.length, 1);
});
