import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterEach, test } from "node:test";
import { ANSWER_PREFIX, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { BLOCKED_TOLD_FILE, WORKER_STATE_DIR, applyBlocked, blockedInstruction, parseDeclaration, readDeclarations, resolveBlockedRow, rulingOn, tellBlocked, type Declaration, type RowComment } from "../agents/worker-state.ts";
import { MANAGER_SEATS } from "../decisions/decided-by.ts";
import { forgetActivation } from "../plugins/active.ts";
import { NO_RUN, STANDING, T0, TRACKERS, byNumber, fakeWriter, opsOf, parse, scratch, writableHost } from "./worker-state.test.support.ts";

afterEach(() => forgetActivation());

test("`blocked` whose label GitHub refused writes NOTHING: the exit is 2 and the row is not read as blocked", async () => {
  const dir = scratch("refused-label");
  try {
    assertRefusedLabelWritesNothing(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertRefusedLabelWritesNothing(dir: string): void {
  const { world } = writableHost("a11ign/agent-org");
  world.failures.set("ensureTriageLabel", Object.assign(new Error("HTTP 403"), { stderr: "HTTP 403: forbidden\n" }));
  const parsed = parse("blocked", "460", "why");
  assert.ok("declaration" in parsed);
  assert.throws(() => applyBlocked(parsed.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]) }), /403/);
  assert.deepEqual([world.rows.get(460)!.labels, world.rows.get(460)!.comments], [[], []], "and nothing was labelled or posted on the row");
  assert.deepEqual(readDeclarations(`${dir}/${WORKER_STATE_DIR}`)?.byClaimant.size, 0, "`main` writes only after the label stood, so nothing is on disk");
}

const SESSION_460 = "worker-agent-org-460";

const REASON = "the spelling is ambiguous";

const OWN_AT = "2026-10-15T15:31:15Z";

const RULED_AT = "2026-10-15T15:37:10Z";

const row460 = (...more: string[]): string => `https://github.com/a11ign/agent-org/issues/460${more.join("")}`;

/**
 * The worker's own `BLOCKED` comment, as `applyLabel` posts it: the header names the session and the reason, then the owed seat.
 * @param options the worker's own comment: its session, the reason it declared, when it was posted and its number
 * @param options.session the worker session that declared the block
 * @param options.reason the reason it declared
 * @param options.createdAt when the comment was posted, as GitHub writes it
 * @param options.id the comment's number, which its id and url carry
 */
const blockedComment = ({ session, reason, createdAt, id }: { session: string; reason: string; createdAt: string; id: number }): RowComment => ({
  id: `IC_${id}`, url: row460(`#issuecomment-${id}`), createdAt,
  body: `BLOCKED (\`${session}\`, declared with \`worker:state\`): ${reason}\n\nOwed by \`product-manager\`; the row carries \`${ANSWER_PREFIX}product-manager\`.`,
});

/**
 * A comment a seat posted, as `plugins/github/wrapper/gh` writes it: the author's text, then the `decided-by` line naming the seat (the last one is the seat's).
 * @param options the seat's comment: the seat, when it was posted, its number and its own words
 * @param options.seat the seat that posted the comment
 * @param options.createdAt when the comment was posted, as GitHub writes it
 * @param options.id the comment's number, which its id and url carry
 * @param options.text the seat's own words above the `decided-by` line
 */
const seatComment = ({ seat, createdAt, id, text = "Ruled: wait for the spelling." }: { seat: string; createdAt: string; id: number; text?: string }): RowComment => ({
  id: `IC_${id}`, url: row460(`#issuecomment-${id}`), createdAt, body: `${text}\n\n<!-- decided-by: ${seat} run: 4f2a -->`,
});

/**
 * A second `blocked` declaration by `SESSION_460` for `reason`, read against the row's `comments` the way `main` reads them: what it asked the code host to write, and what it printed.
 * @param reason the reason the repeat declares
 * @param comments the row's comments, as the code host holds them
 */
function redeclare(reason: string, comments: RowComment[]): { written: string[]; lines: string[] } {
  const { asked } = writableHost("a11ign/agent-org");
  const parsed = parseDeclaration(["blocked", "460", ...reason.split(" ")], { session: SESSION_460, now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  const resolved = resolveBlockedRow(parsed.declaration, { trackers: TRACKERS, look: byNumber({ "a11ign/agent-org#460": { state: "OPEN", labels: [], comments } }), sessionLabel: `${SESSION_PREFIX}${SESSION_460}` });
  assert.ok("declaration" in resolved, JSON.stringify(resolved));
  const { lines } = applyBlocked(resolved.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]), comments: resolved.comments });
  return { written: opsOf(asked), lines };
}

test("POSITIVE CONTROL: a second `blocked` for a reason a manager has ruled on since the worker's own BLOCKED comment writes NO label and NO comment, and names the ruling", () => {
  const { written, lines } = redeclare(REASON, [blockedComment({ session: SESSION_460, reason: REASON, createdAt: OWN_AT, id: 1 }), seatComment({ seat: "product-manager", createdAt: RULED_AT, id: 2 })]);
  assert.deepEqual(written, [], "nothing is written: a ruling is not answered by a repeat, and the label is the contract");
  assert.equal(lines.length, 1, "one line is printed");
  assert.ok(lines[0].includes(row460("#issuecomment-2")), "the line names the ruling's comment");
  assert.ok(lines[0].includes(RULED_AT), "and the time it was given");
});

test("NEGATIVE CONTROLS: the ruling stops ONLY the repeat it answers: a different reason, a ruling older than the BLOCKED comment, a worker's own later comment, and no BLOCKED of this session are each labelled and commented as before", () => {
  const own = blockedComment({ session: SESSION_460, reason: REASON, createdAt: OWN_AT, id: 1 });
  const ruled = seatComment({ seat: "product-manager", createdAt: RULED_AT, id: 2 });
  const three = ["ensureTriageLabel", "addLabelToRowIn", "commentOnIssue"];
  assert.deepEqual(redeclare("which label is it?", [own, ruled]).written, three, "a DIFFERENT reason is declared as today");
  assert.deepEqual(redeclare(REASON, [seatComment({ seat: "product-manager", createdAt: "2026-10-15T15:00:00Z", id: 3 }), own]).written, three, "a ruling OLDER than the last BLOCKED comment answers nothing new");
  assert.deepEqual(redeclare(REASON, [own, seatComment({ seat: "worker-agent-org-9", createdAt: RULED_AT, id: 4, text: "quoting nobody" })]).written, three, "a comment by a WORKER is no ruling");
  assert.deepEqual(redeclare(REASON, [blockedComment({ session: "worker-agent-org-9", reason: REASON, createdAt: OWN_AT, id: 5 }), ruled]).written, three, "another session's BLOCKED for the same reason is not this worker's own");
  assert.deepEqual(redeclare(REASON, [ruled]).written, three, "with no BLOCKED comment of its own there is nothing the ruling could answer");
});

test("`rulingOn` takes every manager seat's marker as a ruling, and the newest manager comment decides (twin: a newer comment by another seat is still the manager's)", () => {
  for (const seat of MANAGER_SEATS) {
    const ruling = rulingOn([blockedComment({ session: SESSION_460, reason: REASON, createdAt: OWN_AT, id: 1 }), seatComment({ seat, createdAt: RULED_AT, id: 2 })], blockedDeclaration());
    assert.equal(ruling?.id, "IC_2", `${seat} is a manager seat, so its comment is a ruling`);
  }
  const older = seatComment({ seat: "orchestrator", createdAt: "2026-10-15T15:35:00Z", id: 6 });
  const newest = seatComment({ seat: "ceo", createdAt: "2026-10-15T15:50:00Z", id: 7 });
  assert.equal(rulingOn([blockedComment({ session: SESSION_460, reason: REASON, createdAt: OWN_AT, id: 1 }), newest, older], blockedDeclaration())?.id, "IC_7");
});

/** The declaration a `blocked` with {@link REASON} makes, for `rulingOn` read on its own. */
function blockedDeclaration(): Declaration {
  const parsed = parseDeclaration(["blocked", "460", ...REASON.split(" ")], { session: SESSION_460, now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  return parsed.declaration;
}

test("a `blocked` herdr session is sent the declare-or-decide instruction ONCE, and a second tick sends none; a stall that ended and began again is told again", () => {
  const dir = scratch("told");
  try {
    assertBlockedSessionToldOnce(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertBlockedSessionToldOnce(dir: string): void {
  const path = `${dir}/${BLOCKED_TOLD_FILE}`;
  const sent: [string, string][] = [];
  const send = (label: string, text: string) => { sent.push([label, text]); };
  const roster = (status: string) => [...STANDING, { label: "worker-4202", status }, { label: "worker-4203", status: "working" }];
  const first = tellBlocked({ roster: roster("blocked"), path, send });
  assert.deepEqual(first.sent, ["worker-4202"]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "worker-4202");
  assert.match(sent[0][1], /atomaut worker:state blocked <row> <reason>/, "it names the command");
  assert.match(sent[0][1], /DECIDE IT YOURSELF/, "or to decide and record why");
  assert.equal(sent[0][1], blockedInstruction("worker-4202"));

  const second = tellBlocked({ roster: roster("blocked"), path, send });
  assert.deepEqual(second, { sent: [], untold: [] }, "the same stall, a second tick: nothing sent, and nothing left to log as `BLOCKED`");
  assert.equal(sent.length, 1);

  tellBlocked({ roster: roster("working"), path, send });
  assert.equal(sent.length, 1, "the pane went back to work: nothing sent, and the stall is over");
  tellBlocked({ roster: roster("blocked"), path, send });
  assert.equal(sent.length, 2, "twin: blocked AGAIN is a new stall and is told again");
}
