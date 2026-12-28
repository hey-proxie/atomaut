import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { assertReadOnlyGh } from "../../watch-program.ts";
import { readEpisodeStart, readFixRow } from "../readers.ts";
import type { LedgerLineInput } from "./fix-rows.types.ts";
import { commentsPath, DOWN, fakeGithub, freshDirectory, INCIDENTS, readersFor, REPO } from "./readers-fixture.test.support.ts";

const fixRowIssue = (number: number, key: string | null, more: Record<string, unknown> = {}) =>
  ({ number, labels: [{ name: "incident" }], body: key === null ? "no marker here" : `## What\n\nIncident: ${key}\n\nmore`, comments: 0, ...more });
const commentOf = (login: string, at: string, body: string) => ({ user: { login }, created_at: at, body });

const KEY = "incident:trunk-red";

const ledgerOf = (...lines: Record<string, unknown>[]) => {
  const path = join(freshDirectory(), "ledger.jsonl");
  writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  return path;
};
const line = ({ ts, kind, status = "sent", key = KEY }: LedgerLineInput) => ({ key, kind, status, ts });

describe("readFixRow", () => {
  test("an open `incident` row whose body names the key, with no comment yet, is just its number", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3500, KEY)] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500 });
    assert.deepEqual(github.calls, [INCIDENTS], "no comments call for a row with none");
  });

  test("the newest comment BY AN ORG ACCOUNT is the one named, and a newer comment from anyone else is not the org's word", async () => {
    const github = fakeGithub({
      [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 4 })],
      [commentsPath(3500, 1)]: [
        commentOf("a11ign-ai-leads", "2026-10-04T10:00:00Z", "promoted"), commentOf("a11ign-ai-workers", "2026-10-04T11:00:00Z", "claimed, fixing"),
        commentOf("a-person", "2026-10-04T11:30:00Z", "any news?"), commentOf("a11ign-ai-leads", "2026-10-04T09:00:00Z", "filed"),
      ],
    });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500, comment: { author: "a11ign-ai-workers", at: Date.parse("2026-10-04T11:00:00Z"), text: "claimed, fixing" } });
  });

  test("agent-org#797 a GitHub App's comment is the org's word: the REST `<slug>[bot]` login is read, a person's newer one still is not", async () => {
    const github = fakeGithub({
      [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 3 })],
      [commentsPath(3500, 1)]: [
        commentOf("a11ign-ai-leads", "2026-10-04T10:00:00Z", "promoted"), commentOf("a11ign-workers[bot]", "2026-10-04T11:00:00Z", "claimed by the App"),
        commentOf("a-person", "2026-10-04T11:30:00Z", "any news?"),
      ],
    });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500, comment: { author: "a11ign-workers[bot]", at: Date.parse("2026-10-04T11:00:00Z"), text: "claimed by the App" } });
  });

  test("the comments are read from the LAST page the listing's count names, and a page with no org comment sends the walk back one", async () => {
    const github = fakeGithub({
      [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 101 })],
      [commentsPath(3500, 2)]: [commentOf("a-person", "2026-10-04T12:00:00Z", "one more from outside")],
      [commentsPath(3500, 1)]: [commentOf("a11ign-bot", "2026-10-04T08:00:00Z", "first word")],
    });
    const row = await readFixRow({ github, repo: REPO, key: KEY });
    assert.equal(row?.comment?.text, "first word");
    assert.deepEqual(github.calls.map((call) => call.split("&page=", 2)[1]).filter(Boolean), ["2", "1"]);
  });

  test("a row with comments and none from the org is just its number (nobody from the org has spoken)", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 1 })], [commentsPath(3500, 1)]: [commentOf("a-person", "2026-10-04T12:00:00Z", "hello")] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3500 });
  });

  test("GitHub answering with no row that names the key is null: the one reading that says nobody has picked it up", async () => {
    assert.equal(await readFixRow({ github: fakeGithub({ [INCIDENTS]: [] }), repo: REPO, key: KEY }), null);
    const others = [fixRowIssue(3501, "incident:fleet-down"), fixRowIssue(3502, null), fixRowIssue(3503, `${KEY}-extra`)];
    assert.equal(await readFixRow({ github: fakeGithub({ [INCIDENTS]: others }), repo: REPO, key: KEY }), null, "a row for another key, with no marker, or naming a longer key, is not this one's");
  });

});

describe("readFixRow", () => {
  test("GitHub failing THROWS, which is not null (the positive control for the empty list above)", async () => {
    await assert.rejects(readFixRow({ github: fakeGithub({ [INCIDENTS]: DOWN }), repo: REPO, key: KEY }), /HTTP 502/);
    await assert.rejects(readFixRow({ github: fakeGithub({ [INCIDENTS]: { message: "Bad credentials" } }), repo: REPO, key: KEY }), /an array was expected/);
    const commentsDown = fakeGithub({ [INCIDENTS]: [fixRowIssue(3500, KEY, { comments: 1 })], [commentsPath(3500, 1)]: DOWN });
    await assert.rejects(readFixRow({ github: commentsDown, repo: REPO, key: KEY }), /HTTP 502/);
  });

  test("of several open items naming the key, the oldest is named", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3600, KEY), fixRowIssue(3510, KEY), fixRowIssue(3505, KEY)] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3505 });
  });

  test("#3449: an open PULL REQUEST labelled `incident` with the key's line is the fix, and its `session:` label is the holder", async () => {
    const pr = fixRowIssue(3600, KEY, { pull_request: { url: "x" }, labels: [{ name: "incident" }, { name: "session:worker-3449" }] });
    const github = fakeGithub({ [INCIDENTS]: [pr] });
    assert.deepEqual(await readFixRow({ github, repo: REPO, key: KEY }), { number: 3600, holder: "worker-3449" });
    assert.deepEqual(github.calls, [INCIDENTS], "only OPEN items are asked for: a merged or closed fix is not the fix in flight");
  });

  test("#3449: a pull request with no `session:` label is still the fix, with no holder; one naming another key, or none, is not", async () => {
    const bare = fixRowIssue(3601, KEY, { pull_request: {} });
    assert.deepEqual(await readFixRow({ github: fakeGithub({ [INCIDENTS]: [bare] }), repo: REPO, key: KEY }), { number: 3601 });
    const notThis = [fixRowIssue(3602, "incident:fleet-down", { pull_request: {} }), fixRowIssue(3603, null, { pull_request: {} })];
    assert.equal(await readFixRow({ github: fakeGithub({ [INCIDENTS]: notThis }), repo: REPO, key: KEY }), null);
  });

  test("#3449: a fix PR and a row both open: the older number is named, and its holder travels with it", async () => {
    const row = fixRowIssue(3700, KEY, { labels: [{ name: "incident" }, { name: "session:product-manager" }] });
    const pr = fixRowIssue(3650, KEY, { pull_request: {}, labels: [{ name: "incident" }, { name: "session:worker-1" }] });
    assert.deepEqual(await readFixRow({ github: fakeGithub({ [INCIDENTS]: [row, pr] }), repo: REPO, key: KEY }), { number: 3650, holder: "worker-1" });
  });

  test("a key that is not an incident key is refused before GitHub is asked, and a stall key is not one (A11-503)", async () => {
    const github = fakeGithub();
    for (const key of ["request:example/project#1", "summary:2026-10-02", "stall:no-merge", "stall:all-idle", "incident:", "incident:a&state=closed", ""]) {
      await assert.rejects(readFixRow({ github, repo: REPO, key }), /not an incident key/, key);
    }
    assert.deepEqual(github.calls, []);
  });

  test("createReaders wires it, and every path it asks passes the read-only allowlist", async () => {
    const github = fakeGithub({ [INCIDENTS]: [fixRowIssue(3503, "incident:trunk-red", { comments: 1 })], [commentsPath(3503, 1)]: [commentOf("a11ign-ai-workers", "2026-10-04T11:00:00Z", "on it")] });
    const { readers } = readersFor({ github });
    const row = await readers.readFixRow("incident:trunk-red");
    assert.equal(row?.comment?.text, "on it");
    assert.equal(github.calls.length, 2);
    for (const call of github.calls) assert.doesNotThrow(() => assertReadOnlyGh(["api", call]), call);
  });
});

describe("readEpisodeStart", () => {
  test("is when the chairman was first told of the open episode, not the later update or reminder", () => {
    const ledgerPath = ledgerOf(line({ ts: "2026-10-04T10:00:00Z", kind: "first" }), line({ ts: "2026-10-04T11:00:00Z", kind: "reminder" }), line({ ts: "2026-10-04T11:30:00Z", kind: "update" }));
    assert.equal(readEpisodeStart({ ledgerPath, key: KEY }), Date.parse("2026-10-04T10:00:00Z"));
  });

  test("after a clear it is the NEXT episode's first send, and null when no episode is open", () => {
    const cleared = [line({ ts: "2026-10-04T10:00:00Z", kind: "first" }), line({ ts: "2026-10-04T10:40:00Z", kind: "cleared" })];
    assert.equal(readEpisodeStart({ ledgerPath: ledgerOf(...cleared), key: KEY }), null);
    const reopened = ledgerOf(...cleared, line({ ts: "2026-10-04T13:00:00Z", kind: "first" }));
    assert.equal(readEpisodeStart({ ledgerPath: reopened, key: KEY }), Date.parse("2026-10-04T13:00:00Z"));
  });

  test("a failed send is not being told, a withdrawn digest entry ends the episode, and another key's lines are not this one's", () => {
    const ledgerPath = ledgerOf(line({ ts: "2026-10-04T10:00:00Z", kind: "first", status: "failed" }), line({ ts: "2026-10-04T10:05:00Z", kind: "first", status: "sent", key: "incident:fleet-down" }), line({ ts: "2026-10-04T10:10:00Z", kind: "first", status: "digested" }),
      line({ ts: "2026-10-04T10:20:00Z", kind: "withdrawn", status: "withdrawn" }));
    assert.equal(readEpisodeStart({ ledgerPath, key: KEY }), null);
    assert.equal(readEpisodeStart({ ledgerPath, key: "incident:fleet-down" }), Date.parse("2026-10-04T10:05:00Z"));
  });

  test("a missing ledger is no episode, and createReaders reads the ledger beside the samples unless told otherwise", () => {
    const absentPath = join(freshDirectory(), "absent.jsonl");
    assert.equal(readEpisodeStart({ ledgerPath: absentPath, key: KEY }), null);
    const stateDirectory = freshDirectory();
    writeFileSync(join(stateDirectory, "ledger.jsonl"), `${JSON.stringify(line({ ts: "2026-10-04T10:00:00Z", kind: "first" }))}\n`);
    assert.equal(readersFor({ github: fakeGithub(), stateDir: stateDirectory }).readers.readEpisodeStart(KEY), Date.parse("2026-10-04T10:00:00Z"));
  });
});
