import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterEach, test } from "node:test";

import { MANAGER_SEATS } from "../decisions/decided-by.ts";
import { present } from "../lib/present.ts";
import { forgetActivation } from "../plugins/active.ts";
import { ANSWER_PREFIX, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { applyBlocked, rulingOn } from "./blocked-application.ts";
import type { BlockedCommentArguments, RedeclareResult, SeatCommentArguments } from "./blocked-rulings.types.ts";
import { readDeclarations, WORKER_STATE_DIR } from "./declaration-store.ts";
import { parseDeclaration } from "./declare-parse.ts";
import type { Declaration, RowComment } from "./index.types.ts";
import { resolveBlockedRow } from "./row-resolution.ts";
import { byNumber, fakeWriter, NO_RUN, opsOf, parse, scratch, T0, TRACKERS, writableHost } from "./worker-state.test.support.ts";

afterEach(() => forgetActivation());

test("`blocked` whose label GitHub refused writes NOTHING: the exit is 2 and the row is not read as blocked", async () => {
  const directory = scratch("refused-label");
  try {
    assertRefusedLabelWritesNothing(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertRefusedLabelWritesNothing(directory: string): void {
  const { world } = writableHost("a11ign/agent-org");
  world.failures.set("ensureTriageLabel", Object.assign(new Error("HTTP 403"), { stderr: "HTTP 403: forbidden\n" }));
  const parsed = parse("blocked", "460", "why");
  assert.ok("declaration" in parsed);
  assert.throws(() => applyBlocked(parsed.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]) }), /403/);
  assert.deepEqual([present(world.rows.get(460), "the row numbered 460 in the tracker").labels, present(world.rows.get(460), "the row numbered 460 in the tracker").comments], [[], []], "and nothing was labelled or posted on the row");
  assert.deepEqual(readDeclarations(`${directory}/${WORKER_STATE_DIR}`)?.byClaimant.size, 0, "`main` writes only after the label stood, so nothing is on disk");
}

const SESSION_460 = "worker-agent-org-460";

const REASON = "the spelling is ambiguous";

const OWN_AT = "2026-10-15T15:31:15Z";

const RULED_AT = "2026-10-15T15:37:10Z";

const row460 = (...more: string[]): string => `https://github.com/a11ign/agent-org/issues/460${more.join("")}`;

/**
 * The worker's own `BLOCKED` comment, as `applyLabel` posts it: the header names the session and the reason, then the owed seat.
 * It declares {@link REASON} and is posted at {@link OWN_AT}.
 * @param options the worker's own comment: its session and its number
 * @param options.session the worker session that declared the block
 * @param options.id the comment's number, which its id and url carry
 */
const blockedComment = ({ session, id }: BlockedCommentArguments): RowComment => ({
  id: `IC_${id}`, url: row460(`#issuecomment-${id}`), createdAt: OWN_AT,
  body: `BLOCKED (\`${session}\`, declared with \`worker:state\`): ${REASON}\n\nOwed by \`product-manager\`; the row carries \`${ANSWER_PREFIX}product-manager\`.`,
});

/**
 * A comment a seat posted, as `plugins/github/wrapper/gh` writes it: the author's text, then the `decided-by` line naming the seat (the last one is the seat's).
 * @param options the seat's comment: the seat, when it was posted, its number and its own words
 * @param options.seat the seat that posted the comment
 * @param options.createdAt when the comment was posted, as GitHub writes it
 * @param options.id the comment's number, which its id and url carry
 * @param options.text the seat's own words above the `decided-by` line
 */
const seatComment = ({ seat, createdAt, id, text = "Ruled: wait for the spelling." }: SeatCommentArguments): RowComment => ({
  id: `IC_${id}`, url: row460(`#issuecomment-${id}`), createdAt, body: `${text}\n\n<!-- decided-by: ${seat} run: 4f2a -->`,
});

/**
 * A second `blocked` declaration by `SESSION_460` for `reason`, read against the row's `comments` the way `main` reads them: what it asked the code host to write, and what it printed.
 * @param reason the reason the repeat declares
 * @param comments the row's comments, as the code host holds them
 */
function redeclare(reason: string, comments: RowComment[]): RedeclareResult {
  const { asked } = writableHost("a11ign/agent-org");
  const parsed = parseDeclaration(["blocked", "460", ...reason.split(" ")], { session: SESSION_460, now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  const resolved = resolveBlockedRow(parsed.declaration, { trackers: TRACKERS, look: byNumber({ "a11ign/agent-org#460": { state: "OPEN", labels: [], comments } }), sessionLabel: `${SESSION_PREFIX}${SESSION_460}` });
  assert.ok("declaration" in resolved, JSON.stringify(resolved));
  const { lines } = applyBlocked(resolved.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]), comments: resolved.comments });
  return { written: opsOf(asked), lines };
}

test("POSITIVE CONTROL: a second `blocked` for a reason a manager has ruled on since the worker's own BLOCKED comment writes NO label and NO comment, and names the ruling", () => {
  const { written, lines } = redeclare(REASON, [blockedComment({ session: SESSION_460, id: 1 }), seatComment({ seat: "product-manager", createdAt: RULED_AT, id: 2 })]);
  assert.deepEqual(written, [], "nothing is written: a ruling is not answered by a repeat, and the label is the contract");
  assert.equal(lines.length, 1, "one line is printed");
  assert.ok(lines[0].includes(row460("#issuecomment-2")), "the line names the ruling's comment");
  assert.ok(lines[0].includes(RULED_AT), "and the time it was given");
});

test("NEGATIVE CONTROLS: the ruling stops ONLY the repeat it answers: a different reason, a ruling older than the BLOCKED comment, a worker's own later comment, and no BLOCKED of this session are each labelled and commented as before", () => {
  const own = blockedComment({ session: SESSION_460, id: 1 });
  const ruled = seatComment({ seat: "product-manager", createdAt: RULED_AT, id: 2 });
  const three = ["ensureTriageLabel", "addLabelToRowIn", "commentOnIssue"];
  assert.deepEqual(redeclare("which label is it?", [own, ruled]).written, three, "a DIFFERENT reason is declared as today");
  assert.deepEqual(redeclare(REASON, [seatComment({ seat: "product-manager", createdAt: "2026-10-15T15:00:00Z", id: 3 }), own]).written, three, "a ruling OLDER than the last BLOCKED comment answers nothing new");
  assert.deepEqual(redeclare(REASON, [own, seatComment({ seat: "worker-agent-org-9", createdAt: RULED_AT, id: 4, text: "quoting nobody" })]).written, three, "a comment by a WORKER is no ruling");
  assert.deepEqual(redeclare(REASON, [blockedComment({ session: "worker-agent-org-9", id: 5 }), ruled]).written, three, "another session's BLOCKED for the same reason is not this worker's own");
  assert.deepEqual(redeclare(REASON, [ruled]).written, three, "with no BLOCKED comment of its own there is nothing the ruling could answer");
});

test("`rulingOn` takes every manager seat's marker as a ruling, and the newest manager comment decides (twin: a newer comment by another seat is still the manager's)", () => {
  for (const seat of MANAGER_SEATS) {
    const ruling = rulingOn([blockedComment({ session: SESSION_460, id: 1 }), seatComment({ seat, createdAt: RULED_AT, id: 2 })], blockedDeclaration());
    assert.equal(ruling?.id, "IC_2", `${seat} is a manager seat, so its comment is a ruling`);
  }
  const older = seatComment({ seat: "orchestrator", createdAt: "2026-10-15T15:35:00Z", id: 6 });
  const newest = seatComment({ seat: "ceo", createdAt: "2026-10-15T15:50:00Z", id: 7 });
  assert.equal(rulingOn([blockedComment({ session: SESSION_460, id: 1 }), newest, older], blockedDeclaration())?.id, "IC_7");
});

/** The declaration a `blocked` with {@link REASON} makes, for `rulingOn` read on its own. */
function blockedDeclaration(): Declaration {
  const parsed = parseDeclaration(["blocked", "460", ...REASON.split(" ")], { session: SESSION_460, now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  return parsed.declaration;
}
