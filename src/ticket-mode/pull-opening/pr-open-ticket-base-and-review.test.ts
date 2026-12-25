// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `main` is handed `run`, `git`, `runAcceptance`, `readFile` and `rowBody` as seams, and a ticket's source is a fake; nothing reaches `gh` or the tracker
import type { ContextMarks } from "./pr-open-ticket-base-and-review.types.ts";
import type { TextReader } from "./local-review-record.types.ts";
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { KEY, BRANCH, TREE, BODY, ticket, gitFor, open } from "./pr-open-ticket-fixture.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { type TicketSource } from "../ticket-source/source.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { readTicketContext } from "./pr-open-ticket.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE } from "./local-review-record.ts";
import { main, EXIT_NOTHING_SENT } from "../../pulls/pr-open.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

/**
 * The `git` of {@link gitFor} that also reads `origin/HEAD` as `originHead`.
 * @param originHead the ref `origin/HEAD` names, such as `origin/develop`
 */
const gitWithOriginHead = (originHead: string) => (arguments_: string[]): string => (arguments_[0] === "symbolic-ref" ? originHead : gitFor()(arguments_));

/**
 * A local review recorded at `head` with `verdict`, as `ticket:review-local` writes one.
 * @param head the commit the review was of
 * @param verdict the reviewer's verdict: convinced, not convinced, or null when none was given
 */
const localReviewAt = (head: string, verdict: "convinced" | "not convinced" | null = "convinced") => ({ record: { head, base: "origin/main", verdict, at: "2026-11-14T00:00:00.000Z", review: "/r.md" } });

test("HEY-184: a ticket run's pull request is based on the default branch: another base is refused, with what to do, and nothing is sent", () => {
  const stacked = open(["--body", BODY, "--base", "admin/a11-1-lower"]);
  assert.equal(stacked.code, EXIT_NOTHING_SENT);
  assert.deepEqual(stacked.sent, [], "nothing reached GitHub");
  assert.match(stacked.refused, /based on the default branch `main`, not `admin\/a11-1-lower`/);
  assert.match(stacked.refused, /git fetch origin && git rebase origin\/main/, "it says to rebase onto the default branch");
  assert.match(stacked.refused, /"waitingOn": \[\{ "pullRequest": "<url>" \}\]/, "and to wait on the pull request the work needs");
  const inline = open(["--body", BODY, "--base=admin/a11-1-lower"]);
  assert.equal(inline.code, EXIT_NOTHING_SENT, "the `--base=` spelling too");
  const short = open(["--body", BODY, "-B", "admin/a11-1-lower"]);
  assert.equal(short.code, EXIT_NOTHING_SENT, "and `-B`");
  const editRefused: string[] = [];
  const edit = main(["edit", "7", "--body", BODY, "--base", "admin/a11-1-lower"], { ticket: ticket(), git: gitFor(), prHead: () => ({ ref: BRANCH, oid: "abc1234" }), run: () => undefined, out: () => undefined, err: (line) => { editRefused.push(line); }, login: () => "a11ign-ai-workers" });
  assert.equal(edit, EXIT_NOTHING_SENT, "an edit that moves a pull request onto another branch is refused as well");
  assert.match(editRefused.join(""), /based on the default branch `main`/);
});

test("HEY-184: the default branch is the one origin/HEAD names, and a create with no base, or with that base, is sent", () => {
  assert.equal(open(["--body", BODY, "--base", "main"]).code, 0, "POSITIVE CONTROL: --base main");
  assert.equal(open(["--body", BODY]).code, 0, "no --base");
  const develop = (base: string[]) => open(["--body", BODY, ...base], { git: gitWithOriginHead("origin/develop") });
  assert.equal(develop(["--base", "develop"]).code, 0, "a repository whose default branch is develop opens on it");
  const onMain = develop(["--base", "main"]);
  assert.equal(onMain.code, EXIT_NOTHING_SENT, "and main is then another branch");
  assert.match(onMain.refused, /default branch `develop`, not `main`/);
});

test("A11-440: with the local review on, a create with no review, or a review of an earlier commit, is refused and nothing is sent", () => {
  const none = open(["--body", BODY], { ticket: ticket({ localReview: { record: null } }) });
  assert.equal(none.code, EXIT_NOTHING_SENT);
  assert.deepEqual(none.sent, [], "nothing reached GitHub");
  assert.match(none.refused, /no review of this tree ran for A11-74\. Run `atomaut ticket:review-local`/);
  const otherBase = open(["--body", BODY, "--base", "admin/a11-1-lower"], { ticket: ticket({ localReview: localReviewAt("abc1234") }) });
  assert.equal(otherBase.code, EXIT_NOTHING_SENT, "a create stacked on another branch is refused, whatever was reviewed (HEY-184)");
  assert.match(otherBase.refused, /based on the default branch `main`, not `admin\/a11-1-lower`/);
  const stale = open(["--body", BODY], { ticket: ticket({ localReview: localReviewAt("0123456789") }) });
  assert.equal(stale.code, EXIT_NOTHING_SENT);
  assert.match(stale.refused, /last local review of this tree was at 01234567, and it is now at abc1234/);
});

test("A11-440: a create reviewed at its current commit is sent and says so; one not convinced is refused even with a ## Local review section; a run with the review off is not checked", () => {
  const convinced = open(["--body", BODY], { ticket: ticket({ localReview: localReviewAt("abc1234") }) });
  assert.equal(convinced.code, 0, convinced.refused);
  assert.equal(convinced.sent.length, 1);
  assert.match(convinced.said, /LOCAL-REVIEW: convinced at abc1234/);
  const blocked = open(["--body", BODY], { ticket: ticket({ localReview: localReviewAt("abc1234", "not convinced") }) });
  assert.equal(blocked.code, EXIT_NOTHING_SENT);
  const answered = open(["--body", `${BODY}\n## Local review\n\nFinding 1 is wrong: the case is tested in x.test.ts.\n`], { ticket: ticket({ localReview: localReviewAt("abc1234", "not convinced") }) });
  assert.equal(answered.code, EXIT_NOTHING_SENT);
  assert.deepEqual(answered.sent, []);
  const down = open(["--body", `${BODY}\n## Local review\n\nCodex could not run on this host.\n`], { ticket: ticket({ localReview: localReviewAt("abc1234", null) }) });
  assert.equal(down.code, 0, down.refused);
  const off = open(["--body", BODY]);
  assert.equal(off.code, 0, off.refused);
  assert.doesNotMatch(off.said, /LOCAL-REVIEW/, "POSITIVE CONTROL: off, nothing is said");
});

test("A11-440: the run's context carries the local review only when the pool marked the run, with the record of this tree and not another's", async () => {
  const tracker: TicketSource = createFakeTracker([fakeTicket(KEY, { title: "t", description: "", url: "", branch: BRANCH, status: "", statusOrder: 0, team: "A11", priority: 3 })]);
  const environment = { ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH };
  const settings = () => parseTicketSettings({ clones: { "agent-org": TREE }, stateDir: "/state" });
  const runDirectory = join("/state", "tickets", KEY);
  const records = JSON.stringify({ [TREE]: localReviewAt("abc1234").record, "/elsewhere": localReviewAt("ffff").record });
  const context = ({ marked }: ContextMarks, read: TextReader) => readTicketContext(environment, { settings, source: () => tracker, git: gitFor(),
    exists: (path) => marked && path === join(runDirectory, LOCAL_REVIEW_FILE), read });
  const unmarked = await context({ marked: false }, () => records);
  assert.equal(unmarked.localReview, undefined, "unmarked: off");
  const marked = await context({ marked: true }, (path) => { assert.equal(path, join(runDirectory, LOCAL_REVIEW_RECORD_FILE)); return records; });
  assert.equal(marked.localReview?.record?.head, "abc1234");
  const unread = await context({ marked: true }, () => { throw new Error("ENOENT"); });
  assert.deepEqual(unread.localReview, { record: null }, "marked with no record: a review is owed");
});